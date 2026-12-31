package app

import (
	"bytes"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"click2read-ui/bridge"
)

func TestClick2ReadLoopbackSecurityAndManualUpdates(t *testing.T) {
	srv, err := NewServer(&bridge.Client{StateDir: t.TempDir()})
	if err != nil {
		t.Fatal(err)
	}
	handler := srv.Handler()

	// DNS rebinding bloqueado con 403
	recBad := httptest.NewRecorder()
	handler.ServeHTTP(recBad, httptest.NewRequest(http.MethodGet, "http://evil.example/", nil))
	if recBad.Code != http.StatusForbidden {
		t.Fatalf("Host evil.example esperaba 403, obtuve %d", recBad.Code)
	}

	// /healthz responde 200 en loopback e identifica click2read
	recH := httptest.NewRecorder()
	handler.ServeHTTP(recH, httptest.NewRequest(http.MethodGet, "http://127.0.0.1/healthz", nil))
	if recH.Code != http.StatusOK || !strings.Contains(recH.Body.String(), "click2read") {
		t.Fatalf("GET /healthz = %d %s", recH.Code, recH.Body.String())
	}

	// GET / inyecta token y muestra marca Fider sin publicar sitios
	rec := httptest.NewRecorder()
	handler.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "http://127.0.0.1/", nil))
	body := rec.Body.String()
	if rec.Code != http.StatusOK || !strings.Contains(body, srv.Token()) || !strings.Contains(body, "Fider — Files and Reader") {
		t.Fatalf("GET / inesperado: code=%d", rec.Code)
	}
	if strings.Contains(body, `id="view-wizard"`) || strings.Contains(body, `id="view-sites"`) {
		t.Fatal("Click2Read UI no debe incluir vistas de publicación de sitios")
	}

	// /api/* exige X-UI-Token
	recAuth := httptest.NewRecorder()
	handler.ServeHTTP(recAuth, httptest.NewRequest(http.MethodGet, "http://127.0.0.1/api/locations", nil))
	if recAuth.Code != http.StatusUnauthorized {
		t.Fatalf("esperaba 401 sin X-UI-Token, obtuve %d", recAuth.Code)
	}

	// Actualizaciones manuales requieren confirmación explícita
	reqUpd := httptest.NewRequest(http.MethodPost, "http://127.0.0.1/api/updates/check", bytes.NewBufferString(`{}`))
	reqUpd.Header.Set("X-UI-Token", srv.Token())
	recUpd := httptest.NewRecorder()
	handler.ServeHTTP(recUpd, reqUpd)
	if recUpd.Code != http.StatusConflict {
		t.Fatalf("esperaba 409 sin confirmExternal, obtuve %d", recUpd.Code)
	}
	var upd map[string]any
	if err := json.Unmarshal(recUpd.Body.Bytes(), &upd); err != nil || upd["requiresConfirmation"] != true {
		t.Fatalf("respuesta updates inesperada: %s", recUpd.Body.String())
	}
}
