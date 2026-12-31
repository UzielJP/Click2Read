package doctor

import (
	"os"
	"path/filepath"
	"testing"
)

func TestRunChecks(t *testing.T) {
	t.Setenv("CLICK2READ_DIR", t.TempDir())
	checks := Run()
	if len(checks) != 2 {
		t.Fatalf("checks = %d, esperaba 2", len(checks))
	}
	for _, ch := range checks {
		switch ch.Status {
		case "ok", "warn", "error":
		default:
			t.Errorf("estado inválido %q en %s", ch.Status, ch.Name)
		}
	}
	for _, ch := range checks {
		if ch.Name == "directorio de estado" && ch.Status != "ok" {
			t.Errorf("directorio de estado = %s: %s", ch.Status, ch.Detail)
		}
	}
}

func TestDoctorErrorPaths(t *testing.T) {
	tmp := t.TempDir()
	blocker := filepath.Join(tmp, "not-a-dir")
	if err := os.WriteFile(blocker, []byte("x"), 0o600); err != nil {
		t.Fatal(err)
	}
	t.Setenv("CLICK2READ_DIR", blocker)
	t.Setenv("PATH", tmp)
	checks := Run()
	foundErr := false
	for _, c := range checks {
		if c.Name == "directorio de estado" && c.Status == "error" {
			foundErr = true
		}
	}
	if !foundErr {
		t.Fatalf("esperaba error en directorio de estado, obtuve: %+v", checks)
	}

}
