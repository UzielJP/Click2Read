package app

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"

	"click2read-ui/bridge"
)

func TestHealthzIncludesActiveWindows(t *testing.T) {
	srv, err := NewServer(&bridge.Client{})
	if err != nil {
		t.Fatalf("NewServer: %v", err)
	}
	req := httptest.NewRequest(http.MethodGet, "http://127.0.0.1/healthz", nil)
	req.Host = "127.0.0.1"
	req.RemoteAddr = "127.0.0.1:50000"
	rec := httptest.NewRecorder()
	srv.Handler().ServeHTTP(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("status = %d, quiero 200", rec.Code)
	}
	var payload map[string]any
	if err := json.Unmarshal(rec.Body.Bytes(), &payload); err != nil {
		t.Fatalf("json inválido: %v", err)
	}
	if ok, _ := payload["ok"].(bool); !ok {
		t.Fatalf("ok != true: %#v", payload)
	}
	if _, exists := payload["activeWindows"]; !exists {
		t.Fatalf("falta campo activeWindows en /healthz: %#v", payload)
	}
}

func TestFocusDesktopWindowEmptyTitleReturnsFalse(t *testing.T) {
	if FocusDesktopWindow("") {
		t.Fatalf("FocusDesktopWindow(\"\") debe devolver false")
	}
	if FocusDesktopWindow("   ") {
		t.Fatalf("FocusDesktopWindow(\"   \") debe devolver false")
	}
}
