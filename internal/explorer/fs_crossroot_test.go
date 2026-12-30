package explorer

import (
	"errors"
	"os"
	"path/filepath"
	"testing"
)

func TestCopyToAndMoveToCrossRoot(t *testing.T) {
	base := t.TempDir()
	rootA := filepath.Join(base, "rootA")
	rootB := filepath.Join(base, "rootB")
	metaA := filepath.Join(base, "metaA")
	metaB := filepath.Join(base, "metaB")
	for _, d := range []string{rootA, rootB, metaA, metaB} {
		if err := os.MkdirAll(d, 0o755); err != nil {
			t.Fatal(err)
		}
	}

	stA, err := Open(Options{Root: rootA, MetaDir: metaA})
	if err != nil {
		t.Fatal(err)
	}
	stB, err := Open(Options{Root: rootB, MetaDir: metaB})
	if err != nil {
		t.Fatal(err)
	}

	// Crear archivo y carpeta con subarchivo en rootA.
	if err := os.MkdirAll(filepath.Join(rootA, "carpeta", "sub"), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(rootA, "hola.txt"), []byte("uno"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(rootA, "carpeta", "sub", "dato.txt"), []byte("dos"), 0o644); err != nil {
		t.Fatal(err)
	}

	// CopyTo archivo cross-root.
	if _, err := stA.CopyTo(stB, "hola.txt", "copiado.txt", false); err != nil {
		t.Fatalf("CopyTo file: %v", err)
	}
	if got, err := os.ReadFile(filepath.Join(rootB, "copiado.txt")); err != nil || string(got) != "uno" {
		t.Fatalf("copiado.txt mismatch: %q err=%v", string(got), err)
	}

	// CopyTo conflicto 409 sin overwrite, luego overwrite con respaldo en historial de rootB.
	if _, err := stA.CopyTo(stB, "hola.txt", "copiado.txt", false); !errors.Is(err, ErrConflict) {
		t.Fatalf("expected ErrConflict, got %v", err)
	}
	if err := os.WriteFile(filepath.Join(rootA, "hola.txt"), []byte("tres"), 0o644); err != nil {
		t.Fatal(err)
	}
	if _, err := stA.CopyTo(stB, "hola.txt", "copiado.txt", true); err != nil {
		t.Fatalf("CopyTo overwrite: %v", err)
	}
	if got, err := os.ReadFile(filepath.Join(rootB, "copiado.txt")); err != nil || string(got) != "tres" {
		t.Fatalf("copiado.txt overwrite mismatch: %q err=%v", string(got), err)
	}
	hist, err := stB.ListHistory("copiado.txt")
	if err != nil || len(hist) == 0 {
		t.Fatalf("expected backup history in dstStore, got len=%d err=%v", len(hist), err)
	}

	// CopyTo carpeta recursiva cross-root.
	if _, err := stA.CopyTo(stB, "carpeta", "carpeta-copy", false); err != nil {
		t.Fatalf("CopyTo dir: %v", err)
	}
	if got, err := os.ReadFile(filepath.Join(rootB, "carpeta-copy", "sub", "dato.txt")); err != nil || string(got) != "dos" {
		t.Fatalf("carpeta-copy nested mismatch: %q err=%v", string(got), err)
	}

	// MoveTo archivo y carpeta cross-root.
	if _, err := stA.MoveTo(stB, "hola.txt", "movido.txt", false); err != nil {
		t.Fatalf("MoveTo file: %v", err)
	}
	if _, err := os.Stat(filepath.Join(rootA, "hola.txt")); !os.IsNotExist(err) {
		t.Fatalf("expected source file removed after MoveTo")
	}
	if got, err := os.ReadFile(filepath.Join(rootB, "movido.txt")); err != nil || string(got) != "tres" {
		t.Fatalf("movido.txt mismatch: %q err=%v", string(got), err)
	}
	if _, err := stA.MoveTo(stB, "carpeta", "carpeta-movida", false); err != nil {
		t.Fatalf("MoveTo dir: %v", err)
	}
	if _, err := os.Stat(filepath.Join(rootA, "carpeta")); !os.IsNotExist(err) {
		t.Fatalf("expected source dir removed after MoveTo")
	}
	if got, err := os.ReadFile(filepath.Join(rootB, "carpeta-movida", "sub", "dato.txt")); err != nil || string(got) != "dos" {
		t.Fatalf("carpeta-movida nested mismatch: %q err=%v", string(got), err)
	}

	// Rechazar copia/movimiento de carpeta dentro de sí misma con roots solapados.
	parentDir := filepath.Join(base, "overlap")
	childDir := filepath.Join(parentDir, "inner")
	metaParent := filepath.Join(base, "metaParent")
	metaChild := filepath.Join(base, "metaChild")
	for _, d := range []string{childDir, metaParent, metaChild} {
		if err := os.MkdirAll(d, 0o755); err != nil {
			t.Fatal(err)
		}
	}
	stParent, err := Open(Options{Root: parentDir, MetaDir: metaParent})
	if err != nil {
		t.Fatal(err)
	}
	stChild, err := Open(Options{Root: childDir, MetaDir: metaChild})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := stParent.CopyTo(stChild, "inner", "nested", false); err == nil {
		t.Fatalf("expected error copying folder into itself across overlapping stores")
	}
	if _, err := stParent.MoveTo(stChild, "inner", "nested", false); err == nil {
		t.Fatalf("expected error moving folder into itself across overlapping stores")
	}
}

func TestPurgeAllTrash(t *testing.T) {
	base := t.TempDir()
	root := filepath.Join(base, "root")
	meta := filepath.Join(base, "meta")
	if err := os.MkdirAll(root, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.MkdirAll(meta, 0o755); err != nil {
		t.Fatal(err)
	}
	st, err := Open(Options{Root: root, MetaDir: meta})
	if err != nil {
		t.Fatal(err)
	}
	// Papelera vacía no falla.
	if n, err := st.PurgeAllTrash(); err != nil || n != 0 {
		t.Fatalf("empty PurgeAllTrash got n=%d err=%v", n, err)
	}
	for _, name := range []string{"uno.txt", "dos.txt"} {
		if err := os.WriteFile(filepath.Join(root, name), []byte(name), 0o644); err != nil {
			t.Fatal(err)
		}
		if _, err := st.Trash(name); err != nil {
			t.Fatal(err)
		}
	}
	n, err := st.PurgeAllTrash()
	if err != nil || n != 2 {
		t.Fatalf("PurgeAllTrash got n=%d err=%v", n, err)
	}
	items, err := st.ListTrash()
	if err != nil || len(items) != 0 {
		t.Fatalf("expected empty trash after PurgeAllTrash, got len=%d err=%v", len(items), err)
	}
}
