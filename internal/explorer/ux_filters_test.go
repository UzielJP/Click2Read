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

	quick, err := st.List("", ListOptions{SortBy: "name", SkipFolderCounts: true})
	if err != nil || quick.Total != listRes.Total || len(quick.Entries) != len(listRes.Entries) {
		t.Fatalf("listado sin recuentos: %+v, %v", quick, err)
	}
	for i, e := range quick.Entries {
		if e.Name != listRes.Entries[i].Name || (e.IsDir && e.ItemCount != -1) {
			t.Fatalf("orden o conteo incorrecto: %+v", e)
		}
	}

	// FolderSize calcula recursivamente peso y conteos.
	fsRes, err := st.FolderSize(context.Background(), "Docs", 1000)
	if err != nil {
		t.Fatal(err)
	}
	if fsRes.Size != 2000 || fsRes.Files != 3 || fsRes.Dirs != 1 || fsRes.Truncated {
		t.Fatalf("FolderSize inesperado: %+v", fsRes)
	}

	// Search con grupo "docs" incluye office + markdown, sin PDF.
	docsSearch, err := st.Search(context.Background(), SearchOptions{
		Category: "docs",
		SortBy:   "size",
		Desc:     true,
	})
	if err != nil {
		t.Fatal(err)
	}
	if docsSearch.Total != 2 || docsSearch.Entries[0].Name != "tabla.xlsx" || docsSearch.Entries[1].Name != "notas.md" {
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

func TestCleanRelPathAndroidScreenshotColons(t *testing.T) {
	got, err := cleanRelPathForOS("Pictures/Screenshots/Screenshot_2026-12-30-03:16:14.jpg", false)
	if err != nil || got != "Pictures/Screenshots/Screenshot_2026-12-30-03:16:14.jpg" {
		t.Fatalf("POSIX/Android screenshot con ':' debía permitirse, obtuve got=%q err=%v", got, err)
	}
	for _, bad := range []string{`C:\Windows\win.ini`, `c:rel.txt`} {
		if _, err := cleanRelPathForOS(bad, false); err != ErrOutsideRoot {
			t.Fatalf("prefijo de unidad Windows %q debía rechazarse en todos los SO, obtuve %v", bad, err)
		}
	}
	if _, err := cleanRelPathForOS("nota.txt:Zone.Identifier", true); err != ErrOutsideRoot {
		t.Fatalf("NTFS ADS debía rechazarse en Windows, obtuve %v", err)
	}
}

func TestSearchBFSAndroidSkipAndNoFoldersInTypeFilters(t *testing.T) {
	root := t.TempDir()
	write := func(rel string, data []byte) {
		p := filepath.Join(root, filepath.FromSlash(rel))
		if err := os.MkdirAll(filepath.Dir(p), 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(p, data, 0o644); err != nil {
			t.Fatal(err)
		}
	}
	// Simular caché gigante en Android/data (no debe bloquear Pictures/Screenshots ni Android/media).
	for i := 0; i < 60; i++ {
		write("Android/data/com.app.cache/item_"+string(rune('a'+(i%26)))+string(rune('0'+(i/26)))+".jpg", []byte{0xFF, 0xD8, 0xFF, 0xD9})
	}
	write("Android/media/com.whatsapp/foto_wa.jpg", []byte{0xFF, 0xD8, 0xFF, 0xD9})
	write("Pictures/Screenshots/captura.jpg", []byte{0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A})
	write("DCIM/Camera/variante.jfif", []byte{0xFF, 0xD8, 0xFF, 0xD9})
	write("Docs/Sub/informe.pdf", []byte("%PDF-1.4"))
	write("Docs/Sub/apunte.docx", []byte("PK"))
	write("Audio/Podcast/ep1.mp3", []byte("ID3"))
	write("Video/Clips/demo.mp4", []byte("ftyp"))

	st, err := Open(Options{Root: root, MetaDir: t.TempDir()})
	if err != nil {
		t.Fatal(err)
	}

	// Clasificación de .jfif, .jpe, .pjpeg con MIME image/jpeg.
	for _, ext := range []string{".jfif", ".jpe", ".pjpeg"} {
		cat, viewer, viewable, _, _, mimeType := classifyFile(ext, "foto"+ext)
		if cat != "image" || viewer != "image" || !viewable || mimeType != "image/jpeg" {
			t.Fatalf("classifyFile(%s) inesperado: cat=%s viewer=%s viewable=%v mime=%s", ext, cat, viewer, viewable, mimeType)
		}
	}

	// Con MaxScanned=30, BFS omitiendo Android/data debe encontrar las 3 fotos de usuario y 0 carpetas.
	imgRes, err := st.Search(context.Background(), SearchOptions{
		Category:   "image",
		MaxScanned: 40,
	})
	if err != nil {
		t.Fatal(err)
	}
	if imgRes.Total != 3 {
		t.Fatalf("esperaba exactamente 3 imágenes de usuario (omitiendo Android/data), obtuve %d: %+v", imgRes.Total, imgRes.Entries)
	}
	for _, e := range imgRes.Entries {
		if e.IsDir || e.Category != "image" {
			t.Fatalf("filtro image devolvió entrada no válida: %+v", e)
		}
		if e.RelPath == "Android/data/com.app.cache/item_a0.jpg" {
			t.Fatalf("no debía entrar en Android/data: %+v", e)
		}
	}

	// Todos los filtros por tipo desde raíz deben devolver 0 carpetas y únicamente archivos coincidentes.
	for _, tc := range []struct {
		cat  string
		want int
	}{
		{"pdf", 1},
		{"docs", 1},
		{"audio", 1},
		{"video", 1},
	} {
		r, err := st.Search(context.Background(), SearchOptions{Category: tc.cat})
		if err != nil {
			t.Fatal(err)
		}
		if r.Total != tc.want {
			t.Fatalf("Search(%s) esperaba %d, obtuve %d: %+v", tc.cat, tc.want, r.Total, r.Entries)
		}
		for _, e := range r.Entries {
			if e.IsDir {
				t.Fatalf("Search(%s) devolvió carpeta: %+v", tc.cat, e)
			}
		}
	}
}
