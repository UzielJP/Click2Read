package daemon

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"sync"
	"testing"
	"time"

	"click2read/internal/roomtunnel"
)

type fakeTunnel struct {
	mode string
	url  string
}

func (f *fakeTunnel) Mode() string { return f.mode }
func (f *fakeTunnel) Run(ctx context.Context, port int, events chan<- roomtunnel.Event) error {
	if f.url != "" {
		events <- roomtunnel.Event{Type: roomtunnel.EventURLReady, URL: f.url}
		events <- roomtunnel.Event{Type: roomtunnel.EventReady, URL: f.url}
	}
	<-ctx.Done()
	return nil
}

func TestDefaultDaemonDoesNotExposeSharing(t *testing.T) {
	t.Setenv("CLICK2READ_DIR", t.TempDir())
	d, err := New(Options{})
	if err != nil {
		t.Fatal(err)
	}
	for _, route := range []string{"/share/list", "/share/create", "/share/tunnel/start", "/yjs/docs"} {
		req := httptest.NewRequest(http.MethodGet, "http://127.0.0.1"+route, nil)
		req.Header.Set("X-Click2Read-Token", d.token)
		res := httptest.NewRecorder()
		d.api().ServeHTTP(res, req)
		if res.Code != http.StatusNotFound {
			t.Errorf("%s: HTTP %d, se esperaba 404", route, res.Code)
		}
	}
}

func startTestDaemon(t *testing.T, stateDir string) *Daemon {
	t.Helper()
	t.Setenv("CLICK2READ_DIR", stateDir)
	d, err := New(Options{
		EnableSharing: true,
		TunnelFactory: func(mode string) (roomtunnel.Tunnel, error) {
			return &fakeTunnel{mode: mode, url: "https://room-demo.trycloudflare.com"}, nil
		},
	})
	if err != nil {
		t.Fatal(err)
	}
	ctx, cancel := context.WithCancel(context.Background())
	done := make(chan error, 1)
	go func() { done <- d.Run(ctx) }()
	t.Cleanup(func() {
		cancel()
		select {
		case <-done:
		case <-time.After(10 * time.Second):
			t.Error("el demonio Click2Read no cerró en 10s")
		}
	})
	deadline := time.Now().Add(5 * time.Second)
	for time.Now().Before(deadline) {
		if _, err := os.Stat(filepath.Join(stateDir, "daemon.json")); err == nil {
			if info, err := loadDaemonInfo(stateDir); err == nil && info.alive() {
				return d
			}
		}
		time.Sleep(25 * time.Millisecond)
	}
	t.Fatal("el demonio Click2Read no arrancó a tiempo")
	return nil
}

func doAPI(t *testing.T, d *Daemon, method, path string, body, out any) (int, []byte) {
	t.Helper()
	info, err := loadDaemonInfo(d.stateDir)
	if err != nil {
		t.Fatal(err)
	}
	var r io.Reader
	if body != nil {
		data, err := json.Marshal(body)
		if err != nil {
			t.Fatal(err)
		}
		r = bytes.NewReader(data)
	}
	req, err := http.NewRequest(method, fmt.Sprintf("http://127.0.0.1:%d%s", info.Port, path), r)
	if err != nil {
		t.Fatal(err)
	}
	req.Header.Set("X-Click2Read-Token", info.Token)
	if body != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	resp, err := (&http.Client{Timeout: 10 * time.Second}).Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer resp.Body.Close()
	raw, _ := io.ReadAll(resp.Body)
	if out != nil && len(raw) > 0 {
		_ = json.Unmarshal(raw, out)
	}
	return resp.StatusCode, raw
}

func TestSecondDaemonRefused(t *testing.T) {
	stateDir := t.TempDir()
	startTestDaemon(t, stateDir)
	if _, err := New(Options{}); err == nil {
		t.Fatal("se esperaba rechazo del segundo demonio")
	}
}

func TestUnauthorizedAndVersion(t *testing.T) {
	stateDir := t.TempDir()
	d := startTestDaemon(t, stateDir)
	info, err := loadDaemonInfo(stateDir)
	if err != nil {
		t.Fatal(err)
	}
	resp, err := http.Get(fmt.Sprintf("http://127.0.0.1:%d/health", info.Port))
	if err != nil {
		t.Fatal(err)
	}
	resp.Body.Close()
	if resp.StatusCode != http.StatusUnauthorized {
		t.Fatalf("sin token devolvió %d, esperaba 401", resp.StatusCode)
	}
	var ver map[string]any
	st, raw := doAPI(t, d, http.MethodGet, "/version", nil, &ver)
	if st != http.StatusOK || ver["product"] != "click2read" {
		t.Fatalf("GET /version = %d: %s", st, string(raw))
	}
}

func TestShareManagerConcurrency(t *testing.T) {
	shm := newShareManager()
	var wg sync.WaitGroup
	for i := 0; i < 32; i++ {
		wg.Add(1)
		go func(n int) {
			defer wg.Done()
			key := "room-" + string(rune('a'+(n%8)))
			shm.set(key, &shareTunnel{})
			_, _ = shm.get(key)
		}(i)
	}
	wg.Wait()
	shm.stopAll()
	if len(shm.drain()) != 0 {
		t.Fatalf("shareManager debía quedar vacío tras stopAll")
	}
}
