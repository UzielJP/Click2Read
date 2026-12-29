package bridge

import (
	"context"
	"encoding/json"
	"go/parser"
	"go/token"
	"io/fs"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strconv"
	"strings"
	"sync"
	"testing"
)

// TestUINeverImportsEngineInternal verifica BA-3: ningún archivo Go dentro de
// ui/ importa paquetes de internal/ del motor.
func TestUINeverImportsEngineInternal(t *testing.T) {
	uiRoot := filepath.Join("..")
	fset := token.NewFileSet()
	err := filepath.WalkDir(uiRoot, func(p string, d fs.DirEntry, err error) error {
		if err != nil || d.IsDir() || !strings.HasSuffix(d.Name(), ".go") {
			return err
		}
		f, err := parser.ParseFile(fset, p, nil, parser.ImportsOnly)
		if err != nil {
			return err
		}
		for _, imp := range f.Imports {
			path := strings.Trim(imp.Path.Value, `"`)
			if strings.HasPrefix(path, "click2read/internal/") || path == "click2read/internal" ||
				strings.HasPrefix(path, "click2site/internal/") || path == "click2site/internal" {
				t.Errorf("%s importa %q del motor, violando BA-3", p, path)
			}
		}
		return nil
	})
	if err != nil {
		t.Fatal(err)
	}
}

func TestCallDaemonLoopbackWithToken(t *testing.T) {
	const tok = "test-daemon-token-123"
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("X-Click2Read-Token") != tok {
			w.WriteHeader(http.StatusUnauthorized)
			return
		}
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(map[string]any{"ok": true})
	}))
	defer srv.Close()

	u, err := url.Parse(srv.URL)
	if err != nil {
		t.Fatal(err)
	}
	port, err := strconv.Atoi(u.Port())
	if err != nil {
		t.Fatal(err)
	}

	stateDir := t.TempDir()
	raw, _ := json.Marshal(DaemonInfo{PID: os.Getpid(), Port: port, Token: tok})
	if err := os.WriteFile(filepath.Join(stateDir, "daemon.json"), raw, 0o600); err != nil {
		t.Fatal(err)
	}

	c := &Client{StateDir: stateDir, HTTPClient: srv.Client()}
	var out struct {
		OK bool `json:"ok"`
	}
	code, err := c.CallDaemon(context.Background(), http.MethodGet, "/health", nil, &out)
	if err != nil || code != http.StatusOK || !out.OK {
		t.Fatalf("CallDaemon = (%d, %v, %+v), esperaba 200 ok=true", code, err, out)
	}
}

func TestDefaultStateDirPrefersFischglasAndSendsFischglasToken(t *testing.T) {
	const tok = "fg-token-abc"
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("X-Fischglas-Token") != tok {
			w.WriteHeader(http.StatusUnauthorized)
			return
		}
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(map[string]any{"ok": true})
	}))
	defer srv.Close()

	u, err := url.Parse(srv.URL)
	if err != nil {
		t.Fatal(err)
	}
	port, _ := strconv.Atoi(u.Port())
	fgDir := t.TempDir()
	raw, _ := json.Marshal(DaemonInfo{PID: os.Getpid(), Port: port, Token: tok})
	if err := os.WriteFile(filepath.Join(fgDir, "daemon.json"), raw, 0o600); err != nil {
		t.Fatal(err)
	}
	t.Setenv("FISCHGLAS_DIR", fgDir)
	t.Setenv("CLICK2SITE_DIR", "")
	t.Setenv("PROMPT2SITE_DIR", "")

	c := &Client{HTTPClient: srv.Client()}
	gotDir, err := c.StateDirPath()
	if err != nil || gotDir != fgDir {
		t.Fatalf("StateDirPath = (%q, %v), esperaba %q", gotDir, err, fgDir)
	}
	var out struct {
		OK bool `json:"ok"`
	}
	code, err := c.CallDaemon(context.Background(), http.MethodGet, "/health", nil, &out)
	if err != nil || code != http.StatusOK || !out.OK {
		t.Fatalf("CallDaemon con FISCHGLAS_DIR/X-Fischglas-Token = (%d, %v, %+v)", code, err, out)
	}
}

func TestProxyDaemonBuffersAndForwardsPostRequests(t *testing.T) {
	const tok = "proxy-token-99"
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("X-Fischglas-Token") != tok {
			w.WriteHeader(http.StatusUnauthorized)
			return
		}
		if r.Method != http.MethodPost || r.URL.Path != "/explorer/mkdir" {
			w.WriteHeader(http.StatusBadRequest)
			return
		}
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{"ok":true}`))
	}))
	defer srv.Close()

	u, _ := url.Parse(srv.URL)
	port, _ := strconv.Atoi(u.Port())
	stateDir := t.TempDir()
	raw, _ := json.Marshal(DaemonInfo{PID: os.Getpid(), Port: port, Token: tok})
	if err := os.WriteFile(filepath.Join(stateDir, "daemon.json"), raw, 0o600); err != nil {
		t.Fatal(err)
	}

	c := &Client{StateDir: stateDir, HTTPClient: srv.Client()}
	req := httptest.NewRequest(http.MethodPost, "http://127.0.0.1/api/explorer/mkdir", strings.NewReader(`{"root":"/tmp","relPath":"demo"}`))
	req.Header.Set("Content-Type", "application/json")
	rec := httptest.NewRecorder()
	if err := c.ProxyDaemon(context.Background(), rec, req, "/explorer/mkdir"); err != nil {
		t.Fatalf("ProxyDaemon falló: %v", err)
	}
	if rec.Code != http.StatusOK || !strings.Contains(rec.Body.String(), `"ok":true`) {
		t.Fatalf("ProxyDaemon respuesta inesperada: code=%d body=%s", rec.Code, rec.Body.String())
	}
}

func TestCliEnvPropagatesPacksAndTemplateVendorDirs(t *testing.T) {
	exe, err := os.Executable()
	if err != nil {
		t.Fatalf("os.Executable: %v", err)
	}
	exeDir := filepath.Dir(exe)
	packsDir := filepath.Join(exeDir, "packs")
	vendorDir := filepath.Join(exeDir, "vendor")

	if _, err := os.Stat(packsDir); os.IsNotExist(err) {
		if err := os.Mkdir(packsDir, 0o755); err != nil {
			t.Fatal(err)
		}
		t.Cleanup(func() { _ = os.RemoveAll(packsDir) })
	}
	if _, err := os.Stat(vendorDir); os.IsNotExist(err) {
		if err := os.Mkdir(vendorDir, 0o755); err != nil {
			t.Fatal(err)
		}
		t.Cleanup(func() { _ = os.RemoveAll(vendorDir) })
	}

	t.Setenv("SUISO_BUNDLED_PACKS_DIR", "")
	t.Setenv("CLICK2READ_VENDOR_DIR", "")

	c := &Client{StateDir: t.TempDir()}
	env := c.cliEnv()
	var gotPacks, gotVendor bool
	for _, kv := range env {
		if kv == "SUISO_BUNDLED_PACKS_DIR="+packsDir {
			gotPacks = true
		}
		if kv == "CLICK2READ_VENDOR_DIR="+vendorDir {
			gotVendor = true
		}
	}
	if !gotPacks {
		t.Errorf("cliEnv() no propagó SUISO_BUNDLED_PACKS_DIR=%s", packsDir)
	}
	if !gotVendor {
		t.Errorf("cliEnv() no propagó CLICK2READ_VENDOR_DIR=%s", vendorDir)
	}
}

func TestCheckAndEnsureDaemonSerializesConcurrentCalls(t *testing.T) {
	goBin, err := exec.LookPath("go")
	if err != nil {
		t.Skip("go no disponible en PATH para compilar motor falso")
	}
	const tok = "serial-token-456"
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/version" {
			w.WriteHeader(http.StatusNotFound)
			return
		}
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(map[string]any{
			"version":       "1.5.0",
			"apiVersion":    ExpectedAPIVersion,
			"schemaVersion": 1,
		})
	}))
	defer srv.Close()

	u, _ := url.Parse(srv.URL)
	port, _ := strconv.Atoi(u.Port())

	tmp := t.TempDir()
	stateDir := filepath.Join(tmp, "state")
	if err := os.MkdirAll(stateDir, 0o700); err != nil {
		t.Fatal(err)
	}
	countFile := filepath.Join(tmp, "invocations.log")
	daemonJSONPath := filepath.Join(stateDir, "daemon.json")
	daemonRaw, _ := json.Marshal(DaemonInfo{PID: os.Getpid(), Port: port, Token: tok})

	src := `package main
import (
	"os"
	"time"
)
func main() {
	f, err := os.OpenFile(` + strconv.Quote(countFile) + `, os.O_CREATE|os.O_APPEND|os.O_WRONLY, 0o600)
	if err == nil {
		_, _ = f.WriteString("start\n")
		_ = f.Close()
	}
	time.Sleep(150 * time.Millisecond)
	_ = os.WriteFile(` + strconv.Quote(daemonJSONPath) + `, []byte(` + strconv.Quote(string(daemonRaw)) + `), 0o600)
	_, _ = os.Stdout.WriteString("{\"schemaVersion\":1}\n")
}
`
	fakeSrc := filepath.Join(tmp, "fake.go")
	if err := os.WriteFile(fakeSrc, []byte(src), 0o644); err != nil {
		t.Fatal(err)
	}
	fakeBin := filepath.Join(tmp, "fake")
	if runtime.GOOS == "windows" {
		fakeBin += ".exe"
	}
	if out, err := exec.Command(goBin, "build", "-o", fakeBin, fakeSrc).CombinedOutput(); err != nil {
		t.Fatalf("compilando motor falso: %v\n%s", err, out)
	}

	c := &Client{EngineBinary: fakeBin, StateDir: stateDir, HTTPClient: srv.Client()}
	const workers = 8
	results := make([]EngineVersionInfo, workers)
	var wg sync.WaitGroup
	wg.Add(workers)
	for i := 0; i < workers; i++ {
		go func(idx int) {
			defer wg.Done()
			results[idx] = c.CheckAndEnsureDaemon(context.Background())
		}(i)
	}
	wg.Wait()

	for i, res := range results {
		if !res.OK {
			t.Errorf("goroutine %d obtuvo !OK: %+v", i, res)
		}
	}
	raw, err := os.ReadFile(countFile)
	if err != nil {
		t.Fatalf("leyendo invocations.log: %v", err)
	}
	lines := strings.Fields(strings.TrimSpace(string(raw)))
	if len(lines) != 1 {
		t.Fatalf("esperaba 1 solo arranque del motor bajo concurrencia, obtuve %d (%q)", len(lines), string(raw))
	}
}
