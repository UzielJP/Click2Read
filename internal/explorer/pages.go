package explorer

import (
	"context"
	"os"
	"path/filepath"
	"runtime"
	"sync"
	"time"
)

// PageCache keeps only the active mobile listing. A new first page always
// rescans. File reads still go through Resolve, never through this snapshot.
type PageCache struct {
	mu         sync.Mutex
	key        any
	value      any
	generation uint64
	timer      *time.Timer
}

func (p *PageCache) Invalidate() { p.begin(nil, 0) }

func (p *PageCache) begin(key any, offset int) (any, uint64) {
	p.mu.Lock()
	defer p.mu.Unlock()
	if offset > 0 && key == p.key && p.value != nil {
		return p.value, p.generation
	}
	if p.timer != nil {
		p.timer.Stop()
	}
	p.generation++
	p.key, p.value = key, nil
	return nil, p.generation
}

func (p *PageCache) keep(gen uint64, value any, total, limit int) {
	p.mu.Lock()
	defer p.mu.Unlock()
	if gen != p.generation || total <= limit || total > 250000 {
		return
	}
	p.value = value
	p.timer = time.AfterFunc(5*time.Minute, func() {
		p.mu.Lock()
		defer p.mu.Unlock()
		if p.generation == gen {
			p.value = nil
		}
	})
}

func lazyMetadata(snapshot bool, sort string) bool {
	// Windows already returns metadata in the directory enumeration.
	return runtime.GOOS != "windows" && snapshot && (sort == "" || sort == "name" || sort == "type")
}

// Copy only the requested page. A disappearing file must not shift the cursor
// or cause a repeated page. Re-check containment even for cached names.
func (s *Store) page(entries []Entry, offset, limit int) ([]Entry, int, error) {
	offset = min(offset, len(entries))
	end := min(len(entries), offset+limit)
	out := make([]Entry, 0, end-offset)
	var root *os.Root
	for _, e := range entries[offset:end] {
		if e.ModTime == "" {
			if root == nil {
				var err error
				root, err = os.OpenRoot(s.root)
				if err != nil {
					return nil, offset, err
				}
				defer root.Close()
			}
			info, err := root.Stat(filepath.FromSlash(e.RelPath))
			if err != nil || info.IsDir() != e.IsDir {
				continue
			}
			e = buildEntry(e.Name, e.RelPath, info)
			if e.IsDir {
				e.ItemCount = -1
			}
		}
		out = append(out, e)
	}
	return out, end, nil
}

func (p *PageCache) Search(ctx context.Context, s *Store, o SearchOptions) (SearchResult, error) {
	offset, limit := normalizePagination(o.Offset, o.Limit)
	request := o
	o.Format, o.HideDots, o.Reuse = "", false, false
	o.Offset, o.Limit, o.snapshot = 0, 0, true
	key := struct {
		Root string
		Opt  SearchOptions
	}{s.root, o}
	reuseOffset := offset
	if request.Reuse {
		reuseOffset = 1
	}
	cached, gen := p.begin(key, reuseOffset)
	r, ok := cached.(SearchResult)
	if !ok {
		var err error
		r, err = s.Search(ctx, o)
		if err != nil {
			return SearchResult{}, err
		}
		if len(formatGroups[o.Category]) > 0 {
			r.tags = make([]byte, len(r.Entries))
			for i, e := range r.Entries {
				r.tags[i] = formatCode(o.Category, e.Name)
				if o.HideNoise && systemNoise(e.Name) {
					r.tags[i] |= 128
				}
			}
			p.keep(gen, r, r.Total, 0)
		} else {
			p.keep(gen, r, r.Total, limit)
		}
	}
	r.Limit = limit
	var err error
	r.Offset = min(offset, r.Total)
	if r.tags != nil {
		request.HideDots = request.HideDots || request.HideNoise
		choices, selected, total := formatWindow(request, r.tags)
		r.Formats, r.Total = choices, total
		r.Offset = min(offset, total)
		page := make([]Entry, 0, limit)
		rank := 0
		for i, tag := range r.tags {
			if !matchesTag(request, tag, selected) {
				continue
			}
			if rank >= offset {
				page = append(page, r.Entries[i])
			}
			rank++
			if len(page) == limit {
				break
			}
		}
		r.NextOffset = r.Offset + len(page)
		r.Entries, _, err = s.page(page, 0, limit)
	} else {
		r.Entries, r.NextOffset, err = s.page(r.Entries, offset, limit)
	}
	r.HasMore = r.NextOffset < r.Total
	return r, err
}

func (p *PageCache) List(s *Store, dir string, o ListOptions) (ListResult, error) {
	if !o.SkipFolderCounts {
		return s.List(dir, o)
	}
	offset, limit := normalizePagination(o.Offset, o.Limit)
	o.Offset, o.Limit, o.snapshot = 0, 0, true
	key := struct {
		Root, Dir string
		Opt       ListOptions
	}{s.root, dir, o}
	cached, gen := p.begin(key, offset)
	r, ok := cached.(ListResult)
	if !ok {
		var err error
		r, err = s.List(dir, o)
		if err != nil {
			return ListResult{}, err
		}
		p.keep(gen, r, r.Total, limit)
	}
	r.Limit = limit
	var err error
	r.Offset = min(offset, r.Total)
	r.Entries, r.NextOffset, err = s.page(r.Entries, offset, limit)
	r.HasMore = r.NextOffset < r.Total
	return r, err
}
