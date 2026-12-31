package explorer

import (
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path"
	"path/filepath"
	"regexp"
	"runtime"
	"strconv"
	"strings"
	"time"
	"unicode"
)

type BatchNumberingRule struct {
	Enabled   bool   `json:"enabled"`
	Start     int    `json:"start"`
	Step      int    `json:"step"`
	Padding   int    `json:"padding"`
	Position  string `json:"position"`  // "prefix" o "suffix" (por defecto "suffix")
	Separator string `json:"separator"` // separador opcional entre texto y número
}

// BatchRenameRule describe las reglas deterministas de transformación de nombres.
type BatchRenameRule struct {
	Prefix          string             `json:"prefix"`
	Suffix          string             `json:"suffix"`
	Find            string             `json:"find"`
	Replace         string             `json:"replace"`
	CaseInsensitive bool               `json:"caseInsensitive"`
	CaseTransform   string             `json:"caseTransform"` // "", "lower", "upper", "title", "kebab", "snake"
	LowerExt        bool               `json:"lowerExt"`
	IncludeExt      bool               `json:"includeExt"`
	Numbering       BatchNumberingRule `json:"numbering"`
}

// BatchRenameRequest agrupa las rutas relativas a renombrar y la regla a aplicar.
type BatchRenameRequest struct {
	Paths []string        `json:"paths"`
	Rule  BatchRenameRule `json:"rule"`
}

// BatchRenameItem representa la transformación prevista o aplicada para una ruta.
type BatchRenameItem struct {
	OldRelPath string `json:"oldRelPath"`
	NewRelPath string `json:"newRelPath"`
	OldName    string `json:"oldName"`
	NewName    string `json:"newName"`
	IsDir      bool   `json:"isDir"`
	Changed    bool   `json:"changed"`
	Conflict   string `json:"conflict,omitempty"`
}

// BatchRenameConflict detalla una colisión o nombre inválido que impide aplicar.
type BatchRenameConflict struct {
	OldRelPath string `json:"oldRelPath"`
	NewRelPath string `json:"newRelPath"`
	Reason     string `json:"reason"`
}

// BatchRenamePreviewResult devuelve el diff previo y la lista de conflictos sin tocar disco.
type BatchRenamePreviewResult struct {
	Items       []BatchRenameItem     `json:"items"`
	Conflicts   []BatchRenameConflict `json:"conflicts"`
	TotalCount  int                   `json:"totalCount"`
	ChangeCount int                   `json:"changeCount"`
	CanApply    bool                  `json:"canApply"`
}

// BatchRenameApplyResult resume un renombrado masivo ejecutado y su token para deshacer.
type BatchRenameApplyResult struct {
	BatchID      string                `json:"batchId,omitempty"`
	RenamedCount int                   `json:"renamedCount"`
	Items        []BatchRenameItem     `json:"items"`
	Conflicts    []BatchRenameConflict `json:"conflicts"`
}

// BatchRenameUndoResult resume la reversión de un lote de renombrado masivo.
type BatchRenameUndoResult struct {
	BatchID       string                `json:"batchId"`
	RevertedCount int                   `json:"revertedCount"`
	Items         []BatchRenameItem     `json:"items"`
	Conflicts     []BatchRenameConflict `json:"conflicts"`
}

type batchRenamePair struct {
	OldRelPath string `json:"oldRelPath"`
	NewRelPath string `json:"newRelPath"`
	IsDir      bool   `json:"isDir"`
}

type batchRenameRecord struct {
	BatchID   string            `json:"batchId"`
	CreatedAt string            `json:"createdAt"`
	Root      string            `json:"root"`
	Pending   bool              `json:"pending,omitempty"`
	Undone    bool              `json:"undone"`
	UndoneAt  string            `json:"undoneAt,omitempty"`
	Pairs     []batchRenamePair `json:"pairs"`
}

// BatchRenamePreview calcula el resultado y conflictos de un renombrado masivo
// sin modificar ningún archivo en disco.
func (s *Store) BatchRenamePreview(req BatchRenameRequest) (BatchRenamePreviewResult, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.batchRenamePreviewLocked(req)
}

func (s *Store) batchRenamePreviewLocked(req BatchRenameRequest) (BatchRenamePreviewResult, error) {
	if len(req.Paths) == 0 {
		return BatchRenamePreviewResult{Items: []BatchRenameItem{}, Conflicts: []BatchRenameConflict{}}, errors.New("se requiere al menos una ruta para renombrar")
	}
	if len(req.Paths) > DefaultMaxBatchRenameItems {
		return BatchRenamePreviewResult{}, fmt.Errorf("el lote supera el máximo permitido de %d elementos", DefaultMaxBatchRenameItems)
	}

	// Validar y deduplicar rutas origen dentro de la cárcel de rutas.
	type srcEntry struct {
		absPath  string
		cleanRel string
		name     string
		parent   string
		isDir    bool
		info     os.FileInfo
	}
	sources := make([]srcEntry, 0, len(req.Paths))
	seenSrc := make(map[string]bool, len(req.Paths))
	for _, raw := range req.Paths {
		absPath, cleanRel, err := s.Resolve(raw)
		if err != nil {
			return BatchRenamePreviewResult{}, err
		}
		if cleanRel == "" {
			return BatchRenamePreviewResult{}, ErrInvalidName
		}
		key := pathKeyForOS(cleanRel)
		if seenSrc[key] {
			continue
		}
		seenSrc[key] = true
		info, err := os.Stat(absPath)
		if err != nil {
			if os.IsNotExist(err) {
				return BatchRenamePreviewResult{}, ErrNotFound
			}
			return BatchRenamePreviewResult{}, err
		}
		parent := path.Dir(cleanRel)
		if parent == "." || parent == "/" {
			parent = ""
		}
		sources = append(sources, srcEntry{
			absPath:  absPath,
			cleanRel: cleanRel,
			name:     path.Base(cleanRel),
			parent:   parent,
			isDir:    info.IsDir(),
			info:     info,
		})
	}

	// Precompilar expresión literal case-insensitive si corresponde.
	var ciFinder *regexp.Regexp
	if req.Rule.Find != "" && req.Rule.CaseInsensitive {
		var err error
		ciFinder, err = regexp.Compile("(?i)" + regexp.QuoteMeta(req.Rule.Find))
		if err != nil {
			return BatchRenamePreviewResult{}, fmt.Errorf("patrón de búsqueda inválido: %w", err)
		}
	}

	items := make([]BatchRenameItem, len(sources))
	conflicts := make([]BatchRenameConflict, 0)
	addConflict := func(idx int, reason string) {
		if items[idx].Conflict == "" {
			items[idx].Conflict = reason
		}
		conflicts = append(conflicts, BatchRenameConflict{
			OldRelPath: items[idx].OldRelPath,
			NewRelPath: items[idx].NewRelPath,
			Reason:     reason,
		})
	}

	// Calcular nombres nuevos y detectar destinos duplicados dentro del lote.
	targetOwners := make(map[string][]int, len(sources))
	vacatedKeys := make(map[string]bool, len(sources))
	vacatedInfos := make([]os.FileInfo, 0, len(sources))
	changeCount := 0

	for i, src := range sources {
		newName := applyBatchRenameRule(src.name, src.isDir, i, req.Rule, ciFinder)
		newRel := joinRel(src.parent, newName)
		changed := newRel != src.cleanRel
		items[i] = BatchRenameItem{
			OldRelPath: src.cleanRel,
			NewRelPath: newRel,
			OldName:    src.name,
			NewName:    newName,
			IsDir:      src.isDir,
			Changed:    changed,
		}
		if changed {
			changeCount++
		}
		if err := validateBatchFileName(newName); err != nil {
			addConflict(i, err.Error())
			continue
		}
		// Verificar también que el destino permanezca dentro de la cárcel.
		if _, _, err := s.ResolveNew(newRel); err != nil {
			addConflict(i, err.Error())
			continue
		}
		dstKey := pathKeyForOS(newRel)
		targetOwners[dstKey] = append(targetOwners[dstKey], i)
		if changed {
			vacatedKeys[pathKeyForOS(src.cleanRel)] = true
			if src.info != nil {
				vacatedInfos = append(vacatedInfos, src.info)
			}
		}
	}

	// Marcar conflicto si se renombra una carpeta y además elementos dentro de ella.
	for i := range sources {
		if !sources[i].isDir || !items[i].Changed {
			continue
		}
		prefix := pathKeyForOS(sources[i].cleanRel) + "/"
		for j := range sources {
			if i == j {
				continue
			}
			if strings.HasPrefix(pathKeyForOS(sources[j].cleanRel), prefix) {
				addConflict(j, "no se puede renombrar una carpeta y sus elementos internos en el mismo lote")
			}
		}
	}

	// Conflictos por colisión entre dos elementos del propio lote.
	for _, owners := range targetOwners {
		if len(owners) > 1 {
			for _, idx := range owners {
				addConflict(idx, "destino duplicado dentro del mismo lote")
			}
		}
	}

	// Conflictos contra archivos/carpetas ya existentes en disco fuera del conjunto vaciado.
	for i, it := range items {
		if !it.Changed || it.Conflict != "" {
			continue
		}
		dstAbs, _, err := s.ResolveNew(it.NewRelPath)
		if err != nil {
			addConflict(i, err.Error())
			continue
		}
		if dstInfo, lerr := os.Lstat(dstAbs); lerr == nil {
			srcKey := pathKeyForOS(it.OldRelPath)
			dstKey := pathKeyForOS(it.NewRelPath)
			// Cambio solo de mayúsculas/minúsculas del mismo archivo (Windows/macOS APFS) o destino vaciado por otro elemento del lote.
			sameOrVacated := dstKey == srcKey || vacatedKeys[dstKey] || (sources[i].info != nil && os.SameFile(dstInfo, sources[i].info))
			if !sameOrVacated {
				for _, v := range vacatedInfos {
					if os.SameFile(dstInfo, v) {
						sameOrVacated = true
						break
					}
				}
			}
			if !sameOrVacated {
				addConflict(i, "ya existe un archivo o carpeta en el destino")
			}
		}
	}

	return BatchRenamePreviewResult{
		Items:       items,
		Conflicts:   conflicts,
		TotalCount:  len(items),
		ChangeCount: changeCount,
		CanApply:    len(conflicts) == 0 && changeCount > 0,
	}, nil
}

// BatchRenameApply ejecuta un renombrado masivo seguro en dos fases dentro de la
// cárcel de rutas, rechaza conflictos sin pisar nada y persiste un lote para Undo.
func (s *Store) BatchRenameApply(req BatchRenameRequest) (BatchRenameApplyResult, error) {
	s.mu.Lock()
	defer s.mu.Unlock()

	preview, err := s.batchRenamePreviewLocked(req)
	if err != nil {
		return BatchRenameApplyResult{}, err
	}
	if len(preview.Conflicts) > 0 {
		return BatchRenameApplyResult{
			Items:     preview.Items,
			Conflicts: preview.Conflicts,
		}, ErrConflict
	}
	if preview.ChangeCount == 0 {
		return BatchRenameApplyResult{
			RenamedCount: 0,
			Items:        preview.Items,
			Conflicts:    []BatchRenameConflict{},
		}, nil
	}

	batchID := newRandomID("br")
	batchDir := filepath.Join(s.metaDir, "batch-rename")
	if err := os.MkdirAll(batchDir, 0o700); err != nil {
		return BatchRenameApplyResult{}, fmt.Errorf("no se pudo preparar registro de deshacer: %w", err)
	}

	pairs := make([]batchRenamePair, 0, preview.ChangeCount)
	for _, it := range preview.Items {
		if !it.Changed {
			continue
		}
		pairs = append(pairs, batchRenamePair{
			OldRelPath: it.OldRelPath,
			NewRelPath: it.NewRelPath,
			IsDir:      it.IsDir,
		})
	}

	rec := batchRenameRecord{
		BatchID:   batchID,
		CreatedAt: time.Now().UTC().Format(time.RFC3339Nano),
		Root:      s.root,
		Pending:   true,
		Pairs:     pairs,
	}
	recPath := filepath.Join(batchDir, batchID+".json")
	if err := writeJSONAtomic0600(recPath, rec); err != nil {
		return BatchRenameApplyResult{}, fmt.Errorf("no se pudo guardar el registro antes de renombrar: %w", err)
	}
	if err := s.executeTwoPhaseRenamesLocked(batchID, pairs); err != nil {
		return BatchRenameApplyResult{BatchID: batchID, Items: preview.Items, Conflicts: []BatchRenameConflict{}},
			fmt.Errorf("no se pudo completar el lote %s; se conservó el registro de recuperación: %w", batchID, err)
	}
	rec.Pending = false
	if err := writeJSONAtomic0600(recPath, rec); err != nil {
		return BatchRenameApplyResult{
			BatchID:      batchID,
			RenamedCount: len(pairs),
			Items:        preview.Items,
			Conflicts:    []BatchRenameConflict{},
		}, fmt.Errorf("renombrado aplicado; no se pudo finalizar el registro del lote %s: %w", batchID, err)
	}

	return BatchRenameApplyResult{
		BatchID:      batchID,
		RenamedCount: len(pairs),
		Items:        preview.Items,
		Conflicts:    []BatchRenameConflict{},
	}, nil
}

// BatchRenameUndo revierte limpiamente un lote previamente aplicado por su batchID.
func (s *Store) BatchRenameUndo(batchID string) (BatchRenameUndoResult, error) {
	s.mu.Lock()
	defer s.mu.Unlock()

	if !isSafeID(batchID) {
		return BatchRenameUndoResult{}, ErrInvalidName
	}
	recPath := filepath.Join(s.metaDir, "batch-rename", batchID+".json")
	raw, err := os.ReadFile(recPath)
	if err != nil {
		if os.IsNotExist(err) {
			return BatchRenameUndoResult{}, ErrNotFound
		}
		return BatchRenameUndoResult{}, err
	}
	var rec batchRenameRecord
	if err := json.Unmarshal(raw, &rec); err != nil {
		return BatchRenameUndoResult{}, fmt.Errorf("registro de lote corrupto: %w", err)
	}
	if rec.Pending {
		return BatchRenameUndoResult{}, errors.New("este lote requiere revisar el registro de recuperación antes de deshacer")
	}
	if rec.Undone {
		return BatchRenameUndoResult{}, errors.New("este lote de renombrado ya fue deshecho")
	}

	reversePairs := make([]batchRenamePair, len(rec.Pairs))
	vacated := make(map[string]bool, len(rec.Pairs))
	vacatedInfos := make([]os.FileInfo, 0, len(rec.Pairs))
	for i, p := range rec.Pairs {
		reversePairs[i] = batchRenamePair{
			OldRelPath: p.NewRelPath,
			NewRelPath: p.OldRelPath,
			IsDir:      p.IsDir,
		}
		vacated[pathKeyForOS(p.NewRelPath)] = true
		if oldAbs, _, rerr := s.Resolve(p.NewRelPath); rerr == nil {
			if oldInfo, serr := os.Lstat(oldAbs); serr == nil {
				vacatedInfos = append(vacatedInfos, oldInfo)
			}
		}
	}

	items := make([]BatchRenameItem, len(reversePairs))
	conflicts := make([]BatchRenameConflict, 0)

	for i, p := range reversePairs {
		items[i] = BatchRenameItem{
			OldRelPath: p.OldRelPath,
			NewRelPath: p.NewRelPath,
			OldName:    path.Base(p.OldRelPath),
			NewName:    path.Base(p.NewRelPath),
			IsDir:      p.IsDir,
			Changed:    true,
		}
		if _, _, rerr := s.Resolve(p.OldRelPath); rerr != nil {
			reason := "el archivo renombrado ya no existe en su ubicación esperada"
			if errors.Is(rerr, ErrOutsideRoot) {
				return BatchRenameUndoResult{}, ErrOutsideRoot
			}
			items[i].Conflict = reason
			conflicts = append(conflicts, BatchRenameConflict{
				OldRelPath: p.OldRelPath,
				NewRelPath: p.NewRelPath,
				Reason:     reason,
			})
			continue
		}
		dstAbs, _, derr := s.ResolveNew(p.NewRelPath)
		if derr != nil {
			if errors.Is(derr, ErrOutsideRoot) {
				return BatchRenameUndoResult{}, ErrOutsideRoot
			}
			items[i].Conflict = derr.Error()
			conflicts = append(conflicts, BatchRenameConflict{
				OldRelPath: p.OldRelPath,
				NewRelPath: p.NewRelPath,
				Reason:     derr.Error(),
			})
			continue
		}
		if dstInfo, lerr := os.Lstat(dstAbs); lerr == nil {
			srcKey := pathKeyForOS(p.OldRelPath)
			dstKey := pathKeyForOS(p.NewRelPath)
			sameOrVacated := dstKey == srcKey || vacated[dstKey]
			if !sameOrVacated {
				for _, v := range vacatedInfos {
					if os.SameFile(dstInfo, v) {
						sameOrVacated = true
						break
					}
				}
			}
			if !sameOrVacated {
				reason := "ya existe otro archivo o carpeta en la ruta original"
				items[i].Conflict = reason
				conflicts = append(conflicts, BatchRenameConflict{
					OldRelPath: p.OldRelPath,
					NewRelPath: p.NewRelPath,
					Reason:     reason,
				})
			}
		}
	}

	if len(conflicts) > 0 {
		return BatchRenameUndoResult{
			BatchID:   batchID,
			Items:     items,
			Conflicts: conflicts,
		}, ErrConflict
	}

	if err := s.executeTwoPhaseRenamesLocked(batchID+"-undo", reversePairs); err != nil {
		return BatchRenameUndoResult{BatchID: batchID, Items: items, Conflicts: []BatchRenameConflict{}}, err
	}

	rec.Undone = true
	rec.UndoneAt = time.Now().UTC().Format(time.RFC3339Nano)
	if err := writeJSONAtomic0600(recPath, rec); err != nil {
		return BatchRenameUndoResult{
			BatchID:       batchID,
			RevertedCount: len(reversePairs),
			Items:         items,
			Conflicts:     []BatchRenameConflict{},
		}, err
	}

	return BatchRenameUndoResult{
		BatchID:       batchID,
		RevertedCount: len(reversePairs),
		Items:         items,
		Conflicts:     []BatchRenameConflict{},
	}, nil
}

// executeTwoPhaseRenamesLocked renombra todos los pares pasando por nombres
// temporales únicos en la misma carpeta padre; revierte todo si algún paso falla.
func (s *Store) executeTwoPhaseRenamesLocked(tag string, pairs []batchRenamePair) error {
	type staged struct {
		oldAbs string
		tmpAbs string
		dstAbs string
	}
	plan := make([]staged, len(pairs))
	for i, p := range pairs {
		oldAbs, _, err := s.Resolve(p.OldRelPath)
		if err != nil {
			return err
		}
		dstAbs, _, err := s.ResolveNew(p.NewRelPath)
		if err != nil {
			return err
		}
		parentDir := filepath.Dir(oldAbs)
		tmpName := fmt.Sprintf("click2read-ren-%s-%d.tmp", tag, i)
		tmpAbs := filepath.Join(parentDir, tmpName)
		for attempt := 0; attempt < 16; attempt++ {
			if _, lerr := os.Lstat(tmpAbs); os.IsNotExist(lerr) {
				break
			}
			tmpAbs = filepath.Join(parentDir, fmt.Sprintf("click2read-ren-%s-%d-%d.tmp", tag, i, attempt+1))
		}
		plan[i] = staged{oldAbs: oldAbs, tmpAbs: tmpAbs, dstAbs: dstAbs}
	}

	// Fase 1: origen -> temporal único.
	stagedCount := 0
	for i, step := range plan {
		if err := os.Rename(step.oldAbs, step.tmpAbs); err != nil {
			for j := stagedCount - 1; j >= 0; j-- {
				_ = os.Rename(plan[j].tmpAbs, plan[j].oldAbs)
			}
			return fmt.Errorf("error preparando renombrado (%s): %w", pairs[i].OldRelPath, err)
		}
		stagedCount++
	}

	// Fase 2: temporal -> destino final (verificando que nadie lo haya ocupado en paralelo).
	finalizedCount := 0
	for i, step := range plan {
		if _, lerr := os.Lstat(step.dstAbs); lerr == nil {
			for j := finalizedCount - 1; j >= 0; j-- {
				_ = os.Rename(plan[j].dstAbs, plan[j].tmpAbs)
			}
			for j := stagedCount - 1; j >= 0; j-- {
				_ = os.Rename(plan[j].tmpAbs, plan[j].oldAbs)
			}
			return ErrConflict
		}
		if err := os.Rename(step.tmpAbs, step.dstAbs); err != nil {
			for j := finalizedCount - 1; j >= 0; j-- {
				_ = os.Rename(plan[j].dstAbs, plan[j].tmpAbs)
			}
			for j := stagedCount - 1; j >= 0; j-- {
				_ = os.Rename(plan[j].tmpAbs, plan[j].oldAbs)
			}
			return fmt.Errorf("error aplicando renombrado (%s -> %s): %w", pairs[i].OldRelPath, pairs[i].NewRelPath, err)
		}
		finalizedCount++
	}
	return nil
}

func applyBatchRenameRule(name string, isDir bool, idx int, rule BatchRenameRule, ciFinder *regexp.Regexp) string {
	var stem, ext string
	if isDir || rule.IncludeExt {
		stem = name
		ext = ""
	} else {
		ext = path.Ext(name)
		// Dotfiles sin extensión real (p. ej. ".gitignore") conservan el nombre completo como stem.
		if ext == name {
			stem = name
			ext = ""
		} else {
			stem = strings.TrimSuffix(name, ext)
		}
	}

	if rule.Find != "" {
		if rule.CaseInsensitive && ciFinder != nil {
			stem = ciFinder.ReplaceAllLiteralString(stem, rule.Replace)
		} else {
			stem = strings.ReplaceAll(stem, rule.Find, rule.Replace)
		}
	}

	stem = transformCase(stem, rule.CaseTransform)
	stem = rule.Prefix + stem + rule.Suffix

	if rule.Numbering.Enabled {
		step := rule.Numbering.Step
		if step <= 0 {
			step = 1
		}
		start := rule.Numbering.Start
		if start < 0 {
			start = 0
		}
		padding := rule.Numbering.Padding
		if padding <= 0 {
			padding = 1
		}
		if padding > 12 {
			padding = 12
		}
		num := start + idx*step
		numStr := fmt.Sprintf("%0*d", padding, num)
		sep := rule.Numbering.Separator
		if strings.ToLower(strings.TrimSpace(rule.Numbering.Position)) == "prefix" {
			stem = numStr + sep + stem
		} else {
			stem = stem + sep + numStr
		}
	}

	if rule.LowerExt && ext != "" {
		ext = strings.ToLower(ext)
	}
	return stem + ext
}

func transformCase(s, mode string) string {
	switch strings.ToLower(strings.TrimSpace(mode)) {
	case "", "none":
		return s
	case "lower":
		return strings.ToLower(s)
	case "upper":
		return strings.ToUpper(s)
	case "title":
		var b strings.Builder
		b.Grow(len(s))
		newWord := true
		for _, r := range s {
			if unicode.IsSpace(r) || r == '-' || r == '_' || r == '.' {
				b.WriteRune(r)
				newWord = true
				continue
			}
			if newWord {
				b.WriteRune(unicode.ToTitle(r))
				newWord = false
			} else {
				b.WriteRune(unicode.ToLower(r))
			}
		}
		return b.String()
	case "kebab":
		return joinSlugWords(s, '-')
	case "snake":
		return joinSlugWords(s, '_')
	default:
		return s
	}
}

func joinSlugWords(s string, sep rune) string {
	runes := []rune(s)
	var b strings.Builder
	prevSep := true
	for i, r := range runes {
		if unicode.IsSpace(r) || r == '-' || r == '_' {
			if !prevSep {
				b.WriteRune(sep)
				prevSep = true
			}
			continue
		}
		if i > 0 && unicode.IsUpper(r) && !prevSep {
			prev := runes[i-1]
			nextLower := i+1 < len(runes) && unicode.IsLower(runes[i+1])
			if unicode.IsLower(prev) || unicode.IsDigit(prev) || (unicode.IsUpper(prev) && nextLower) {
				b.WriteRune(sep)
			}
		}
		b.WriteRune(unicode.ToLower(r))
		prevSep = false
	}
	return strings.Trim(b.String(), string(sep))
}

var windowsReservedNames = map[string]bool{
	"CON": true, "PRN": true, "AUX": true, "NUL": true,
	"COM1": true, "COM2": true, "COM3": true, "COM4": true, "COM5": true,
	"COM6": true, "COM7": true, "COM8": true, "COM9": true,
	"LPT1": true, "LPT2": true, "LPT3": true, "LPT4": true, "LPT5": true,
	"LPT6": true, "LPT7": true, "LPT8": true, "LPT9": true,
}

func validateBatchFileName(name string) error {
	if name == "" || name == "." || name == ".." {
		return errors.New("nombre de archivo inválido")
	}
	if len(name) > 255 {
		return errors.New("nombre de archivo demasiado largo")
	}
	if strings.ContainsAny(name, `/\:*?"<>|`+"\x00") {
		return errors.New("el nombre contiene caracteres prohibidos")
	}
	for _, r := range name {
		if r < 0x20 {
			return errors.New("el nombre contiene caracteres de control")
		}
	}
	if strings.HasSuffix(name, " ") || strings.HasSuffix(name, ".") {
		return errors.New("el nombre no puede terminar en espacio ni punto")
	}
	base := name
	if dot := strings.IndexByte(base, '.'); dot >= 0 {
		base = base[:dot]
	}
	if windowsReservedNames[strings.ToUpper(base)] {
		return errors.New("nombre reservado del sistema")
	}
	return nil
}

func pathKeyForOS(rel string) string {
	if runtime.GOOS == "windows" || runtime.GOOS == "darwin" {
		return strings.ToLower(rel)
	}
	return rel
}

// ---- Buscador de duplicados (solo lectura, tamaño exacto -> SHA-256 en streaming) ----

// DuplicateOptions configura el escaneo de duplicados dentro de la carpeta raíz.

func FormatBatchNumber(start, step, padding, idx int) string {
	if step <= 0 {
		step = 1
	}
	if start < 0 {
		start = 0
	}
	if padding <= 0 {
		padding = 1
	}
	if padding > 12 {
		padding = 12
	}
	return fmt.Sprintf("%0"+strconv.Itoa(padding)+"d", start+idx*step)
}
