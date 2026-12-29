package app

import (
	"bytes"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestOpenExternalSecurityGuards(t *testing.T) {
	root := t.TempDir()
	docPath := filepath.Join(root, "nota.txt")
	if err := os.WriteFile(docPath, []byte("hola"), 0o600); err != nil {
		t.Fatal(err)
	}
	exePath := filepath.Join(root, "peligroso.exe")
	if err := os.WriteFile(exePath, []byte("MZ"), 0o600); err != nil {
		t.Fatal(err)
	}
	ps1Path := filepath.Join(root, "script.ps1")
	if err := os.WriteFile(ps1Path, []byte("echo hi"), 0o600); err != nil {
		t.Fatal(err)
	}

	// Ruta válida: resuelve dentro de root y permite abrir
	got, err := validateOpenExternalTarget(root, "nota.txt")
	if err != nil {
		t.Fatalf("esperaba ruta válida, got err=%v", err)
	}
	if !strings.HasSuffix(got, "nota.txt") {
		t.Fatalf("ruta inesperada: %s", got)
	}

	// Bloqueo traversal
	for _, bad := range []string{"../nota.txt", "..\\nota.txt", "", "/etc/passwd", "C:\\Windows\\System32\\cmd.exe", "nota.txt\x00.png"} {
		if _, err := validateOpenExternalTarget(root, bad); err == nil {
			t.Fatalf("debía rechazar traversal/ruta insegura: %q", bad)
		}
	}

	// Bloqueo ejecutables/scripts
	for _, bad := range []string{"peligroso.exe", "script.ps1"} {
		if _, err := validateOpenExternalTarget(root, bad); err == nil || !strings.Contains(err.Error(), "ejecutable") {
			t.Fatalf("debía bloquear ejecutable %q, got err=%v", bad, err)
		}
	}

	// Test HTTP: exige token y devuelve 403 ante ejecutable
	srv := &Server{token: "tok-test-123"}
	mux := http.NewServeMux()
	apiMux := http.NewServeMux()
	srv.registerExplorerAndShareProxy(mux, apiMux)

	body, _ := json.Marshal(map[string]string{"root": root, "relPath": "peligroso.exe"})
	req := httptest.NewRequest(http.MethodPost, "http://127.0.0.1:43000/api/explorer/open-external", bytes.NewReader(body))
	req.Header.Set("Content-Type", "application/json")
	rec := httptest.NewRecorder()
	apiMux.ServeHTTP(rec, req)
	if rec.Code != http.StatusForbidden {
		t.Fatalf("esperaba 403 para .exe, got %d: %s", rec.Code, rec.Body.String())
	}

	// Método GET rechazado
	reqGet := httptest.NewRequest(http.MethodGet, "http://127.0.0.1:43000/api/explorer/open-external", nil)
	recGet := httptest.NewRecorder()
	apiMux.ServeHTTP(recGet, reqGet)
	if recGet.Code != http.StatusMethodNotAllowed {
		t.Fatalf("esperaba 405 para GET, got %d", recGet.Code)
	}
}
