package explorer

import (
	"bufio"
	"context"
	"encoding/binary"
	"encoding/json"
	"errors"
	"io"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"sync"
	"time"
	"unicode/utf8"
)

// The Android service owns revision.json, outside shared storage. Its revision
// covers MediaStore resets and updates. The age limit covers unreported changes.
type MobileIndex struct {
	Dir            string
	mu             sync.Mutex
	building       chan struct{}
	sampleRevision mediaRevision
	samples        map[string]*indexSample
	epoch          uint64
	retryAfter     time.Time
}

// Published once per category. Closing ready makes rows immutable for readers.
type indexSample struct {
	ready chan struct{}
	rows  []Entry
}
type mediaRevision struct{ Root, Version string }
type indexSection struct {
	Total   int
	Offsets []int64
}

const filterVersion = 3

type indexHeader struct {
	FilterVersion int
	Revision      mediaRevision
	Sections      map[string]indexSection
}

const indexBlock = 200
const indexName = "names-v1.idx"

var buckets = []string{"image", "pdf", "docs", "ebook", "audio", "video", "archive", "code", "other"}
var errIndex = errors.New("unavailable file index")

func (m *MobileIndex) revision(s *Store) (r mediaRevision) {
	if m.Dir == "" {
		return
	}
	b, err := os.ReadFile(filepath.Join(m.Dir, "revision.json"))
	if err != nil || json.Unmarshal(b, &r) != nil || r.Root != s.root || r.Version == "" {
		return mediaRevision{}
	}
	return
}

func (m *MobileIndex) Invalidate() {
	if m.Dir == "" {
		return
	}
	m.mu.Lock()
	defer m.mu.Unlock()
	m.epoch++
	m.retryAfter = time.Time{}
	_ = os.Remove(filepath.Join(m.Dir, indexName))
}

func (m *MobileIndex) open(rev mediaRevision) (*os.File, indexHeader) {
	var h indexHeader
	f, err := os.Open(filepath.Join(m.Dir, indexName))
	if err != nil {
		return nil, h
	}
	st, err := f.Stat()
	var footer [8]byte
	if err == nil && time.Since(st.ModTime()) >= 0 && time.Since(st.ModTime()) < 10*time.Minute && st.Size() > 8 {
		if _, err = f.ReadAt(footer[:], st.Size()-8); err == nil {
			n := int64(binary.LittleEndian.Uint64(footer[:]))
			if n > 0 && n < 1<<20 && n <= st.Size()-8 && json.NewDecoder(io.NewSectionReader(f, st.Size()-8-n, n)).Decode(&h) == nil && h.FilterVersion == filterVersion && h.Revision == rev && len(h.Sections) == len(buckets) {
				return f, h
			}
		}
	}
	f.Close()
	return nil, h
}

// Concurrent requests share a single scan. Canceling one client does not
// interrupt the scan needed by another client.
func (m *MobileIndex) Warm(s *Store) <-chan struct{} {
	rev := m.revision(s)
	if rev.Root == "" {
		return nil
	}
	m.mu.Lock()
	defer m.mu.Unlock()
	if m.building != nil {
		return m.building
	}
	if time.Now().Before(m.retryAfter) {
		return nil
	}
	if f, _ := m.open(rev); f != nil {
		f.Close()
		return nil
	}
	done := make(chan struct{})
	m.building = done
	epoch := m.epoch
	samples := make(map[string]*indexSample)
	for _, key := range buckets {
		samples[key] = &indexSample{ready: make(chan struct{})}
	}
	m.samples = samples
	m.sampleRevision = rev
	go func() {
		err := m.build(s, rev, epoch, samples)
		m.mu.Lock()
		if err != nil && epoch == m.epoch && rev == m.revision(s) {
			m.retryAfter = time.Now().Add(time.Minute)
		}
		m.samples = nil
		m.building = nil
		close(done)
		m.mu.Unlock()
	}()
	return done
}

func (m *MobileIndex) Search(ctx context.Context, s *Store, o SearchOptions) (SearchResult, bool) {
	return m.SearchPage(ctx, s, o, false)
}

func (m *MobileIndex) SearchPage(ctx context.Context, s *Store, o SearchOptions, preview bool) (SearchResult, bool) {
	if o.HideNoise || ctx.Err() != nil || m.Dir == "" || o.RelDir != "" || o.Query != "" || o.Ext != "" || o.MinSize != 0 || o.SortBy != "" && o.SortBy != "name" || !o.FilesOnly {
		return SearchResult{}, false
	}
	rev := m.revision(s)
	if rev.Root == "" {
		return SearchResult{}, false
	}
	f, h := m.open(rev)
	if f == nil {
		if done := m.Warm(s); done != nil {
			var ready <-chan struct{}
			var sample *indexSample
			if preview && o.Format == "" && o.Offset == 0 {
				m.mu.Lock()
				if m.building == done && m.sampleRevision == rev {
					sample = m.samples[o.Category]
				}
				m.mu.Unlock()
				if sample != nil {
					ready = sample.ready
				}
			}
			select {
			case <-ready:
				_, limit := normalizePagination(0, o.Limit)
				rows, _, err := s.page(sample.rows, 0, limit)
				if err == nil && len(rows) > 0 && m.revision(s) == rev {
					return SearchResult{Entries: rows, Pending: true, Limit: limit}, true
				}
				select {
				case <-done:
				case <-ctx.Done():
					return SearchResult{}, false
				}
			case <-ctx.Done():
				return SearchResult{}, false
			case <-done:
			}
		}
		f, h = m.open(m.revision(s))
		if f == nil {
			return SearchResult{}, false
		}
	}
	defer f.Close()
	section, ok := h.Sections[o.Category]
	if !ok || section.Total < 0 || section.Total > 250000 || len(section.Offsets) != (section.Total+indexBlock-1)/indexBlock+1 {
		return SearchResult{}, false
	}
	offset, limit := normalizePagination(o.Offset, o.Limit)
	total := section.Total
	var tags []byte
	var choices []FormatChoice
	var selected byte
	if len(formatGroups[o.Category]) > 0 {
		tags = make([]byte, total)
		if _, err := f.ReadAt(tags, section.Offsets[len(section.Offsets)-1]); err != nil {
			return SearchResult{}, false
		}
		choices, selected, total = formatWindow(o, tags)
	}
	offset = min(offset, total)
	end := min(offset+limit, total)
	lo, hi := offset, end
	if o.Desc {
		lo, hi = total-end, total-offset
	}
	rows := make([]Entry, 0, hi-lo)
	var paths []string
	loaded := -1
	rank := 0
	for i := 0; i < section.Total && rank < hi; i++ {
		if tags != nil && !matchesTag(o, tags[i], selected) {
			continue
		}
		rank++
		if rank <= lo {
			continue
		}
		block := i / indexBlock
		if loaded != block {
			loaded = block
			start, stop := section.Offsets[block], section.Offsets[block+1]
			if start < 0 || stop <= start || stop-start > 8<<20 || json.NewDecoder(io.NewSectionReader(f, start, stop-start)).Decode(&paths) != nil || len(paths) != min(indexBlock, section.Total-block*indexBlock) {
				m.Invalidate()
				return SearchResult{}, false
			}
		}
		p := paths[i%indexBlock]
		rows = append(rows, Entry{Name: filepath.Base(p), RelPath: p})
	}
	if o.Desc {
		for i, j := 0, len(rows)-1; i < j; i, j = i+1, j-1 {
			rows[i], rows[j] = rows[j], rows[i]
		}
	}
	entries, _, err := s.page(rows, 0, len(rows))
	if err != nil {
		return SearchResult{}, false
	}
	if len(entries) != len(rows) {
		m.Invalidate()
		return SearchResult{}, false
	}
	return SearchResult{Entries: entries, Offset: offset, NextOffset: end, Formats: choices, Total: total, HasMore: end < total, Limit: limit}, true
}

type indexItem struct {
	rel, lower string
}

func (m *MobileIndex) build(s *Store, rev mediaRevision, epoch uint64, samples map[string]*indexSample) error {
	type group struct {
		items     []indexItem
		sample    *indexSample
		published bool
	}
	groups := make(map[string]*group, len(buckets))
	for _, key := range buckets {
		groups[key] = &group{sample: samples[key]}
	}
	cache := make(map[string]*group)
	root, err := os.OpenRoot(s.root)
	if err != nil {
		return err
	}
	defer root.Close()
	count := 0
	var priority []string
	dirs := []string{"."}
	budget := 24 << 20
	for len(dirs)+len(priority) > 0 {
		m.mu.Lock()
		invalid := epoch != m.epoch
		m.mu.Unlock()
		if invalid {
			return errIndex
		}

		var dir string
		if len(priority) > 0 {
			dir = priority[0]
			priority = priority[1:]
		} else {
			dir = dirs[len(dirs)-1]
			dirs = dirs[:len(dirs)-1]
		}
		d, err := root.Open(dir)
		if err != nil {
			if dir == "." {
				return err
			}
			continue
		}
		for {
			files, readErr := d.ReadDir(512)
			if readErr != nil && readErr != io.EOF {
				d.Close()
				return readErr
			}
			for _, de := range files {
				name := de.Name()
				if !utf8.ValidString(name) {
					continue
				}
				rel := name
				if dir != "." {
					rel = dir + "/" + name
				}
				budget -= len(rel) + len(name)
				if budget < 0 || count >= 250000 || len(dirs)+len(priority) > 50000 {
					d.Close()
					return errIndex
				}
				if de.IsDir() {
					if !shouldSkipRootSystemDir("", rel, name) {
						switch strings.ToLower(rel) {
						case "download", "downloads", "documents", "docs", "books", "dcim", "dcim/camera", "pictures", "music", "movies":
							priority = append(priority, rel)
						default:
							dirs = append(dirs, rel)
						}
					}
					continue
				}
				if de.Type()&os.ModeSymlink != 0 {
					info, e := root.Stat(rel)
					if e != nil || info.IsDir() {
						continue
					}
				}
				ext := strings.ToLower(filepath.Ext(name))
				// Hidden files and extensionless names may have special classifications.
				cacheable := ext != "" && name[0] != '.'
				g := cache[ext]
				if !cacheable || g == nil {
					cat, _, _, _, _, _ := classifyFormat(ext, name, false)
					g = groups[filterBucket(cat, ext)]
					if g == nil {
						g = groups["other"]
					}
					if cacheable && len(cache) < 2048 {
						cache[ext] = g
					}
				}
				if !g.published && len(g.sample.rows) < 24 {
					g.sample.rows = append(g.sample.rows, Entry{Name: name, RelPath: rel})
				}
				g.items = append(g.items, indexItem{rel, strings.ToLower(name)})
				count++
			}
			for _, g := range groups {
				if !g.published && len(g.sample.rows) > 0 {
					close(g.sample.ready)
					g.published = true
				}
			}
			if readErr == io.EOF {
				break
			}
		}
		d.Close()
	}

	tmp := filepath.Join(m.Dir, indexName+".tmp")
	f, err := os.OpenFile(tmp, os.O_CREATE|os.O_TRUNC|os.O_WRONLY, 0600)
	if err != nil {
		return err
	}
	defer os.Remove(tmp)
	defer f.Close()
	w := bufio.NewWriterSize(f, 65536)
	h := indexHeader{filterVersion, rev, make(map[string]indexSection)}
	var pos int64
	for _, key := range buckets {
		items := groups[key].items
		sort.Slice(items, func(i, j int) bool {
			a, b := items[i], items[j]
			if a.lower == b.lower {
				return a.rel < b.rel
			}
			return a.lower < b.lower
		})
		sec := indexSection{Offsets: []int64{pos}}
		paths := make([]string, 0, indexBlock)
		flush := func() error {
			b, err := json.Marshal(paths)
			if err != nil {
				return err
			}
			if _, err = w.Write(b); err != nil {
				return err
			}
			pos += int64(len(b))
			sec.Offsets = append(sec.Offsets, pos)
			paths = paths[:0]
			return nil
		}
		for _, item := range items {

			paths = append(paths, item.rel)
			sec.Total++
			if len(paths) == indexBlock {
				if err := flush(); err != nil {
					return err
				}
			}
		}
		if len(paths) > 0 {
			if err := flush(); err != nil {
				return err
			}
		}
		if len(formatGroups[key]) > 0 {
			tags := make([]byte, len(items))
			for i, item := range items {
				tags[i] = formatCode(key, item.lower)
			}
			if _, err = w.Write(tags); err != nil {
				return err
			}
			pos += int64(len(tags))
		}
		h.Sections[key] = sec
	}
	b, err := json.Marshal(h)
	if err != nil {
		return err
	}
	if _, err = w.Write(b); err != nil {
		return err
	}
	if err = binary.Write(w, binary.LittleEndian, uint64(len(b))); err != nil {
		return err
	}
	if err = w.Flush(); err != nil {
		return err
	}
	if err = f.Close(); err != nil {
		return err
	}
	m.mu.Lock()
	defer m.mu.Unlock()
	if epoch != m.epoch || m.revision(s) != rev {
		return errIndex
	}
	return os.Rename(tmp, filepath.Join(m.Dir, indexName))
}
