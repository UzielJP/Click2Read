package explorer

import (
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"runtime"
	"sort"
	"strings"
	"sync"
	"time"
	"unicode"
	"unicode/utf8"
)

type TagItem struct {
	Root      string   `json:"root"`
	RelPath   string   `json:"relPath"`
	Tags      []string `json:"tags"`
	Favorite  bool     `json:"favorite"`
	UpdatedAt string   `json:"updatedAt,omitempty"`
}

// TagSummary resume la cantidad de elementos asociados a cada etiqueta.
type TagSummary struct {
	Name  string `json:"name"`
	Count int    `json:"count"`
}

// TagsFilter filtra el listado de etiquetas y favoritos.
type TagsFilter struct {
	Root          string
	Tag           string
	FavoritesOnly bool
}

// TagsListResult devuelve elementos filtrados junto al índice global de etiquetas.
type TagsListResult struct {
	Items          []TagItem    `json:"items"`
	AllTags        []TagSummary `json:"allTags"`
	FavoritesCount int          `json:"favoritesCount"`
}

type tagsFileData struct {
	Version int       `json:"version"`
	Items   []TagItem `json:"items"`
}

// TagsStore persiste etiquetas y favoritos exclusivamente fuera de las carpetas
// del usuario (<stateDir>/explorer-meta/tags.json), con escritura atómica 0600.
type TagsStore struct {
	mu   sync.Mutex
	path string
}

// OpenTagsStore abre el almacén de etiquetas en <stateDir>/explorer-meta/tags.json.
func OpenTagsStore(stateDir string) (*TagsStore, error) {
	if strings.TrimSpace(stateDir) == "" {
		return nil, errors.New("explorer: stateDir obligatorio para TagsStore")
	}
	absState, err := filepath.Abs(stateDir)
	if err != nil {
		return nil, err
	}
	return OpenTagsStoreFile(filepath.Join(absState, "explorer-meta", "tags.json"))
}

// OpenTagsStoreFile abre un TagsStore apuntando a un archivo JSON específico.
func OpenTagsStoreFile(jsonPath string) (*TagsStore, error) {
	if strings.TrimSpace(jsonPath) == "" {
		return nil, errors.New("explorer: ruta de tags.json obligatoria")
	}
	abs, err := filepath.Abs(jsonPath)
	if err != nil {
		return nil, err
	}
	return &TagsStore{path: abs}, nil
}

// Path devuelve la ruta absoluta del archivo tags.json.
func (t *TagsStore) Path() string { return t.path }

// Get devuelve las etiquetas y estado favorito de un elemento.
func (t *TagsStore) Get(root, relPath string) (TagItem, error) {
	t.mu.Lock()
	defer t.mu.Unlock()

	cleanRoot, cleanRel, err := normalizeTagTarget(root, relPath)
	if err != nil {
		return TagItem{}, err
	}
	data, err := t.loadLocked()
	if err != nil {
		return TagItem{}, err
	}
	for _, it := range data.Items {
		if sameRootPath(it.Root, cleanRoot) && it.RelPath == cleanRel {
			return cloneTagItem(it), nil
		}
	}
	return TagItem{Root: cleanRoot, RelPath: cleanRel, Tags: []string{}, Favorite: false}, nil
}

// AddTag añade una etiqueta normalizada al elemento indicado.
func (t *TagsStore) AddTag(root, relPath, rawTag string) (TagItem, error) {
	t.mu.Lock()
	defer t.mu.Unlock()

	cleanRoot, cleanRel, err := normalizeTagTarget(root, relPath)
	if err != nil {
		return TagItem{}, err
	}
	tag, err := normalizeTag(rawTag)
	if err != nil {
		return TagItem{}, err
	}
	data, err := t.loadLocked()
	if err != nil {
		return TagItem{}, err
	}
	idx := findTagItemIndex(data.Items, cleanRoot, cleanRel)
	var item TagItem
	if idx >= 0 {
		item = cloneTagItem(data.Items[idx])
	} else {
		item = TagItem{Root: cleanRoot, RelPath: cleanRel, Tags: []string{}}
	}
	for _, existing := range item.Tags {
		if strings.EqualFold(existing, tag) {
			return item, nil
		}
	}
	if len(item.Tags) >= maxTagsPerItem {
		return TagItem{}, fmt.Errorf("se alcanzó el límite de %d etiquetas por elemento", maxTagsPerItem)
	}
	item.Tags = append(item.Tags, tag)
	sort.Slice(item.Tags, func(i, j int) bool { return strings.ToLower(item.Tags[i]) < strings.ToLower(item.Tags[j]) })
	item.UpdatedAt = time.Now().UTC().Format(time.RFC3339Nano)
	data.Items = upsertTagItem(data.Items, idx, item)
	if err := t.saveLocked(data); err != nil {
		return TagItem{}, err
	}
	return item, nil
}

// RemoveTag quita una etiqueta (coincidencia insensible a mayúsculas) de un elemento.
func (t *TagsStore) RemoveTag(root, relPath, rawTag string) (TagItem, error) {
	t.mu.Lock()
	defer t.mu.Unlock()

	cleanRoot, cleanRel, err := normalizeTagTarget(root, relPath)
	if err != nil {
		return TagItem{}, err
	}
	tag := strings.TrimSpace(rawTag)
	if tag == "" {
		return TagItem{}, errors.New("la etiqueta no puede estar vacía")
	}
	data, err := t.loadLocked()
	if err != nil {
		return TagItem{}, err
	}
	idx := findTagItemIndex(data.Items, cleanRoot, cleanRel)
	if idx < 0 {
		return TagItem{Root: cleanRoot, RelPath: cleanRel, Tags: []string{}, Favorite: false}, nil
	}
	item := cloneTagItem(data.Items[idx])
	filtered := make([]string, 0, len(item.Tags))
	for _, existing := range item.Tags {
		if !strings.EqualFold(existing, tag) {
			filtered = append(filtered, existing)
		}
	}
	item.Tags = filtered
	item.UpdatedAt = time.Now().UTC().Format(time.RFC3339Nano)
	data.Items = upsertTagItem(data.Items, idx, item)
	if err := t.saveLocked(data); err != nil {
		return TagItem{}, err
	}
	return item, nil
}

// SetTags reemplaza el conjunto de etiquetas de un elemento preservando su estado favorito.
func (t *TagsStore) SetTags(root, relPath string, rawTags []string) (TagItem, error) {
	t.mu.Lock()
	defer t.mu.Unlock()

	cleanRoot, cleanRel, err := normalizeTagTarget(root, relPath)
	if err != nil {
		return TagItem{}, err
	}
	seen := make(map[string]bool, len(rawTags))
	tags := make([]string, 0, len(rawTags))
	for _, rt := range rawTags {
		nt, nerr := normalizeTag(rt)
		if nerr != nil {
			return TagItem{}, nerr
		}
		k := strings.ToLower(nt)
		if seen[k] {
			continue
		}
		seen[k] = true
		tags = append(tags, nt)
		if len(tags) > maxTagsPerItem {
			return TagItem{}, fmt.Errorf("se alcanzó el límite de %d etiquetas por elemento", maxTagsPerItem)
		}
	}
	sort.Slice(tags, func(i, j int) bool { return strings.ToLower(tags[i]) < strings.ToLower(tags[j]) })

	data, err := t.loadLocked()
	if err != nil {
		return TagItem{}, err
	}
	idx := findTagItemIndex(data.Items, cleanRoot, cleanRel)
	var item TagItem
	if idx >= 0 {
		item = cloneTagItem(data.Items[idx])
	} else {
		item = TagItem{Root: cleanRoot, RelPath: cleanRel}
	}
	item.Tags = tags
	item.UpdatedAt = time.Now().UTC().Format(time.RFC3339Nano)
	data.Items = upsertTagItem(data.Items, idx, item)
	if err := t.saveLocked(data); err != nil {
		return TagItem{}, err
	}
	return item, nil
}

// ToggleFavorite invierte el estado de favorito de un elemento.
func (t *TagsStore) ToggleFavorite(root, relPath string) (TagItem, error) {
	t.mu.Lock()
	defer t.mu.Unlock()

	cleanRoot, cleanRel, err := normalizeTagTarget(root, relPath)
	if err != nil {
		return TagItem{}, err
	}
	data, err := t.loadLocked()
	if err != nil {
		return TagItem{}, err
	}
	idx := findTagItemIndex(data.Items, cleanRoot, cleanRel)
	var item TagItem
	if idx >= 0 {
		item = cloneTagItem(data.Items[idx])
		item.Favorite = !item.Favorite
	} else {
		item = TagItem{Root: cleanRoot, RelPath: cleanRel, Tags: []string{}, Favorite: true}
	}
	item.UpdatedAt = time.Now().UTC().Format(time.RFC3339Nano)
	data.Items = upsertTagItem(data.Items, idx, item)
	if err := t.saveLocked(data); err != nil {
		return TagItem{}, err
	}
	return item, nil
}

// SetFavorite establece explícitamente el estado de favorito de un elemento.
func (t *TagsStore) SetFavorite(root, relPath string, favorite bool) (TagItem, error) {
	t.mu.Lock()
	defer t.mu.Unlock()

	cleanRoot, cleanRel, err := normalizeTagTarget(root, relPath)
	if err != nil {
		return TagItem{}, err
	}
	data, err := t.loadLocked()
	if err != nil {
		return TagItem{}, err
	}
	idx := findTagItemIndex(data.Items, cleanRoot, cleanRel)
	var item TagItem
	if idx >= 0 {
		item = cloneTagItem(data.Items[idx])
	} else {
		item = TagItem{Root: cleanRoot, RelPath: cleanRel, Tags: []string{}}
	}
	item.Favorite = favorite
	item.UpdatedAt = time.Now().UTC().Format(time.RFC3339Nano)
	data.Items = upsertTagItem(data.Items, idx, item)
	if err := t.saveLocked(data); err != nil {
		return TagItem{}, err
	}
	return item, nil
}

// List devuelve elementos filtrados por carpeta raíz, etiqueta y/o favoritos.
func (t *TagsStore) List(filter TagsFilter) (TagsListResult, error) {
	t.mu.Lock()
	defer t.mu.Unlock()

	var cleanRoot string
	if strings.TrimSpace(filter.Root) != "" {
		var err error
		cleanRoot, err = canonicalizeRoot(filter.Root)
		if err != nil {
			return TagsListResult{}, err
		}
	}
	tagFilter := strings.TrimSpace(filter.Tag)

	data, err := t.loadLocked()
	if err != nil {
		return TagsListResult{}, err
	}

	items := make([]TagItem, 0)
	tagCounts := make(map[string]int)
	tagDisplay := make(map[string]string)
	favCount := 0

	for _, it := range data.Items {
		if cleanRoot != "" && !sameRootPath(it.Root, cleanRoot) {
			continue
		}
		if it.Favorite {
			favCount++
		}
		for _, tg := range it.Tags {
			lk := strings.ToLower(tg)
			tagCounts[lk]++
			if _, ok := tagDisplay[lk]; !ok {
				tagDisplay[lk] = tg
			}
		}
		if filter.FavoritesOnly && !it.Favorite {
			continue
		}
		if tagFilter != "" && !hasTagFold(it.Tags, tagFilter) {
			continue
		}
		items = append(items, cloneTagItem(it))
	}

	allTags := make([]TagSummary, 0, len(tagCounts))
	for lk, cnt := range tagCounts {
		allTags = append(allTags, TagSummary{Name: tagDisplay[lk], Count: cnt})
	}
	sort.Slice(allTags, func(i, j int) bool {
		if allTags[i].Count != allTags[j].Count {
			return allTags[i].Count > allTags[j].Count
		}
		return strings.ToLower(allTags[i].Name) < strings.ToLower(allTags[j].Name)
	})

	return TagsListResult{
		Items:          items,
		AllTags:        allTags,
		FavoritesCount: favCount,
	}, nil
}

func (t *TagsStore) loadLocked() (tagsFileData, error) {
	raw, err := os.ReadFile(t.path)
	if err != nil {
		if os.IsNotExist(err) {
			return tagsFileData{Version: 1, Items: []TagItem{}}, nil
		}
		return tagsFileData{}, err
	}
	var data tagsFileData
	if err := json.Unmarshal(raw, &data); err != nil {
		return tagsFileData{}, fmt.Errorf("explorer: tags.json inválido: %w", err)
	}
	if data.Version == 0 {
		data.Version = 1
	}
	if data.Items == nil {
		data.Items = []TagItem{}
	}
	return data, nil
}

func (t *TagsStore) saveLocked(data tagsFileData) error {
	data.Version = 1
	sort.Slice(data.Items, func(i, j int) bool {
		if data.Items[i].Root != data.Items[j].Root {
			return data.Items[i].Root < data.Items[j].Root
		}
		return data.Items[i].RelPath < data.Items[j].RelPath
	})
	return writeJSONAtomic0600(t.path, data)
}

func normalizeTagTarget(root, relPath string) (string, string, error) {
	cleanRoot, err := canonicalizeRoot(root)
	if err != nil {
		return "", "", err
	}
	cleanRel, err := CleanRelPath(relPath)
	if err != nil {
		return "", "", err
	}
	return cleanRoot, cleanRel, nil
}

func canonicalizeRoot(root string) (string, error) {
	if strings.TrimSpace(root) == "" {
		return "", errors.New("explorer: carpeta raíz obligatoria")
	}
	abs, err := filepath.Abs(strings.TrimSpace(root))
	if err != nil {
		return "", err
	}
	if resolved, rerr := filepath.EvalSymlinks(abs); rerr == nil {
		return filepath.Clean(resolved), nil
	}
	return filepath.Clean(abs), nil
}

func sameRootPath(a, b string) bool {
	if runtime.GOOS == "windows" {
		return strings.EqualFold(filepath.Clean(a), filepath.Clean(b))
	}
	return filepath.Clean(a) == filepath.Clean(b)
}

func normalizeTag(raw string) (string, error) {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" {
		return "", errors.New("la etiqueta no puede estar vacía")
	}
	// Colapsar espacios internos repetidos y rechazar caracteres de control.
	var b strings.Builder
	prevSpace := false
	for _, r := range trimmed {
		if r < 0x20 || r == 0x7f {
			return "", errors.New("la etiqueta contiene caracteres no permitidos")
		}
		if unicode.IsSpace(r) {
			if !prevSpace {
				b.WriteByte(' ')
				prevSpace = true
			}
			continue
		}
		b.WriteRune(r)
		prevSpace = false
	}
	out := strings.TrimSpace(b.String())
	if out == "" {
		return "", errors.New("la etiqueta no puede estar vacía")
	}
	if utf8.RuneCountInString(out) > maxTagLength {
		return "", fmt.Errorf("la etiqueta supera el máximo de %d caracteres", maxTagLength)
	}
	return out, nil
}

func findTagItemIndex(items []TagItem, root, relPath string) int {
	for i, it := range items {
		if sameRootPath(it.Root, root) && it.RelPath == relPath {
			return i
		}
	}
	return -1
}

func upsertTagItem(items []TagItem, idx int, item TagItem) []TagItem {
	// Si ya no tiene etiquetas ni favorito, quitar del índice para mantener tags.json limpio.
	if len(item.Tags) == 0 && !item.Favorite {
		if idx >= 0 {
			return append(items[:idx], items[idx+1:]...)
		}
		return items
	}
	if idx >= 0 {
		items[idx] = item
		return items
	}
	return append(items, item)
}

func cloneTagItem(it TagItem) TagItem {
	cp := it
	cp.Tags = make([]string, len(it.Tags))
	copy(cp.Tags, it.Tags)
	return cp
}

func hasTagFold(tags []string, want string) bool {
	for _, tg := range tags {
		if strings.EqualFold(tg, want) {
			return true
		}
	}
	return false
}

func writeJSONAtomic0600(dstPath string, v any) error {
	dir := filepath.Dir(dstPath)
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return err
	}
	raw, err := json.MarshalIndent(v, "", "  ")
	if err != nil {
		return err
	}
	raw = append(raw, '\n')

	tmp, err := os.CreateTemp(dir, ".click2read-meta-*.tmp")
	if err != nil {
		return err
	}
	tmpName := tmp.Name()
	cleanup := true
	defer func() {
		if cleanup {
			_ = os.Remove(tmpName)
		}
	}()
	_ = tmp.Chmod(0o600)
	if _, err := tmp.Write(raw); err != nil {
		_ = tmp.Close()
		return err
	}
	if err := tmp.Sync(); err != nil {
		_ = tmp.Close()
		return err
	}
	if err := tmp.Close(); err != nil {
		return err
	}
	if err := os.Rename(tmpName, dstPath); err != nil {
		if _, serr := os.Stat(dstPath); serr == nil {
			if rerr := os.Remove(dstPath); rerr != nil {
				return rerr
			}
			if err2 := os.Rename(tmpName, dstPath); err2 != nil {
				return err2
			}
		} else {
			return err
		}
	}
	_ = os.Chmod(dstPath, 0o600)
	cleanup = false
	return nil
}

// FormatBatchNumber ayuda a los callers/tests a verificar el formato numérico aplicado.
