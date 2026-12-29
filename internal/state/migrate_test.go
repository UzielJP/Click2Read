package state

import (
	"os"
	"path/filepath"
	"testing"
)

func TestMigrateLegacyReadDirSelectiveAndIdempotent(t *testing.T) {
	legacy := t.TempDir()
	target := t.TempDir()

	// Datos de lectura que SÍ deben migrarse
	metaDir := filepath.Join(legacy, "explorer-meta", "abcd1234")
	if err := os.MkdirAll(metaDir, 0o700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(metaDir, "tags.json"), []byte(`{"favorites":["a.pdf"]}`), 0o600); err != nil {
		t.Fatal(err)
	}
	readPack := filepath.Join(legacy, "packs", "ocr-studio@5.1.1")
	if err := os.MkdirAll(readPack, 0o700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(readPack, "manifest.json"), []byte(`{"id":"ocr-studio"}`), 0o644); err != nil {
		t.Fatal(err)
	}

	// Datos de publicación que NO deben copiarse a Click2Read
	webPack := filepath.Join(legacy, "packs", "web-studio@0.22.5")
	if err := os.MkdirAll(webPack, 0o700); err != nil {
		t.Fatal(err)
	}
	_ = os.WriteFile(filepath.Join(webPack, "manifest.json"), []byte(`{"id":"web-studio"}`), 0o644)
	_ = os.WriteFile(filepath.Join(legacy, "state.json"), []byte(`{"sites":[{"name":"demo"}]}`), 0o600)
	_ = os.WriteFile(filepath.Join(legacy, "secrets.json"), []byte(`{"cloudflare":"secret"}`), 0o600)
	_ = os.MkdirAll(filepath.Join(legacy, "releases", "demo"), 0o700)
	_ = os.WriteFile(filepath.Join(legacy, "releases", "demo", "index.html"), []byte("<h1>hi</h1>"), 0o644)

	migrated, err := MigrateLegacyReadDir(legacy, target)
	if err != nil {
		t.Fatalf("MigrateLegacyReadDir err: %v", err)
	}
	if !migrated {
		t.Fatal("esperaba migrated=true")
	}

	// Verificar que se copiaron explorer-meta y packs de lectura
	if _, err := os.Stat(filepath.Join(target, "explorer-meta", "abcd1234", "tags.json")); err != nil {
		t.Fatalf("faltan tags.json migrados: %v", err)
	}
	if _, err := os.Stat(filepath.Join(target, "packs", "ocr-studio@5.1.1", "manifest.json")); err != nil {
		t.Fatalf("falta pack de lectura migrado: %v", err)
	}

	// Verificar que NO se copiaron datos de publicación ni web-studio
	for _, forbidden := range []string{
		"state.json",
		"secrets.json",
		"releases",
		filepath.Join("packs", "web-studio@0.22.5"),
	} {
		if _, err := os.Stat(filepath.Join(target, forbidden)); err == nil {
			t.Fatalf("no debería haberse migrado %s a Click2Read", forbidden)
		}
	}

	// Origen intacto
	if _, err := os.Stat(filepath.Join(legacy, "state.json")); err != nil {
		t.Fatal("el origen no debe modificarse ni borrarse")
	}

	// Idempotencia: segunda llamada es no-op
	migrated2, err := MigrateLegacyReadDir(legacy, target)
	if err != nil || migrated2 {
		t.Fatalf("segunda migración debía ser no-op, got migrated=%v err=%v", migrated2, err)
	}
}
