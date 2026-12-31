package explorer

import (
	"context"
	"fmt"
	"os"
	"path/filepath"
	"testing"
)

func TestSubformats(t *testing.T) {
	s, m, _ := testMobileIndex(t, 0)
	ctx := context.Background()
	var pages PageCache
	for _, cat := range buckets {
		for _, choice := range formatGroups[cat] {
			ext := choice.Hint
			for i, c := range ext {
				if c == ' ' {
					ext = ext[:i]
					break
				}
			}
			name := choice.ID + "." + ext
			if err := os.WriteFile(filepath.Join(s.root, name), nil, 0600); err != nil {
				t.Fatal(err)
			}
		}
	}
	for _, cat := range buckets {
		for _, choice := range formatGroups[cat] {
			opts := SearchOptions{Category: cat, Format: choice.ID, FilesOnly: true, Reuse: true}
			a, ok := m.Search(ctx, s, opts)
			b, err := pages.Search(ctx, s, opts)
			if !ok || err != nil || a.Total != 1 || b.Total != 1 || len(a.Entries) != 1 || len(b.Entries) != 1 || a.Entries[0].Name != b.Entries[0].Name || a.Entries[0].Name[:len(choice.ID)] != choice.ID {
				t.Fatalf("%s/%s indexed=%v fallback=%v %v", cat, choice.ID, a, b, err)
			}
		}
	}
}

func TestFormatPagination(t *testing.T) {
	s, m, _ := testMobileIndex(t, 0)
	for i := 0; i < 502; i++ {
		ext := "xlsx"
		if i%2 == 0 {
			ext = "odt"
		}
		if err := os.WriteFile(filepath.Join(s.root, fmt.Sprintf("file%03d.%s", i, ext)), nil, 0600); err != nil {
			t.Fatal(err)
		}
	}
	for _, file := range []string{".secret.docx", "notes.PDF", "other.odp"} {
		if err := os.WriteFile(filepath.Join(s.root, file), nil, 0600); err != nil {
			t.Fatal(err)
		}
	}
	ctx := context.Background()
	var pages PageCache
	for _, desc := range []bool{true, false} {
		o := SearchOptions{Category: "docs", FilesOnly: true, Format: "word", HideDots: true, Desc: desc, Limit: 48, Reuse: true}
		for i := 0; i < 251; {
			a, ok := m.Search(ctx, s, o)
			b, err := pages.Search(ctx, s, o)
			if !ok || err != nil || a.Total != 251 || b.Total != 251 || a.NextOffset != b.NextOffset || a.NextOffset <= i || len(a.Entries) != len(b.Entries) || a.Formats[1].Count != 251 || a.Formats[2].Count != 1 {
				t.Fatal(a, b, err)
			}
			for j, e := range a.Entries {
				n := i + j
				if desc {
					n = 250 - n
				}
				if e.Name != fmt.Sprintf("file%03d.odt", n*2) || b.Entries[j].Name != e.Name {
					t.Fatal(e)
				}
			}
			i = a.NextOffset
			o.Offset = i
		}
	}
	o := SearchOptions{Category: "docs", Format: "ppt", Query: "other", FilesOnly: true, Reuse: true}
	r, err := pages.Search(ctx, s, o)
	if err != nil || r.Total != 1 {
		t.Fatal(r, err)
	}
	pages.Invalidate()
	if err = os.Remove(filepath.Join(s.root, "other.odp")); err != nil {
		t.Fatal(err)
	}
	r, err = pages.Search(ctx, s, o)
	if err != nil || r.Total != 0 {
		t.Fatal(r, err)
	}
}
