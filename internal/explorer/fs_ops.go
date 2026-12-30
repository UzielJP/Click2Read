package explorer

import (
	"context"
	"errors"
	"fmt"
	"io"
	"os"
	"path"
	"path/filepath"
	"strings"
)

func (s *Store) List(relDir string, opts ListOptions) (ListResult, error) {
	absDir, cleanDir, err := s.Resolve(relDir)
	if err != nil {
		return ListResult{}, err
	}
	fi, err := os.Stat(absDir)
	if err != nil {
		return ListResult{}, err
	}
	if !fi.IsDir() {
		return ListResult{}, errors.New("explorer: la ruta no es una carpeta")
	}

	dirEntries, err := os.ReadDir(absDir)
	if err != nil {
		return ListResult{}, err
	}

	all := make([]Entry, 0, len(dirEntries))
	for _, de := range dirEntries {
		name := de.Name()
		childRel := name
		if cleanDir != "" {
			childRel = cleanDir + "/" + name
		}
		// Si es symlink, verificar que el destino no escape de la carpeta raíz (H1-07).
		if de.Type()&os.ModeSymlink != 0 {
			if _, _, rerr := s.Resolve(childRel); rerr != nil {
				continue
			}
		}
		info, ierr := os.Stat(filepath.Join(absDir, name))
		if ierr != nil {
			continue
		}
		all = append(all, buildEntry(name, childRel, info))
	}

	sortEntries(all, opts.SortBy, opts.Desc)
	offset, limit := normalizePagination(opts.Offset, opts.Limit)
	total := len(all)
	if offset > total {
		offset = total
	}
	end := offset + limit
	if end > total {
		end = total
	}

	pageEntries := all[offset:end]
	// Contar elementos inmediatos únicamente en las carpetas visibles de esta página (rápido, sin recursión).
	for i := range pageEntries {
		if pageEntries[i].IsDir {
			pageEntries[i].ItemCount = countImmediateItems(filepath.Join(absDir, pageEntries[i].Name), 5000)
		}
	}

	rootLabel := rootDisplayName(s.root)
	return ListResult{
		RootName:    rootLabel,
		RelDir:      cleanDir,
		Breadcrumbs: buildBreadcrumbs(rootLabel, cleanDir),
		Entries:     pageEntries,
		Total:       total,
		Offset:      offset,
		Limit:       limit,
		HasMore:     end < total,
	}, nil
}

func countImmediateItems(dirAbs string, capLimit int) int {
	f, err := os.Open(dirAbs)
	if err != nil {
		return 0
	}
	defer f.Close()
	names, err := f.Readdirnames(capLimit)
	if err != nil && !errors.Is(err, io.EOF) {
		return len(names)
	}
	return len(names)
}

// FolderSize calcula recursivamente el peso total y conteo de una carpeta dentro de Root,
// respetando cancelación de contexto, límites de escaneo y sin seguir symlinks externos o ciclos.
func (s *Store) FolderSize(ctx context.Context, relDir string, maxScanned int) (FolderSizeResult, error) {
	absDir, cleanDir, err := s.Resolve(relDir)
	if err != nil {
		return FolderSizeResult{}, err
	}
	fi, err := os.Stat(absDir)
	if err != nil {
		return FolderSizeResult{}, err
	}
	if !fi.IsDir() {
		return FolderSizeResult{RelPath: cleanDir, Size: fi.Size(), Files: 1}, nil
	}
	if maxScanned <= 0 {
		maxScanned = 150000
	}
	res := FolderSizeResult{RelPath: cleanDir}
	scanned := 0
	var walk func(curAbs, curRel string)
	walk = func(curAbs, curRel string) {
		if res.Truncated {
			return
		}
		if ctx != nil && ctx.Err() != nil {
			res.Truncated = true
			return
		}
		items, rerr := os.ReadDir(curAbs)
		if rerr != nil {
			return
		}
		for _, de := range items {
			if ctx != nil && ctx.Err() != nil {
				res.Truncated = true
				return
			}
			scanned++
			if scanned > maxScanned {
				res.Truncated = true
				return
			}
			name := de.Name()
			childRel := name
			if curRel != "" {
				childRel = curRel + "/" + name
			}
			if de.Type()&os.ModeSymlink != 0 {
				if _, _, serr := s.Resolve(childRel); serr != nil {
					continue
				}
				info, ierr := os.Stat(filepath.Join(curAbs, name))
				if ierr != nil || info.IsDir() {
					continue
				}
				res.Size += info.Size()
				res.Files++
				continue
			}
			info, ierr := de.Info()
			if ierr != nil {
				continue
			}
			if info.IsDir() {
				res.Dirs++
				walk(filepath.Join(curAbs, name), childRel)
			} else {
				res.Size += info.Size()
				res.Files++
			}
		}
	}
	walk(absDir, cleanDir)
	return res, nil
}

func rootDisplayName(root string) string {
	if strings.TrimSpace(root) == "/" {
		return "/"
	}
	clean := filepath.Clean(root)
	base := filepath.Base(clean)
	if base == "" || base == "." || base == "/" || base == "\\" || base == string(filepath.Separator) {
		if vol := filepath.VolumeName(clean); vol != "" {
			return vol
		}
		return clean
	}
	return base
}

func shouldSkipRootSystemDir(startRel, childRel, name string) bool {
	if startRel != "" {
		return false
	}
	lowerRel := strings.ToLower(childRel)
	if lowerRel == "android/data" || lowerRel == "android/obb" {
		return true
	}
	switch strings.ToLower(name) {
	case ".thumbnails", ".trash", ".trash-1000", "lost+found":
		return true
	}
	return false
}

func isDeferredSearchDir(name string) bool {
	return strings.HasPrefix(name, ".") || strings.EqualFold(name, "node_modules")
}

// Search busca archivos y carpetas recursivamente dentro de Root (FG-103 / H1-03)
// usando BFS con dos colas para evitar que cachés enormes (p. ej. Android/data o
// node_modules) agoten el límite antes de llegar a las carpetas visibles del usuario.
func (s *Store) Search(ctx context.Context, opts SearchOptions) (SearchResult, error) {
	startAbs, startRel, err := s.Resolve(opts.RelDir)
	if err != nil {
		return SearchResult{}, err
	}
	q := strings.ToLower(strings.TrimSpace(opts.Query))
	extFilter := strings.ToLower(strings.TrimSpace(opts.Ext))
	if extFilter != "" && !strings.HasPrefix(extFilter, ".") {
		extFilter = "." + extFilter
	}
	catFilter := strings.ToLower(strings.TrimSpace(opts.Category))
	maxScanned := opts.MaxScanned
	if maxScanned <= 0 {
		maxScanned = 500000
	}

	type dirNode struct {
		abs string
		rel string
	}
	primaryQueue := []dirNode{{abs: startAbs, rel: startRel}}
	var deferredQueue []dirNode
	matches := make([]Entry, 0, 64)
	scanned := 0
	truncated := false

	for len(primaryQueue) > 0 || len(deferredQueue) > 0 {
		if ctx != nil && ctx.Err() != nil {
			return SearchResult{}, ctx.Err()
		}
		var cur dirNode
		if len(primaryQueue) > 0 {
			cur = primaryQueue[0]
			primaryQueue = primaryQueue[1:]
		} else {
			cur = deferredQueue[0]
			deferredQueue = deferredQueue[1:]
		}
		items, rerr := os.ReadDir(cur.abs)
		if rerr != nil {
			continue
		}
		for _, de := range items {
			if ctx != nil && ctx.Err() != nil {
				return SearchResult{}, ctx.Err()
			}
			scanned++
			if scanned > maxScanned {
				truncated = true
				break
			}
			name := de.Name()
			childRel := name
			if cur.rel != "" {
				childRel = cur.rel + "/" + name
			}
			childAbs := filepath.Join(cur.abs, name)
			// Nunca seguir symlinks que escapen de Root ni caer en ciclos de symlinks.
			if de.Type()&os.ModeSymlink != 0 {
				if _, _, serr := s.Resolve(childRel); serr != nil {
					continue
				}
				// No descender recursivamente en directorios symlink para evitar ciclos.
				info, ierr := os.Stat(childAbs)
				if ierr != nil || info.IsDir() {
					continue
				}
				e := buildEntry(name, childRel, info)
				if entryMatchesSearch(e, q, extFilter, catFilter, opts.MinSize, opts.FilesOnly) {
					matches = append(matches, e)
				}
				continue
			}

			info, ierr := de.Info()
			if ierr != nil {
				continue
			}
			if info.IsDir() {
				if shouldSkipRootSystemDir(startRel, childRel, name) {
					continue
				}
				next := dirNode{abs: childAbs, rel: childRel}
				if isDeferredSearchDir(name) {
					deferredQueue = append(deferredQueue, next)
				} else {
					primaryQueue = append(primaryQueue, next)
				}
			}
			e := buildEntry(name, childRel, info)
			if entryMatchesSearch(e, q, extFilter, catFilter, opts.MinSize, opts.FilesOnly) {
				matches = append(matches, e)
			}
		}
		if truncated {
			break
		}
	}

	sortEntries(matches, opts.SortBy, opts.Desc)
	offset, limit := normalizePagination(opts.Offset, opts.Limit)
	total := len(matches)
	if offset > total {
		offset = total
	}
	end := offset + limit
	if end > total {
		end = total
	}

	return SearchResult{
		Query:     opts.Query,
		Ext:       extFilter,
		Entries:   matches[offset:end],
		Total:     total,
		Offset:    offset,
		Limit:     limit,
		HasMore:   end < total,
		Truncated: truncated,
	}, nil
}

func expandCategoryFilter(catFilter string) map[string]bool {
	if catFilter == "" {
		return nil
	}
	out := make(map[string]bool)
	for _, raw := range strings.Split(catFilter, ",") {
		tok := strings.ToLower(strings.TrimSpace(raw))
		switch tok {
		case "":
		case "docs", "documents", "documentos":
			out["pdf"] = true
			out["office"] = true
			out["markdown"] = true
		case "code", "codigo", "texto":
			out["text"] = true
			out["markdown"] = true
			out["data"] = true
			out["web"] = true
		case "other", "otros":
			out["binary"] = true
			out["extra"] = true
		default:
			out[tok] = true
		}
	}
	if len(out) == 0 {
		return nil
	}
	return out
}

func entryMatchesSearch(e Entry, q, extFilter, catFilter string, minSize int64, filesOnly bool) bool {
	if e.IsDir && (filesOnly || extFilter != "" || minSize > 0 || catFilter != "") {
		return false
	}
	if extFilter != "" && strings.ToLower(e.Ext) != extFilter {
		return false
	}
	if minSize > 0 && e.Size < minSize {
		return false
	}
	if allowed := expandCategoryFilter(catFilter); allowed != nil {
		if !allowed[strings.ToLower(e.Category)] {
			return false
		}
	}
	if q != "" {
		if !strings.Contains(strings.ToLower(e.Name), q) && !strings.Contains(strings.ToLower(e.RelPath), q) {
			return false
		}
	}
	return true
}

// Stat devuelve los metadatos exactos de un archivo o carpeta (FG-104 / H2-08).
func (s *Store) Stat(relPath string) (Entry, error) {
	abs, cleanRel, err := s.Resolve(relPath)
	if err != nil {
		return Entry{}, err
	}
	info, err := os.Stat(abs)
	if err != nil {
		return Entry{}, err
	}
	name := info.Name()
	if cleanRel == "" {
		name = rootDisplayName(s.root)
	}
	return buildEntryWithPath(abs, name, cleanRel, info), nil
}

// OpenRead abre un archivo regular en modo solo lectura verificando la cárcel de rutas.
func (s *Store) OpenRead(relPath string) (*os.File, Entry, error) {
	abs, cleanRel, err := s.Resolve(relPath)
	if err != nil {
		return nil, Entry{}, err
	}
	info, err := os.Stat(abs)
	if err != nil {
		return nil, Entry{}, err
	}
	if info.IsDir() {
		return nil, Entry{}, ErrIsDir
	}
	f, err := os.Open(abs)
	if err != nil {
		return nil, Entry{}, err
	}
	return f, buildEntryWithPath(abs, info.Name(), cleanRel, info), nil
}

// ReadBytes lee hasta maxBytes de un archivo regular de forma segura.
func (s *Store) ReadBytes(relPath string, maxBytes int64) ([]byte, Entry, error) {
	f, entry, err := s.OpenRead(relPath)
	if err != nil {
		return nil, Entry{}, err
	}
	defer f.Close()
	if maxBytes > 0 && entry.Size > maxBytes {
		return nil, entry, fmt.Errorf("el archivo supera el límite de lectura (%d bytes)", maxBytes)
	}
	data, err := io.ReadAll(f)
	if err != nil {
		return nil, entry, err
	}
	return data, entry, nil
}

// Mkdir crea una carpeta nueva dentro de Root.
func (s *Store) Mkdir(relPath string) (Entry, error) {
	abs, cleanRel, err := s.ResolveNew(relPath)
	if err != nil {
		return Entry{}, err
	}
	if _, serr := os.Stat(abs); serr == nil {
		return Entry{}, ErrConflict
	}
	if err := os.MkdirAll(abs, 0o755); err != nil {
		return Entry{}, err
	}
	info, err := os.Stat(abs)
	if err != nil {
		return Entry{}, err
	}
	return buildEntry(info.Name(), cleanRel, info), nil
}

// Copy copia un archivo o carpeta dentro de Root avisando antes de pisar (H1-04).
func (s *Store) Copy(srcRel, dstRel string, overwrite bool) (ConflictInfo, error) {
	return s.CopyTo(s, srcRel, dstRel, overwrite)
}

// CopyTo copia un archivo o carpeta desde s hacia dstStore (permite copiar entre discos en PC).
func (s *Store) CopyTo(dstStore *Store, srcRel, dstRel string, overwrite bool) (ConflictInfo, error) {
	if dstStore == nil || dstStore == s || strings.EqualFold(filepath.Clean(dstStore.root), filepath.Clean(s.root)) {
		s.mu.Lock()
		defer s.mu.Unlock()
		return s.copyLocked(s, srcRel, dstRel, overwrite)
	}
	if strings.Compare(strings.ToLower(filepath.Clean(s.root)), strings.ToLower(filepath.Clean(dstStore.root))) < 0 {
		s.mu.Lock()
		dstStore.mu.Lock()
	} else {
		dstStore.mu.Lock()
		s.mu.Lock()
	}
	defer s.mu.Unlock()
	defer dstStore.mu.Unlock()
	return s.copyLocked(dstStore, srcRel, dstRel, overwrite)
}

func (s *Store) copyLocked(dstStore *Store, srcRel, dstRel string, overwrite bool) (ConflictInfo, error) {
	srcAbs, cleanSrc, err := s.Resolve(srcRel)
	if err != nil {
		return ConflictInfo{}, err
	}
	if cleanSrc == "" {
		return ConflictInfo{}, ErrInvalidName
	}
	dstAbs, cleanDst, err := dstStore.ResolveNew(dstRel)
	if err != nil {
		return ConflictInfo{}, err
	}
	sameStore := dstStore == s || strings.EqualFold(filepath.Clean(dstStore.root), filepath.Clean(s.root))
	if sameStore && cleanSrc == cleanDst {
		return ConflictInfo{TargetRelPath: cleanDst, Exists: true}, ErrConflict
	}
	srcInfo, err := os.Stat(srcAbs)
	if err != nil {
		return ConflictInfo{}, err
	}
	if srcInfo.IsDir() {
		if rel, rerr := filepath.Rel(srcAbs, dstAbs); rerr == nil {
			if rel == "." || (rel != ".." && !strings.HasPrefix(rel, ".."+string(filepath.Separator))) {
				return ConflictInfo{}, errors.New("no se puede copiar una carpeta dentro de sí misma")
			}
		}
	}

	if ci, exists := statConflict(dstAbs, cleanDst); exists {
		if !overwrite {
			return ci, ErrConflict
		}
		if !ci.IsDir {
			_, _ = dstStore.backupFileLocked(dstAbs, cleanDst, "local", "respaldo antes de copiar")
		}
	}

	if err := os.MkdirAll(filepath.Dir(dstAbs), 0o755); err != nil {
		return ConflictInfo{}, err
	}
	if srcInfo.IsDir() {
		if err := copyDirSafe(srcAbs, dstAbs); err != nil {
			return ConflictInfo{}, err
		}
		return ConflictInfo{}, nil
	}
	if err := copyFileAtomic(srcAbs, dstAbs); err != nil {
		return ConflictInfo{}, err
	}
	return ConflictInfo{}, nil
}

// Move mueve o renombra un archivo/carpeta dentro de Root avisando conflictos (H1-04).
func (s *Store) Move(srcRel, dstRel string, overwrite bool) (ConflictInfo, error) {
	return s.MoveTo(s, srcRel, dstRel, overwrite)
}

// MoveTo mueve un archivo o carpeta desde s hacia dstStore (permite mover entre discos en PC).
func (s *Store) MoveTo(dstStore *Store, srcRel, dstRel string, overwrite bool) (ConflictInfo, error) {
	if dstStore == nil || dstStore == s || strings.EqualFold(filepath.Clean(dstStore.root), filepath.Clean(s.root)) {
		s.mu.Lock()
		defer s.mu.Unlock()
		return s.moveLocked(s, srcRel, dstRel, overwrite)
	}
	if strings.Compare(strings.ToLower(filepath.Clean(s.root)), strings.ToLower(filepath.Clean(dstStore.root))) < 0 {
		s.mu.Lock()
		dstStore.mu.Lock()
	} else {
		dstStore.mu.Lock()
		s.mu.Lock()
	}
	defer s.mu.Unlock()
	defer dstStore.mu.Unlock()
	return s.moveLocked(dstStore, srcRel, dstRel, overwrite)
}

func (s *Store) moveLocked(dstStore *Store, srcRel, dstRel string, overwrite bool) (ConflictInfo, error) {
	srcAbs, cleanSrc, err := s.Resolve(srcRel)
	if err != nil {
		return ConflictInfo{}, err
	}
	if cleanSrc == "" {
		return ConflictInfo{}, ErrInvalidName
	}
	dstAbs, cleanDst, err := dstStore.ResolveNew(dstRel)
	if err != nil {
		return ConflictInfo{}, err
	}
	sameStore := dstStore == s || strings.EqualFold(filepath.Clean(dstStore.root), filepath.Clean(s.root))
	if (sameStore && cleanSrc == cleanDst) || strings.EqualFold(filepath.Clean(srcAbs), filepath.Clean(dstAbs)) {
		return ConflictInfo{}, nil
	}
	srcInfo, err := os.Stat(srcAbs)
	if err != nil {
		return ConflictInfo{}, err
	}
	if srcInfo.IsDir() {
		if rel, rerr := filepath.Rel(srcAbs, dstAbs); rerr == nil {
			if rel == "." || (rel != ".." && !strings.HasPrefix(rel, ".."+string(filepath.Separator))) {
				return ConflictInfo{}, errors.New("no se puede mover una carpeta dentro de sí misma")
			}
		}
	}

	if ci, exists := statConflict(dstAbs, cleanDst); exists {
		if !overwrite {
			return ci, ErrConflict
		}
		if !ci.IsDir {
			_, _ = dstStore.backupFileLocked(dstAbs, cleanDst, "local", "respaldo antes de mover/renombrar")
		}
		if err := os.RemoveAll(dstAbs); err != nil {
			return ConflictInfo{}, err
		}
	}

	if err := os.MkdirAll(filepath.Dir(dstAbs), 0o755); err != nil {
		return ConflictInfo{}, err
	}
	if err := moveCrossVolume(srcAbs, dstAbs, srcInfo.IsDir()); err != nil {
		return ConflictInfo{}, err
	}
	return ConflictInfo{}, nil
}

// Rename renombra un elemento dentro de su misma carpeta avisando conflictos (H1-04).
func (s *Store) Rename(srcRel, newName string, overwrite bool) (ConflictInfo, error) {
	newName = strings.TrimSpace(newName)
	if newName == "" || newName == "." || newName == ".." || strings.ContainsAny(newName, `/\:`+"\x00") {
		return ConflictInfo{}, ErrInvalidName
	}
	cleanSrc, err := CleanRelPath(srcRel)
	if err != nil || cleanSrc == "" {
		return ConflictInfo{}, ErrInvalidName
	}
	parent := path.Dir(cleanSrc)
	dstRel := newName
	if parent != "." && parent != "/" && parent != "" {
		dstRel = parent + "/" + newName
	}
	return s.Move(cleanSrc, dstRel, overwrite)
}
