package scanner

import (
	"encoding/binary"
	"os"
	"path/filepath"
	"testing"
)

func TestSecurityRegressionsScannerUTF16DBURIAndKeyExts(t *testing.T) {
	dir := t.TempDir()

	// M-11: archivo .txt en UTF-16LE con secreto debe detectarse (no omitirse como binario).
	utf16Path := filepath.Join(dir, "win.txt")
	msg := "database_url = postgres://admin:supersecretpw@db.example.com/prod\n"
	buf := make([]byte, 2+len(msg)*2)
	buf[0], buf[1] = 0xFF, 0xFE
	for i, r := range []byte(msg) {
		binary.LittleEndian.PutUint16(buf[2+i*2:], uint16(r))
	}
	if err := os.WriteFile(utf16Path, buf, 0o644); err != nil {
		t.Fatal(err)
	}
	fnds, _, err := ScanFilePath(utf16Path, "win.txt")
	if err != nil || len(fnds) == 0 {
		t.Fatalf("UTF-16LE con URI DB debió detectarse: fnds=%+v err=%v", fnds, err)
	}

	// M-11: sk-ant- y extensiones sensibles .ppk/.pem/.kdbx/.pfx.
	antPath := filepath.Join(dir, "a.js")
	_ = os.WriteFile(antPath, []byte(`const k = "`+"sk"+`-ant-api03-abcdefghijklmnopqrstuv";`), 0o644)
	if f, _, _ := ScanFilePath(antPath, "a.js"); len(f) == 0 {
		t.Error("debió detectar clave sk-ant-")
	}
	for _, ext := range []string{".pfx", ".p12", ".kdbx", ".jks", ".ppk", ".pem", ".key"} {
		p := filepath.Join(dir, "cert"+ext)
		_ = os.WriteFile(p, []byte("binary"), 0o644)
		if f, _, _ := ScanFilePath(p, "cert"+ext); len(f) == 0 {
			t.Errorf("debió marcar extensión sensible %s", ext)
		}
	}
}
