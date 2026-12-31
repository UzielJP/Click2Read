package explorer

import (
	"context"
	"encoding/binary"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"testing"
	"time"
)

func testMobileIndex(t testing.TB, n int) (*Store, *MobileIndex, func(string)) {
	t.Helper()
	root := t.TempDir()
	s, err := Open(Options{Root: root, MetaDir: t.TempDir()})
	if err != nil {
		t.Fatal(err)
	}
	m := &MobileIndex{Dir: t.TempDir()}
	revision := func(version string) {
		data, _ := json.Marshal(mediaRevision{s.Root(), version})
		if err := os.WriteFile(filepath.Join(m.Dir, "revision.json"), data, 0600); err != nil {
			t.Fatal(err)
		}
	}
	revision("db/1")
	for i := 0; i < n; i++ {
		dir := filepath.Join(root, fmt.Sprintf("album%d", i/500))
		if i%500 == 0 {
			if err := os.Mkdir(dir, 0755); err != nil {
				t.Fatal(err)
			}
		}
		if err := os.WriteFile(filepath.Join(dir, fmt.Sprintf("photo%06d.JPG", i)), nil, 0600); err != nil {
			t.Fatal(err)
		}
	}
	return s, m, revision
}

func TestPersistentMobileIndex(t *testing.T) {
	s, m, revision := testMobileIndex(t, 405)
	ctx := context.Background()
	put := func(p string) {
		if err := os.MkdirAll(filepath.Dir(filepath.Join(s.root, p)), 0755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(filepath.Join(s.root, p), []byte("test"), 0600); err != nil {
			t.Fatal(err)
		}
	}
	for _, name := range []string{"Books/read.pdf", "Books/novel.epub", "Private/.nomedia", "Private/hidden.JPG", "Android/data/pkg/ignored.jpg", "Work/letter.docx", "code/notes.txt", "x.svg"} {
		put(name)
	}
	if done := m.Warm(s); done != nil {
		<-done
	}
	m = &MobileIndex{Dir: m.Dir}
	if done := m.Warm(s); done != nil {
		<-done
		t.Fatal("unexpected rebuild after restart")
	}
	opts := SearchOptions{Category: "image", SortBy: "name", FilesOnly: true, Limit: 93}
	for _, cat := range buckets {
		opts.Category = cat
		for _, desc := range []bool{false, true} {
			opts.Desc = desc
			for _, offset := range []int{0, 150, 200, 390, 500} {
				opts.Offset = offset
				want, err := s.Search(ctx, opts)
				got, ok := m.Search(ctx, s, opts)
				if err != nil || !ok || got.Total != want.Total || got.HasMore != want.HasMore || len(got.Entries) != len(want.Entries) {
					t.Fatalf("%s %d desc=%t: %v %v got=%d want=%d", cat, offset, desc, err, ok, got.Total, want.Total)
				}
				for i, e := range got.Entries {
					if e.RelPath != want.Entries[i].RelPath || e.ModTime == "" {
						t.Fatalf("row %d: %s want %s", i, e.RelPath, want.Entries[i].RelPath)
					}
				}
			}
		}
	}
	opts = SearchOptions{Category: "pdf", FilesOnly: true, Limit: 200}
	put("new.pdf")
	revision("db/2")
	if got, ok := m.Search(ctx, s, opts); !ok || got.Total != 2 {
		t.Fatal(got)
	}
	if err := os.WriteFile(filepath.Join(m.Dir, indexName), []byte("truncated"), 0600); err != nil {
		t.Fatal(err)
	}
	if got, ok := m.Search(ctx, s, opts); !ok || got.Total != 2 {
		t.Fatal(got)
	}
	opts.Query = "new"
	if _, ok := m.Search(ctx, s, opts); ok {
		t.Fatal("specialized query must fall back")
	}
	opts.Query = ""
	m.Invalidate()
	if _, err := os.Stat(filepath.Join(m.Dir, indexName)); !os.IsNotExist(err) {
		t.Fatal(err)
	}
	revision("")
	if _, ok := m.Search(ctx, s, opts); ok {
		t.Fatal("missing access marker")
	}
}

func BenchmarkIndexDisk(b *testing.B) {
	s, m, _ := testMobileIndex(b, 10000)
	ctx := context.Background()
	o := SearchOptions{Category: "image", FilesOnly: true, Offset: 4000, Limit: 200, SortBy: "name"}
	if done := m.Warm(s); done != nil {
		<-done
	}
	st, err := os.Stat(filepath.Join(m.Dir, indexName))
	if err != nil {
		b.Fatal(err)
	}
	b.Log("index bytes", st.Size())
	b.Run("Reopen", func(b *testing.B) {
		for b.Loop() {
			reader := &MobileIndex{Dir: m.Dir}
			if r, ok := reader.Search(ctx, s, o); !ok || len(r.Entries) != 200 {
				b.Fatal("index miss")
			}
		}
	})
	b.Run("Walk", func(b *testing.B) {
		for b.Loop() {
			if r, err := s.Search(ctx, o); err != nil || len(r.Entries) != 200 {
				b.Fatal(err)
			}
		}
	})
}

func TestFilterPreviewIsolation(t *testing.T) {
	s, m, _ := testMobileIndex(t, 55)
	for _, file := range []string{"a.PDF", "z.docx", "a.zip", "b.mp3", "c.jpg", ".env.special", "not.special"} {
		if err := os.WriteFile(filepath.Join(s.root, file), nil, 0600); err != nil {
			t.Fatal(err)
		}
	}
	rev := m.revision(s)
	m.sampleRevision = rev
	m.building = make(chan struct{})
	m.samples = make(map[string]*indexSample)
	for _, cat := range buckets {
		m.samples[cat] = &indexSample{ready: make(chan struct{})}
	}
	if err := m.build(s, rev, 0, m.samples); err != nil {
		t.Fatal(err)
	}
	if err := os.Remove(filepath.Join(m.Dir, indexName)); err != nil {
		t.Fatal(err)
	}
	for _, cat := range []string{"pdf", "docs", "image", "code", "other", "audio", "archive"} {
		ctx, cancel := context.WithCancel(context.Background())
		opts := SearchOptions{Category: cat, FilesOnly: true, Limit: 20}
		select {
		case <-m.samples[cat].ready:
		default:
			cancel()
			t.Fatal(cat)
		}
		r, ok := m.SearchPage(ctx, s, opts, true)
		cancel()
		if !ok || !r.Pending || r.HasMore || len(r.Entries) == 0 || len(r.Entries) > 20 {
			t.Fatal(cat, r)
		}
		for _, e := range r.Entries {
			if !categoryMatches(expandCategoryFilter(cat), e.Category, e.Ext) {
				t.Fatal(cat, e)
			}
		}
	}
}

func BenchmarkColdFilters(b *testing.B) {
	s, m, _ := testMobileIndex(b, 10000)
	dir := filepath.Join(s.root, "Download")
	if err := os.Mkdir(dir, 0755); err != nil {
		b.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dir, "book.PDF"), nil, 0600); err != nil {
		b.Fatal(err)
	}
	var first int64
	for b.Loop() {
		m.Invalidate()
		start := time.Now()
		opts := SearchOptions{FilesOnly: true, Category: "pdf", Limit: 48}
		r, ok := m.SearchPage(context.Background(), s, opts, true)
		first += time.Since(start).Nanoseconds()
		if !ok || len(r.Entries) != 1 {
			b.Fatal(r)
		}
		if _, ok = m.Search(context.Background(), s, opts); !ok {
			b.Fatal("missing index")
		}
	}
	b.ReportMetric(float64(first)/float64(b.N), "ns/first")
}

func TestExclusiveBucketsAndLegacyIndex(t *testing.T) {
	s, m, _ := testMobileIndex(t, 0)
	want := map[string]string{
		"a.PDF": "pdf", "b.doc": "docs", "c.docx": "docs", "d.TXT": "docs", "e.md": "docs", "f.pages": "docs",
		"x.svg": "image", "raw.nef": "image", "photo.jpg": "image", "g.mobi": "ebook", "h.epub": "ebook", "i.cbz": "ebook",
		"j.js": "code", "k.json": "code", "l.html": "code", "m.zip": "archive", "n.mp4": "video", "o.wav": "audio", "p.bin": "other",
	}
	for file := range want {
		if err := os.WriteFile(filepath.Join(s.root, file), nil, 0600); err != nil {
			t.Fatal(err)
		}
	}
	old := indexHeader{Revision: m.revision(s), Sections: map[string]indexSection{}}
	for _, key := range buckets {
		old.Sections[key] = indexSection{Offsets: []int64{0}}
	}
	b, err := json.Marshal(old)
	if err != nil {
		t.Fatal(err)
	}
	if err = os.WriteFile(filepath.Join(m.Dir, indexName), binary.LittleEndian.AppendUint64(b, uint64(len(b))), 0600); err != nil {
		t.Fatal(err)
	}
	for _, indexed := range []bool{true, false} {
		seen := map[string]bool{}
		for _, key := range buckets {
			opts := SearchOptions{FilesOnly: true, Category: key, Limit: 100}
			var r SearchResult
			if indexed {
				var ok bool
				r, ok = m.Search(context.Background(), s, opts)
				if !ok {
					t.Fatal(key)
				}
			} else {
				r, err = s.Search(context.Background(), opts)
				if err != nil {
					t.Fatal(err)
				}
			}
			for _, e := range r.Entries {
				if seen[e.Name] || want[e.Name] != key {
					t.Fatalf("unexpected %s in %s", e.Name, key)
				}
				seen[e.Name] = true
			}
		}
		if len(seen) != len(want) {
			t.Fatalf("missing files indexed=%v: %v", indexed, seen)
		}
	}
}
