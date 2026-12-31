// Package daemon implementa el proceso local residente de Click2Read en
// 127.0.0.1: API del explorador de archivos, visores/documentos, herramientas
// en lote, paquetes opcionales de lectura y salas colaborativas QR.
package daemon

import (
	"context"
	"crypto/ed25519"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"net"
	"net/http"
	"os"
	"path/filepath"
	"strconv"
	"sync"
	"time"

	"click2read/internal/explorer"
	"click2read/internal/packs"
	"click2read/internal/roomtunnel"
	"click2read/internal/secrets"
	"click2read/internal/share"
	"click2read/internal/state"
)

// Version y APIVersion permiten a la CLI y la app detectar incompatibilidades.
var Version = "dev"

const APIVersion = 2

// Options configura el demonio (tests inyectan fábricas falsas).
type Options struct {
	EnableSharing   bool                                         // Reservado para pruebas internas de colaboración.
	TunnelFactory   func(mode string) (roomtunnel.Tunnel, error) // nil => túneles efímeros reales para salas
	Secrets         *secrets.Store                               // nil => almacén local
	PacksPublicKey  ed25519.PublicKey                            // nil => clave pública de fábrica/estado
	PacksBundledDir string                                       // vacío => packs.ResolveBundledPacksDir("")
}

// Daemon es el proceso de larga vida de Click2Read.
type Daemon struct {
	mobilePages explorer.PageCache
	mobileIndex explorer.MobileIndex
	opts        Options
	stateDir    string
	token       string
	port        int
	pid         int
	http        *http.Server

	mu       sync.Mutex
	shares   *share.Manager
	shareMgr *shareManager
	yjs      *share.YjsRelay
	packsMgr *packs.Manager
	secrets  *secrets.Store
	logs     *logStore
	ctx      context.Context
	cancel   context.CancelFunc
}

type daemonInfo struct {
	PID   int    `json:"pid"`
	Port  int    `json:"port"`
	Token string `json:"token"`
}

// New crea el demonio de Click2Read. Rechaza arrancar si ya hay otro vivo.
func New(opts Options) (*Daemon, error) {
	stateDir, err := state.Dir()
	if err != nil {
		return nil, err
	}
	if err := state.Ensure(stateDir); err != nil {
		return nil, err
	}
	if info, err := loadDaemonInfo(stateDir); err == nil && info.alive() {
		return nil, fmt.Errorf("ya hay un demonio Click2Read corriendo (pid %d, puerto %d)", info.PID, info.Port)
	}
	buf := make([]byte, 16)
	if _, err := rand.Read(buf); err != nil {
		return nil, err
	}
	secStore := opts.Secrets
	if secStore == nil {
		secStore = secrets.OpenForStateDir(stateDir)
	}
	d := &Daemon{
		opts:        opts,
		stateDir:    stateDir,
		mobileIndex: explorer.MobileIndex{Dir: os.Getenv("CLICK2READ_INDEX_DIR")},
		token:       hex.EncodeToString(buf),
		pid:         os.Getpid(),
		secrets:     secStore,
		logs:        newLogStore(filepath.Join(stateDir, "logs"), 500),
	}
	if opts.EnableSharing {
		d.shares = share.NewManager()
		d.shareMgr = newShareManager()
	}
	return d, nil
}

// Run escucha en 127.0.0.1 y sirve la API de Click2Read hasta que ctx se cancele.
func (d *Daemon) Run(ctx context.Context) error {
	d.ctx, d.cancel = context.WithCancel(ctx)

	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		return fmt.Errorf("daemon: listen: %w", err)
	}
	port := ln.Addr().(*net.TCPAddr).Port
	d.mu.Lock()
	d.port = port
	d.mu.Unlock()

	d.logs.add("", "demonio Click2Read iniciado (pid "+strconv.Itoa(d.pid)+")")

	d.http = &http.Server{
		Handler:           d.api(),
		ReadHeaderTimeout: 5 * time.Second,
		IdleTimeout:       60 * time.Second,
	}
	serveErr := make(chan error, 1)
	go func() { serveErr <- d.http.Serve(ln) }()

	if err := d.writeDaemonInfo(); err != nil {
		ln.Close()
		return err
	}
	defer d.removeDaemonInfo()
	d.logf("daemon escuchando en 127.0.0.1:%d", d.Port())

	select {
	case <-d.ctx.Done():
	case err := <-serveErr:
		return fmt.Errorf("daemon: servidor HTTP: %w", err)
	}

	shutdownCtx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	_ = d.http.Shutdown(shutdownCtx)
	if d.shares != nil {
		d.stopAllShareTunnels()
		d.shares.CloseAll()
	}
	d.logs.add("", "demonio detenido")
	return nil
}

// Port devuelve el puerto loopback en el que escucha la API del demonio.
func (d *Daemon) Port() int {
	d.mu.Lock()
	defer d.mu.Unlock()
	return d.port
}

func (d *Daemon) daemonFilePath() string {
	return filepath.Join(d.stateDir, "daemon.json")
}

func (d *Daemon) writeDaemonInfo() error {
	info := daemonInfo{PID: d.pid, Port: d.Port(), Token: d.token}
	data, err := json.Marshal(info)
	if err != nil {
		return err
	}
	tmp, err := os.CreateTemp(d.stateDir, "daemon-*.tmp")
	if err != nil {
		return err
	}
	tmpName := tmp.Name()
	defer os.Remove(tmpName)
	_ = tmp.Chmod(0o600)
	if _, err := tmp.Write(data); err != nil {
		tmp.Close()
		return err
	}
	tmp.Close()
	var lastErr error
	for i := 0; i < 8; i++ {
		if err := os.Remove(d.daemonFilePath()); err != nil && !os.IsNotExist(err) {
			lastErr = err
			time.Sleep(100 * time.Millisecond)
			continue
		}
		if err := os.Rename(tmpName, d.daemonFilePath()); err != nil {
			lastErr = err
			time.Sleep(100 * time.Millisecond)
			continue
		}
		_ = secrets.RestrictFileOwnerOnly(d.daemonFilePath())
		return nil
	}
	return lastErr
}

func (d *Daemon) removeDaemonInfo() {
	_ = os.Remove(d.daemonFilePath())
}

func loadDaemonInfo(stateDir string) (*daemonInfo, error) {
	data, err := os.ReadFile(filepath.Join(stateDir, "daemon.json"))
	if err != nil {
		return nil, err
	}
	var info daemonInfo
	if err := json.Unmarshal(data, &info); err != nil {
		return nil, err
	}
	return &info, nil
}

func (info *daemonInfo) alive() bool {
	client := &http.Client{Timeout: 2 * time.Second}
	req, err := http.NewRequest(http.MethodGet, fmt.Sprintf("http://127.0.0.1:%d/health", info.Port), nil)
	if err != nil {
		return false
	}
	req.Header.Set("X-Click2Read-Token", info.Token)
	resp, err := client.Do(req)
	if err != nil {
		return false
	}
	defer resp.Body.Close()
	return resp.StatusCode == http.StatusOK
}

func (d *Daemon) logf(format string, args ...any) {
	d.logs.add("", fmt.Sprintf(format, args...))
}
