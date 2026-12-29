// click2read-ui lanza la aplicación gráfica local de click2read en 127.0.0.1
// sin terminal para el usuario, evitando instancias duplicadas, instalando el
// motor en una ruta estable si viene junto al ejecutable y comprobando
// compatibilidad antes de abrir la ventana (AP-1).
package main

import (
	"context"
	"encoding/json"
	"flag"
	"fmt"
	"net/http"
	"os"
	"os/signal"
	"path/filepath"
	"runtime"
	"syscall"
	"time"

	"click2read-ui/app"
	"click2read-ui/bridge"
)

type uiInstanceInfo struct {
	PID   int    `json:"pid"`
	URL   string `json:"url"`
	Token string `json:"token,omitempty"`
}

func main() {
	var (
		engineBin string
		noOpen    bool
		openGuide bool
	)
	flag.StringVar(&engineBin, "engine", "", "ruta al binario del motor Click2Read")
	flag.BoolVar(&noOpen, "no-open", false, "no abrir automáticamente la ventana del navegador")
	flag.BoolVar(&openGuide, "guide", false, "mostrar la guía rápida al abrir la aplicación")
	flag.Parse()
	openFiles := app.ParseOpenArgs(flag.Args())

	client := &bridge.Client{EngineBinary: engineBin}

	// Evitar múltiples instancias superpuestas de click2read-ui: si ya hay una
	// activa para el mismo directorio de estado, pasarle los archivos (Paso 4B-A)
	// por 127.0.0.1 con token, enfocar su ventana y salir.
	uiInfoPath := ""
	windowProfileDir := ""
	if stDir, err := client.StateDirPath(); err == nil {
		uiInfoPath = filepath.Join(stDir, "ui.json")
		windowProfileDir = filepath.Join(stDir, "window-profile")
		if existing, activeWins, ok := aliveUIInstance(uiInfoPath); ok {
			openTarget := existing.URL
			alreadyVisible := activeWins > 0
			if len(openFiles) > 0 && existing.Token != "" {
				sessID, fwdWins, fwdErr := app.ForwardStandaloneToInstanceDetail(existing.URL, existing.Token, openFiles)
				if fwdErr != nil {
					fmt.Fprintf(os.Stderr, "click2read-ui: no se pudieron reenviar los archivos: %v\n", fwdErr)
				} else {
					if sessID != "" {
						openTarget = existing.URL + "/?open=" + sessID
					}
					alreadyVisible = fwdWins > 0
				}
			}
			fmt.Fprintf(os.Stdout, "Click2Read ya está corriendo en %s\n", existing.URL)
			if !noOpen && alreadyVisible {
				app.FocusDesktopWindow("Click2Read")
			} else if !noOpen && !alreadyVisible {
				_, _ = app.OpenDesktopWindow(app.DesktopWindowOptions{
					URL:        openTarget,
					ProfileDir: windowProfileDir,
					Width:      1360,
					Height:     860,
					AppClass:   "Click2Read",
				})
			}
			return
		}
	}

	// Si el motor viene junto al ejecutable de la app, intentar instalarlo en la
	// ruta estable (<estado>/bin/click2read). Si el archivo destino está en uso
	// en Windows por un demonio previo, usar directamente el binario adjunto para
	// que el motor pueda reemplazar limpiamente al demonio viejo.
	if engineBin == "" {
		if exe, err := os.Executable(); err == nil {
			candidates := []string{"click2read", "click2read", "click2read"}
			for _, base := range candidates {
				name := base
				if runtime.GOOS == "windows" {
					name += ".exe"
				}
				bundled := filepath.Join(filepath.Dir(exe), name)
				if _, statErr := os.Stat(bundled); statErr == nil {
					if stable, instErr := client.InstallStableEngine(bundled); instErr == nil {
						client.EngineBinary = stable
					} else {
						client.EngineBinary = bundled
					}
					break
				}
			}
		}
	}

	srv, err := app.NewServer(client)
	if err != nil {
		fmt.Fprintf(os.Stderr, "click2read-ui: %v\n", err)
		os.Exit(1)
	}
	url, err := srv.Listen()
	if err != nil {
		fmt.Fprintf(os.Stderr, "click2read-ui: %v\n", err)
		os.Exit(1)
	}
	var firstOpenID string
	for _, fp := range openFiles {
		if sess, oerr := srv.OpenStandaloneFile(fp); oerr == nil && firstOpenID == "" {
			firstOpenID = sess.ID
		}
	}
	if uiInfoPath != "" {
		writeUIInfo(uiInfoPath, uiInstanceInfo{PID: os.Getpid(), URL: url, Token: srv.Token()})
		defer os.Remove(uiInfoPath)
	}

	fmt.Fprintf(os.Stdout, "Click2Read escuchando en %s\n", url)
	fmt.Fprintln(os.Stdout, "Cerrar esta ventana mantiene tus salas locales activas en el demonio de 127.0.0.1.")

	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()

	srv.OnQuit = stop

	errCh := make(chan error, 1)
	go func() { errCh <- srv.Serve() }()

	if !noOpen {
		openTarget := url
		if firstOpenID != "" {
			openTarget = url + "/?open=" + firstOpenID
		} else if openGuide {
			openTarget = url + "/?guide=1"
		}
		if win, winErr := app.OpenDesktopWindow(app.DesktopWindowOptions{
			URL:        openTarget,
			ProfileDir: windowProfileDir,
			Width:      1360,
			Height:     860,
			AppClass:   "Click2Read",
		}); winErr == nil && win.Dedicated {
			go func() {
				_ = win.Wait()
				// En Windows 11, Edge con Startup Boost cierra el proceso lanzador aunque
				// la ventana siga abierta. Nunca cerramos mientras haya al menos un canal
				// SSE (/window-stream) abierto o un selector de carpetas activo; solo
				// cerramos tras un período de gracia real sin ventanas conectadas.
				for {
					time.Sleep(2 * time.Second)
					if srv.ActiveWindows() > 0 || srv.IsBusy() {
						continue
					}
					last := srv.LastActivity()
					if last.IsZero() {
						if time.Since(win.StartedAt) > 25*time.Second {
							stop()
							return
						}
						continue
					}
					closedAt := srv.WindowClosedAt()
					if !closedAt.IsZero() && !last.After(closedAt) {
						if time.Since(closedAt) > 5*time.Second {
							stop()
							return
						}
						continue
					}
					if time.Since(last) > 45*time.Second {
						stop()
						return
					}
				}
			}()
		}
	}

	select {
	case <-ctx.Done():
		shCtx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		defer cancel()
		_ = srv.Shutdown(shCtx)
	case err := <-errCh:
		if err != nil && err.Error() != "http: Server closed" {
			fmt.Fprintf(os.Stderr, "click2read-ui: %v\n", err)
			os.Exit(1)
		}
	}
}

func aliveUIInstance(path string) (uiInstanceInfo, int, bool) {
	data, err := os.ReadFile(path)
	if err != nil {
		return uiInstanceInfo{}, 0, false
	}
	var info uiInstanceInfo
	if json.Unmarshal(data, &info) != nil || info.URL == "" {
		return uiInstanceInfo{}, 0, false
	}
	hc := &http.Client{Timeout: 800 * time.Millisecond}
	resp, err := hc.Get(info.URL + "/healthz")
	if err != nil {
		return uiInstanceInfo{}, 0, false
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return uiInstanceInfo{}, 0, false
	}
	var hz struct {
		ActiveWindows int `json:"activeWindows"`
	}
	_ = json.NewDecoder(resp.Body).Decode(&hz)
	return info, hz.ActiveWindows, true
}

func writeUIInfo(path string, info uiInstanceInfo) {
	_ = os.MkdirAll(filepath.Dir(path), 0o700)
	if data, err := json.Marshal(info); err == nil {
		_ = os.WriteFile(path, data, 0o600)
	}
}
