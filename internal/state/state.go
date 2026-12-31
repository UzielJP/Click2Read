// Package state resuelve el directorio de estado de Fider (~/.fider o
// %APPDATA%\fider en Windows) y migra de forma selectiva e idempotente los
// metadatos de lectura (explorer-meta y packs de lectura) desde directorios
// heredados sin copiar datos de publicación web.
package state

import (
	"os"
	"path/filepath"
	"runtime"
)

// Dir devuelve el directorio de estado de Fider.
// FIDER_DIR lo sobrescribe.
func Dir() (string, error) {
	if d := os.Getenv("FIDER_DIR"); d != "" {
		return d, nil
	}
	target, _, err := DefaultDirsAll()
	if err != nil {
		return "", err
	}
	return target, nil
}

// DefaultDirs devuelve el directorio canónico de Fider.
func DefaultDirs() (target, legacy string, err error) {
	t, _, err := DefaultDirsAll()
	if err != nil {
		return "", "", err
	}
	return t, "", nil
}

// DefaultDirsAll devuelve el directorio canónico (fider).
func DefaultDirsAll() (target string, legacies []string, err error) {
	if runtime.GOOS == "windows" {
		base, err := os.UserConfigDir()
		if err != nil {
			return "", nil, err
		}
		return statePath(base, "fider", "click2read"), nil, nil
	}
	home, err := os.UserHomeDir()
	if err != nil {
		return "", nil, err
	}
	return statePath(home, ".fider", ".click2read"), nil, nil
}

// Ensure crea dir con permisos restrictivos (0700 en Unix).
func Ensure(dir string) error {
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return err
	}
	if runtime.GOOS != "windows" {
		return os.Chmod(dir, 0o700)
	}
	return nil
}

// MigrateLegacyDir mantiene compatibilidad de nombre delegando en MigrateLegacyReadDir.
func MigrateLegacyDir(legacyDir, targetDir string) (bool, error) {
	return MigrateLegacyReadDir(legacyDir, targetDir)
}

// Use the previous profile in place when upgrading, without moving user data.
func statePath(base, current, previous string) string {
	target := filepath.Join(base, current)
	if _, err := os.Lstat(target); os.IsNotExist(err) {
		old := filepath.Join(base, previous)
		if info, err := os.Lstat(old); err == nil && info.IsDir() {
			return old
		}
	}
	return target
}
