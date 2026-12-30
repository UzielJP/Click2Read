package explorer

import (
	"context"
	"os"
	"path/filepath"
	"testing"
)

func TestListItemCountFolderSizeAndCategoryGroups(t *testing.T) {
	root := t.TempDir()
	sub := filepath.Join(root, "Docs")
	nested := filepath.Join(sub, "Sub")
	if err := os.MkdirAll(nested, 0o755); err != nil {
		t.Fatal(err)
	}
	write := func(rel string, size int) {
		p := filepath.Join(root, filepath.FromSlash(rel))
		if err := os.MkdirAll(filepath.Dir(p), 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(p, make([]byte, size), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	write("Docs/informe.pdf", 1200)
	write("Docs/Sub/notas.md", 300)
	write("Docs/Sub/tabla.xlsx", 500)
	write("Fotos/a.png", 900)
	write("Codigo/main.go", 400)
	write("Raros/dato.qwertybin", 2500)

	st, err := Open(Options{Root: root, MetaDir: t.TempDir()})
	if err != nil {
		t.Fatal(err)
	}

	// List devuelve ItemCount inmediato solo para carpetas.
	listRes, err := st.List("", ListOptions{SortBy: "name"})
	if err != nil {
		t.Fatal(err)
	}
	var docsEntry Entry
	for _, e := range listRes.Entries {
		if e.Name == "Docs" {
			docsEntry = e
		}
	}
	if !docsEntry.IsDir || docsEntry.ItemCount != 2 {
		t.Fatalf("Docs ItemCount esperado=2, obtenido=%+v", docsEntry)
	}

	// FolderSize calcula recursivamente peso y conteos.
	fsRes, err := st.FolderSize(context.Background(), "Docs", 1000)
	if err != nil {
		t.Fatal(err)
	}
	if fsRes.Size != 2000 || fsRes.Files != 3 || fsRes.Dirs != 1 || fsRes.Truncated {
		t.Fatalf("FolderSize inesperado: %+v", fsRes)
	}

	// Search con grupo "docs" incluye pdf + office + markdown.
	docsSearch, err := st.Search(context.Background(), SearchOptions{
		Category: "docs",
		SortBy:   "size",
		Desc:     true,
	})
	if err != nil {
		t.Fatal(err)
	}
	if docsSearch.Total != 3 || docsSearch.Entries[0].Name != "informe.pdf" {
		t.Fatalf("Search category=docs inesperado: %+v", docsSearch)
	}

	// Search con MinSize filtra por peso mínimo.
	bigSearch, err := st.Search(context.Background(), SearchOptions{
		MinSize: 1000,
		SortBy:  "size",
		Desc:    true,
	})
	if err != nil {
		t.Fatal(err)
	}
	if bigSearch.Total != 2 || bigSearch.Entries[0].Name != "dato.qwertybin" {
		t.Fatalf("Search minSize=1000 inesperado: %+v", bigSearch)
	}

	// Search con grupo "other" devuelve binarios sin lector.
	otherSearch, err := st.Search(context.Background(), SearchOptions{Category: "other"})
	if err != nil {
		t.Fatal(err)
	}
	if otherSearch.Total != 1 || otherSearch.Entries[0].Name != "dato.qwertybin" {
		t.Fatalf("Search category=other inesperado: %+v", otherSearch)
	}
}
