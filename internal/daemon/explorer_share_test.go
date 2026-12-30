package daemon

import (
	"encoding/json"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"testing"
)

func TestDaemonExplorerAndShareEndToEnd(t *testing.T) {
	stateDir := t.TempDir()
	d := startTestDaemon(t, stateDir)

	folder := t.TempDir()
	_ = os.WriteFile(filepath.Join(folder, "hola.txt"), []byte("hola desde explorador"), 0o644)
	_ = os.MkdirAll(filepath.Join(folder, "sub"), 0o755)
	_ = os.WriteFile(filepath.Join(folder, "sub", "guia.pdf"), []byte("%PDF-1.4"), 0o644)

	// 1. Listar carpeta vía API del demonio sin modificarla.
	var listRes struct {
		Total   int `json:"total"`
		Entries []struct {
			Name    string `json:"name"`
			RelPath string `json:"relPath"`
		} `json:"entries"`
	}
	status, raw := doAPI(t, d, http.MethodGet, "/explorer/list?root="+url.QueryEscape(folder), nil, &listRes)
	if status != http.StatusOK || listRes.Total != 2 {
		t.Fatalf("/explorer/list status=%d raw=%s", status, string(raw))
	}

	// 2. Buscar PDF en subcarpeta (FG-103).
	var searchRes struct {
		Total int `json:"total"`
	}
	status, raw = doAPI(t, d, http.MethodGet, "/explorer/search?root="+url.QueryEscape(folder)+"&ext=pdf", nil, &searchRes)
	if status != http.StatusOK || searchRes.Total != 1 {
		t.Fatalf("/explorer/search status=%d raw=%s", status, string(raw))
	}

	// 3. Guardar archivo con respaldo automático en historial (H2-04).
	var saveRes struct {
		BackupVersionID string `json:"backupVersionId"`
	}
	status, raw = doAPI(t, d, http.MethodPost, "/explorer/save", map[string]any{
		"root":    folder,
		"relPath": "hola.txt",
		"content": "actualizado",
		"note":    "prueba",
	}, &saveRes)
	if status != http.StatusOK || saveRes.BackupVersionID == "" {
		t.Fatalf("/explorer/save status=%d raw=%s", status, string(raw))
	}

	// 4. Crear sala compartida en puerto separado y verificar /share/list + /qr (H3).
	var shareRes struct {
		Summary struct {
			ID        string `json:"id"`
			GuestPort int    `json:"guestPort"`
		} `json:"summary"`
		ViewURL   string `json:"viewUrl"`
		ViewQRSvg string `json:"viewQrSvg"`
	}
	status, raw = doAPI(t, d, http.MethodPost, "/share/create", map[string]any{
		"root":          folder,
		"allowDownload": true,
		"allowEditLink": true,
		"ttlMinutes":    30,
	}, &shareRes)
	if status != http.StatusOK || shareRes.Summary.ID == "" || shareRes.Summary.GuestPort == 0 || !strings.HasPrefix(shareRes.ViewQRSvg, "<svg ") {
		t.Fatalf("/share/create status=%d raw=%s", status, string(raw))
	}
	if shareRes.Summary.GuestPort == d.Port() {
		t.Fatal("el puerto de invitados debe ser distinto al puerto del demonio (Guía F)")
	}

	// 5. Generar QR vía /qr.
	status, qrRaw := doAPI(t, d, http.MethodGet, "/qr?text="+url.QueryEscape("https://example.test/sitio")+"&format=svg", nil, nil)
	if status != http.StatusOK || !strings.Contains(string(qrRaw), "<svg ") {
		t.Fatalf("/qr status=%d raw=%s", status, string(qrRaw))
	}

	// 5b. Túnel opcional de sala: bloquea sin confirm:true y funciona con confirm:true (mock tunnel).
	status, _ = doAPI(t, d, http.MethodPost, "/share/tunnel/start", map[string]any{
		"roomId": shareRes.Summary.ID,
		"mode":   "quick",
	}, nil)
	if status != http.StatusBadRequest {
		t.Fatalf("/share/tunnel/start sin confirm:true debía dar 400, obtuve %d", status)
	}
	var tunRes struct {
		PublicURL string `json:"publicUrl"`
	}
	status, raw = doAPI(t, d, http.MethodPost, "/share/tunnel/start", map[string]any{
		"roomId":  shareRes.Summary.ID,
		"mode":    "quick",
		"confirm": true,
	}, &tunRes)
	if status != http.StatusOK || tunRes.PublicURL != "https://room-demo.trycloudflare.com" {
		t.Fatalf("/share/tunnel/start con confirm falló: status=%d raw=%s", status, string(raw))
	}

	// 6. Cerrar todas las salas (PEC-810) también cierra sus túneles.
	var closeAll map[string]any
	status, _ = doAPI(t, d, http.MethodPost, "/share/close-all", map[string]any{}, &closeAll)
	if status != http.StatusOK {
		t.Fatalf("/share/close-all status=%d", status)
	}
	var tunStatus struct {
		Active bool `json:"active"`
	}
	status, _ = doAPI(t, d, http.MethodGet, "/share/tunnel/status?roomId="+url.QueryEscape(shareRes.Summary.ID), nil, &tunStatus)
	if status != http.StatusOK || tunStatus.Active {
		t.Fatalf("túnel de sala debía cerrarse con close-all: status=%d active=%v", status, tunStatus.Active)
	}
	var listRooms struct {
		Rooms []json.RawMessage `json:"rooms"`
	}
	status, _ = doAPI(t, d, http.MethodGet, "/share/list", nil, &listRooms)
	if status != http.StatusOK || len(listRooms.Rooms) != 0 {
		t.Fatalf("esperaba 0 salas tras close-all, obtuve %d", len(listRooms.Rooms))
	}
}

func TestDaemonImageRealMIMESniffAndWebPThumb(t *testing.T) {
	stateDir := t.TempDir()
	d := startTestDaemon(t, stateDir)
	folder := t.TempDir()

	// Screenshot .jpg que en realidad contiene firma PNG.
	pngBytes := []byte{
		0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A,
		0x00, 0x00, 0x00, 0x0D, 'I', 'H', 'D', 'R',
		0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01, 0x08, 0x02, 0x00, 0x00, 0x00, 0x90, 0x77, 0x53, 0xDE,
	}
	_ = os.WriteFile(filepath.Join(folder, "screenshot.jpg"), pngBytes, 0o644)

	// WebP liviano para verificar fallback directo en ?thumb=1.
	webpBytes := []byte("RIFF\x18\x00\x00\x00WEBPVP8 \x0c\x00\x00\x000123456789ab")
	_ = os.WriteFile(filepath.Join(folder, "foto.webp"), webpBytes, 0o644)

	baseURL := "http://127.0.0.1:" + strconv.Itoa(d.Port())
	req1, _ := http.NewRequest(http.MethodGet, baseURL+"/explorer/file?root="+url.QueryEscape(folder)+"&path=screenshot.jpg", nil)
	req1.Header.Set("X-Click2Read-Token", d.token)
	resp1, err := http.DefaultClient.Do(req1)
	if err != nil {
		t.Fatal(err)
	}
	defer resp1.Body.Close()
	if resp1.StatusCode != http.StatusOK || resp1.Header.Get("Content-Type") != "image/png" {
		t.Fatalf("screenshot.jpg con bytes PNG esperaba 200 image/png, obtuve %d %q", resp1.StatusCode, resp1.Header.Get("Content-Type"))
	}

	req2, _ := http.NewRequest(http.MethodGet, baseURL+"/explorer/file?root="+url.QueryEscape(folder)+"&path=foto.webp&thumb=1", nil)
	req2.Header.Set("X-Click2Read-Token", d.token)
	resp2, err := http.DefaultClient.Do(req2)
	if err != nil {
		t.Fatal(err)
	}
	defer resp2.Body.Close()
	if resp2.StatusCode != http.StatusOK || resp2.Header.Get("Content-Type") != "image/webp" {
		t.Fatalf("foto.webp?thumb=1 esperaba 200 image/webp, obtuve %d %q", resp2.StatusCode, resp2.Header.Get("Content-Type"))
	}
}
