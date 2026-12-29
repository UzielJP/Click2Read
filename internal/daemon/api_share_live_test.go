package daemon

import (
	"bytes"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/cookiejar"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func TestShareLiveEndpointsRequireAuthAndLoopbackOriginHost(t *testing.T) {
	stateDir := t.TempDir()
	_ = startTestDaemon(t, stateDir)
	info, err := loadDaemonInfo(stateDir)
	if err != nil {
		t.Fatal(err)
	}
	base := fmt.Sprintf("http://127.0.0.1:%d", info.Port)

	cases := []struct {
		method string
		path   string
	}{
		{http.MethodGet, "/share/live/state?roomId=x"},
		{http.MethodPost, "/share/laser"},
		{http.MethodPost, "/share/remote/token"},
		{http.MethodGet, "/share/remote/qr?roomId=x"},
		{http.MethodPost, "/share/watchparty"},
		{http.MethodGet, "/share/inbox/list?roomId=x"},
		{http.MethodPost, "/share/inbox/approve"},
		{http.MethodPost, "/share/polls/create"},
		{http.MethodPost, "/yjs/update?doc=test"},
		{http.MethodGet, "/yjs/updates?doc=test&since=0&timeoutMs=50"},
	}

	for _, tc := range cases {
		// 1. Sin token -> 401
		req, _ := http.NewRequest(tc.method, base+tc.path, strings.NewReader("{}"))
		resp, err := http.DefaultClient.Do(req)
		if err != nil {
			t.Fatal(err)
		}
		resp.Body.Close()
		if resp.StatusCode != http.StatusUnauthorized {
			t.Fatalf("%s %s sin token debía dar 401, obtuve %d", tc.method, tc.path, resp.StatusCode)
		}

		// 2. Origin ajeno con token válido -> 403
		req2, _ := http.NewRequest(tc.method, base+tc.path, strings.NewReader("{}"))
		req2.Header.Set("X-Click2Read-Token", info.Token)
		req2.Header.Set("Origin", "https://attacker.example")
		resp2, err := http.DefaultClient.Do(req2)
		if err != nil {
			t.Fatal(err)
		}
		resp2.Body.Close()
		if resp2.StatusCode != http.StatusForbidden {
			t.Fatalf("%s %s con Origin ajeno debía dar 403, obtuve %d", tc.method, tc.path, resp2.StatusCode)
		}

		// 3. Host no-loopback con token válido -> 403
		req3, _ := http.NewRequest(tc.method, base+tc.path, strings.NewReader("{}"))
		req3.Host = "evil.example:80"
		req3.Header.Set("X-Click2Read-Token", info.Token)
		resp3, err := http.DefaultClient.Do(req3)
		if err != nil {
			t.Fatal(err)
		}
		resp3.Body.Close()
		if resp3.StatusCode != http.StatusForbidden {
			t.Fatalf("%s %s con Host no-loopback debía dar 403, obtuve %d", tc.method, tc.path, resp3.StatusCode)
		}
	}
}

func TestDaemonShareLiveFeaturesAndYjsRelayEndToEnd(t *testing.T) {
	stateDir := t.TempDir()
	d := startTestDaemon(t, stateDir)

	folder := t.TempDir()
	_ = os.WriteFile(filepath.Join(folder, "video.mp4"), []byte("fake-mp4-video"), 0o644)
	_ = os.WriteFile(filepath.Join(folder, "existe.txt"), []byte("dueno"), 0o644)

	var created struct {
		Summary struct {
			ID           string `json:"id"`
			GuestBaseURL string `json:"guestBaseUrl"`
		} `json:"summary"`
		ViewURL string `json:"viewUrl"`
	}
	status, raw := doAPI(t, d, http.MethodPost, "/share/create", map[string]any{
		"root":          folder,
		"allowDownload": true,
		"allowEditLink": true,
		"ttlMinutes":    30,
	}, &created)
	if status != http.StatusOK || created.Summary.ID == "" {
		t.Fatalf("/share/create falló: status=%d raw=%s", status, string(raw))
	}
	roomID := created.Summary.ID
	guestBase := created.Summary.GuestBaseURL

	// 1. PEC-803: Láser y resaltados vía demonio.
	status, raw = doAPI(t, d, http.MethodPost, "/share/laser", map[string]any{
		"roomId": roomID,
		"x":      42.5,
		"y":      63.0,
		"active": true,
		"color":  "#ef4444",
		"label":  "Punto clave",
		"strokes": []map[string]any{
			{"color": "#22c55e", "width": 4, "points": []map[string]float64{{"x": 10, "y": 10}, {"x": 80, "y": 80}}},
		},
	}, nil)
	if status != http.StatusOK {
		t.Fatalf("/share/laser falló: status=%d raw=%s", status, string(raw))
	}

	// 2. PEC-804: Emitir token remoto QR, controlar desde teléfono y revocar.
	var remLink struct {
		URL   string `json:"url"`
		QRSvg string `json:"qrSvg"`
	}
	status, raw = doAPI(t, d, http.MethodPost, "/share/remote/token", map[string]any{"roomId": roomID}, &remLink)
	if status != http.StatusOK || !strings.Contains(remLink.URL, "/remote#") || !strings.HasPrefix(remLink.QRSvg, "<svg ") {
		t.Fatalf("/share/remote/token falló: status=%d raw=%s", status, string(raw))
	}
	status, qrRaw := doAPI(t, d, http.MethodGet, "/share/remote/qr?roomId="+url.QueryEscape(roomID)+"&format=svg", nil, nil)
	if status != http.StatusOK || !strings.HasPrefix(string(qrRaw), "<svg ") {
		t.Fatalf("/share/remote/qr falló: status=%d", status)
	}

	parsedRem, _ := url.Parse(remLink.URL)
	cmdReq, _ := http.NewRequest(http.MethodPost, guestBase+"/__share/remote/command", strings.NewReader(`{"action":"page","page":4}`))
	cmdReq.Header.Set("Content-Type", "application/json")
	cmdReq.Header.Set("Origin", guestBase)
	cmdReq.Header.Set("X-Share-Remote-Token", parsedRem.Fragment)
	cmdResp, err := http.DefaultClient.Do(cmdReq)
	if err != nil {
		t.Fatal(err)
	}
	cmdResp.Body.Close()
	if cmdResp.StatusCode != http.StatusOK {
		t.Fatalf("comando remoto desde teléfono falló: %d", cmdResp.StatusCode)
	}

	status, _ = doAPI(t, d, http.MethodPost, "/share/remote/revoke", map[string]any{"roomId": roomID}, nil)
	if status != http.StatusOK {
		t.Fatalf("/share/remote/revoke falló: %d", status)
	}

	// 3. PEC-806: Sala de cine sincronizada.
	var wpOut struct {
		WatchParty struct {
			Active  bool    `json:"active"`
			RelPath string  `json:"relPath"`
			Playing bool    `json:"playing"`
			Rate    float64 `json:"rate"`
		} `json:"watchParty"`
	}
	status, raw = doAPI(t, d, http.MethodPost, "/share/watchparty", map[string]any{
		"roomId":      roomID,
		"active":      true,
		"relPath":     "video.mp4",
		"playing":     true,
		"currentTime": 12.5,
		"rate":        1.25,
	}, &wpOut)
	if status != http.StatusOK || !wpOut.WatchParty.Active || !wpOut.WatchParty.Playing {
		t.Fatalf("/share/watchparty falló: status=%d raw=%s", status, string(raw))
	}

	// 4. PEC-805: Buzón aislado en <stateDir>/share-inbox/<roomId> + aprobar/conflicto/rechazar.
	jar, _ := cookiejar.New(nil)
	guestClient := &http.Client{Jar: jar, Timeout: 5 * time.Second}
	vu, _ := url.Parse(created.ViewURL)
	vq, _ := url.ParseQuery(vu.Fragment)
	joinBody, _ := json.Marshal(map[string]string{"token": vq.Get("token"), "nickname": "Invitado"})
	jreq, _ := http.NewRequest(http.MethodPost, guestBase+"/__share/join", bytes.NewReader(joinBody))
	jreq.Header.Set("Content-Type", "application/json")
	jreq.Header.Set("Origin", guestBase)
	jresp, err := guestClient.Do(jreq)
	if err != nil {
		t.Fatal(err)
	}
	jresp.Body.Close()
	if jresp.StatusCode != http.StatusOK {
		t.Fatalf("guest join falló: %d", jresp.StatusCode)
	}

	uploadToInbox := func(name, content string) string {
		ib, _ := json.Marshal(map[string]any{"fileName": name, "size": len(content)})
		ir, _ := http.NewRequest(http.MethodPost, guestBase+"/__share/api/inbox/init", bytes.NewReader(ib))
		ir.Header.Set("Origin", guestBase)
		iresp, _ := guestClient.Do(ir)
		var ioOut struct {
			UploadID string `json:"uploadId"`
		}
		_ = json.NewDecoder(iresp.Body).Decode(&ioOut)
		iresp.Body.Close()

		cr, _ := http.NewRequest(http.MethodPut, guestBase+"/__share/api/inbox/chunk?id="+ioOut.UploadID, strings.NewReader(content))
		cr.Header.Set("Origin", guestBase)
		cresp, _ := guestClient.Do(cr)
		cresp.Body.Close()

		fr, _ := http.NewRequest(http.MethodPost, guestBase+"/__share/api/inbox/finish?id="+ioOut.UploadID, nil)
		fr.Header.Set("Origin", guestBase)
		fresp, _ := guestClient.Do(fr)
		var fin struct {
			Item struct {
				ID string `json:"id"`
			} `json:"item"`
		}
		_ = json.NewDecoder(fresp.Body).Decode(&fin)
		fresp.Body.Close()
		return fin.Item.ID
	}

	okID := uploadToInbox("entrega.txt", "tp-final")
	confID := uploadToInbox("existe.txt", "choque")
	rejID := uploadToInbox("basura.txt", "x")

	var inboxList struct {
		InboxDir string            `json:"inboxDir"`
		Items    []json.RawMessage `json:"items"`
	}
	status, raw = doAPI(t, d, http.MethodGet, "/share/inbox/list?roomId="+url.QueryEscape(roomID), nil, &inboxList)
	wantDir := filepath.Join(stateDir, "share-inbox", roomID)
	if status != http.StatusOK || len(inboxList.Items) != 3 || inboxList.InboxDir != wantDir {
		t.Fatalf("/share/inbox/list inesperado: status=%d dir=%q want=%q raw=%s", status, inboxList.InboxDir, wantDir, string(raw))
	}

	// Aprobar entrega nueva.
	status, raw = doAPI(t, d, http.MethodPost, "/share/inbox/approve", map[string]any{"roomId": roomID, "itemId": okID}, nil)
	if status != http.StatusOK {
		t.Fatalf("/share/inbox/approve falló: status=%d raw=%s", status, string(raw))
	}
	gotApproved, _ := os.ReadFile(filepath.Join(folder, "entrega.txt"))
	if string(gotApproved) != "tp-final" {
		t.Fatalf("archivo aprobado inválido: %q", string(gotApproved))
	}

	// Conflicto devuelve 409 sin pisar archivo original.
	status, _ = doAPI(t, d, http.MethodPost, "/share/inbox/approve", map[string]any{"roomId": roomID, "itemId": confID, "overwrite": false}, nil)
	if status != http.StatusConflict {
		t.Fatalf("/share/inbox/approve sobre archivo existente debía dar 409, obtuve %d", status)
	}

	// Rechazar elimina del buzón.
	status, _ = doAPI(t, d, http.MethodPost, "/share/inbox/reject", map[string]any{"roomId": roomID, "itemId": rejID}, nil)
	if status != http.StatusOK {
		t.Fatalf("/share/inbox/reject falló: %d", status)
	}

	// 5. Encuestas en vivo vía demonio.
	var pollOut struct {
		Poll struct {
			ID string `json:"id"`
		} `json:"poll"`
	}
	status, raw = doAPI(t, d, http.MethodPost, "/share/polls/create", map[string]any{
		"roomId":   roomID,
		"question": "¿Seguimos?",
		"options":  []string{"Sí", "Pausa"},
	}, &pollOut)
	if status != http.StatusOK || pollOut.Poll.ID == "" {
		t.Fatalf("/share/polls/create falló: status=%d raw=%s", status, string(raw))
	}
	status, _ = doAPI(t, d, http.MethodPost, "/share/polls/close", map[string]any{"roomId": roomID, "pollId": pollOut.Poll.ID}, nil)
	if status != http.StatusOK {
		t.Fatalf("/share/polls/close falló: %d", status)
	}

	// 6. Yjs CRDT Opaque Binary Relay (en sala y local en demonio).
	opaque := []byte{0x01, 0x00, 0xfe, 0xff, 0x33}
	var yPub struct {
		Seq uint64 `json:"seq"`
	}
	status, raw = doAPI(t, d, http.MethodPost, "/yjs/update?doc=kanban-1&roomId="+url.QueryEscape(roomID), map[string]any{
		"data": base64.StdEncoding.EncodeToString(opaque),
	}, &yPub)
	if status != http.StatusOK || yPub.Seq != 1 {
		t.Fatalf("/yjs/update falló: status=%d raw=%s", status, string(raw))
	}
	var yGet struct {
		LastSeq uint64 `json:"lastSeq"`
		Updates []struct {
			Seq  uint64 `json:"seq"`
			Data string `json:"data"`
		} `json:"updates"`
	}
	status, raw = doAPI(t, d, http.MethodGet, "/yjs/updates?doc=kanban-1&since=0&timeoutMs=100&roomId="+url.QueryEscape(roomID), nil, &yGet)
	if status != http.StatusOK || yGet.LastSeq != 1 || len(yGet.Updates) != 1 {
		t.Fatalf("/yjs/updates falló: status=%d raw=%s", status, string(raw))
	}
	dec, _ := base64.StdEncoding.DecodeString(yGet.Updates[0].Data)
	if !bytes.Equal(dec, opaque) {
		t.Fatalf("bytes opacos Yjs alterados: got=%x want=%x", dec, opaque)
	}

	// Yjs local sin roomId (usado por suites locales).
	status, raw = doAPI(t, d, http.MethodPost, "/yjs/update?doc=local-doc", map[string]any{
		"data": base64.StdEncoding.EncodeToString([]byte{0xaa, 0xbb}),
	}, &yPub)
	if status != http.StatusOK || yPub.Seq != 1 {
		t.Fatalf("/yjs/update local falló: status=%d raw=%s", status, string(raw))
	}
}
