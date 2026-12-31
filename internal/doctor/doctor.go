package doctor

import (
	"net"
	"os"

	"runtime"

	"click2read/internal/state"
)

// Check es el resultado de una revisión.
type Check struct {
	Name   string `json:"name"`
	Status string `json:"status"` // "ok" | "warn" | "error"
	Detail string `json:"detail,omitempty"`
}

// Run checks local loopback and state directory access.
func Run() []Check {
	checks := make([]Check, 0, 2)

	if ln, err := net.Listen("tcp", "127.0.0.1:0"); err == nil {
		ln.Close()
		checks = append(checks, Check{Name: "puertos", Status: "ok", Detail: "se puede escuchar en 127.0.0.1"})
	} else {
		checks = append(checks, Check{Name: "puertos", Status: "error", Detail: err.Error()})
	}

	dir, err := state.Dir()
	if err != nil {
		checks = append(checks, Check{Name: "directorio de estado", Status: "error", Detail: err.Error()})
		return checks
	}
	if err := state.Ensure(dir); err != nil {
		checks = append(checks, Check{Name: "directorio de estado", Status: "error", Detail: err.Error()})
		return checks
	}
	probe, err := os.CreateTemp(dir, ".write-test-*")
	if err != nil {
		checks = append(checks, Check{Name: "directorio de estado", Status: "error", Detail: err.Error()})
		return checks
	}
	probe.Close()
	os.Remove(probe.Name())
	switch {
	case runtime.GOOS == "windows":
		checks = append(checks, Check{Name: "directorio de estado", Status: "ok", Detail: dir})
	default:
		if fi, err := os.Stat(dir); err == nil && fi.Mode().Perm() == 0o700 {
			checks = append(checks, Check{Name: "directorio de estado", Status: "ok", Detail: dir + " (0700)"})
		} else {
			checks = append(checks, Check{Name: "directorio de estado", Status: "warn", Detail: dir + " (permisos no restrictivos)"})
		}
	}
	return checks
}
