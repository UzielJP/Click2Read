package explorer

import (
	"context"
	"os"
	"path/filepath"
	"testing"
)

func TestMobilePageCache(t *testing.T) {
	root := t.TempDir()
	st, err := Open(Options{Root: root, MetaDir: t.TempDir()})
	if err != nil {
		t.Fatal(err)
	}
	put := func(name string) {
		p := filepath.Join(root, name)
		if err := os.MkdirAll(filepath.Dir(p), 0755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(p, []byte("test"), 0600); err != nil {
			t.Fatal(err)
		}
	}
	for _, name := range []string{"DCIM/a.JPG", "Download/b.svg", "Books/c.png", "Books/story.epub", "Download/notes.pdf", "Books/test.mobi", "Work/sub/a.docx", "Android/data/app/hide.jpg"} {
		put(name)
	}
	var pages PageCache
	search := func(cat string, offset int) SearchResult {
		r, err := pages.Search(context.Background(), st, SearchOptions{Category: cat, FilesOnly: true, Limit: 1, Offset: offset, SortBy: "name"})
		if err != nil {
			t.Fatal(err)
		}
		return r
	}
	a := search("image", 0)
	if a.Total != 3 || a.Entries[0].Size != 4 || a.Entries[0].Name != "a.JPG" || a.NextOffset != 1 {
		t.Fatal(a)
	}
	put("new/0.jpg")
	b := search("image", 1)
	if b.Total != 3 || b.Entries[0].Name != "b.svg" {
		t.Fatal(b)
	}
	if err := os.Remove(filepath.Join(root, "Books/c.png")); err != nil {
		t.Fatal(err)
	}
	if c := search("image", 2); (lazyMetadata(true, "name") && len(c.Entries) != 0) || c.HasMore || c.NextOffset != 3 {
		t.Fatal(c)
	}
	entries := []Entry{{Name: "a.JPG", RelPath: "DCIM/a.JPG"}, {Name: "c.png", RelPath: "Books/c.png"}}
	if got, next, err := st.page(entries, 0, 2); err != nil || next != 2 || len(got) != 1 || got[0].Size != 4 || entries[0].Size != 0 {
		t.Fatal(got, next, err)
	}
	if d := search("image", 0); d.Entries[0].Name != "0.jpg" {
		t.Fatal(d)
	}
	for cat, want := range map[string]int{"docs": 1, "pdf": 1, "ebook": 2} {
		if got := search(cat, 0); got.Total != want {
			t.Fatal(cat, got)
		}
	}
	for _, sort := range []string{"name", "type", "size", "date"} {
		r, err := pages.List(st, "Books", ListOptions{SortBy: sort, SkipFolderCounts: true, Limit: 1})
		if err != nil || r.Total != 2 || !r.HasMore || r.Entries[0].Size != 4 {
			t.Fatal(sort, r, err)
		}
	}
}
