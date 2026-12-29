package state

import (
	"fmt"
	"io"
	"io/fs"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"time"
)

const migrationMarker = ".migrated-legacy-read-state"

// MigrateLegacyReadDir copia de forma selectiva, atómica e idempotente únicamente
// los datos pertenecientes a Click2Read (explorer-meta/ y packs de lectura distintos
// de web-studio*) desde un directorio heredado (click2read, click2read o click2read).
// Nunca modifica ni borra el directorio origen y jamás copia sitios, releases,
// perfiles VPS ni credenciales de publicación cloud.
func MigrateLegacyReadDir(legacyDir, targetDir string) (bool, error) {
	if legacyDir == "" || targetDir == "" {
		return false, nil
	}
	absLegacy, err := filepath.Abs(legacyDir)
	if err != nil {
		return false, err
	}
	absTarget, err := filepath.Abs(targetDir)
	if err != nil {
		return false, err
	}
	if samePath(absLegacy, absTarget) {
		return false, nil
	}
	fi, err := os.Stat(absLegacy)
	if err != nil || !fi.IsDir() {
		return false, nil
	}

	// Si ya se migró o ya existen metadatos de lectura en destino, no sobrescribir nada.
	for _, sentinel := range []string{migrationMarker, "explorer-meta"} {
		if _, err := os.Stat(filepath.Join(absTarget, sentinel)); err == nil {
			return false, nil
		}
	}

	hasReadData := false
	for _, sub := range []string{"explorer-meta", "packs"} {
		if info, err := os.Stat(filepath.Join(absLegacy, sub)); err == nil && info.IsDir() {
			hasReadData = true
			break
		}
	}
	if !hasReadData {
		return false, nil
	}

	if err := Ensure(absTarget); err != nil {
		return false, fmt.Errorf("state: creando %s: %w", absTarget, err)
	}

	// Copiar únicamente explorer-meta/ y packs/ (excluyendo web-studio*).
	for _, rootSub := range []string{"explorer-meta", "packs"} {
		srcRoot := filepath.Join(absLegacy, rootSub)
		if info, err := os.Stat(srcRoot); err != nil || !info.IsDir() {
			continue
		}
		err = filepath.WalkDir(srcRoot, func(p string, d fs.DirEntry, walkErr error) error {
			if walkErr != nil {
				return walkErr
			}
			relFromSub, err := filepath.Rel(srcRoot, p)
			if err != nil {
				return err
			}
			if rootSub == "packs" && relFromSub != "." {
				top := strings.Split(filepath.ToSlash(relFromSub), "/")[0]
				if strings.HasPrefix(strings.ToLower(top), "web-studio") {
					if d.IsDir() {
						return filepath.SkipDir
					}
					return nil
				}
			}
			if d.Type()&os.ModeSymlink != 0 {
				return nil
			}
			rel := filepath.Join(rootSub, relFromSub)
			if relFromSub == "." {
				rel = rootSub
			}
			dst := filepath.Join(absTarget, rel)
			if d.IsDir() {
				return os.MkdirAll(dst, 0o700)
			}
			mode := os.FileMode(0o644)
			if strings.HasSuffix(d.Name(), "tags.json") || strings.HasSuffix(d.Name(), "state.json") {
				mode = 0o600
			}
			return copyFileAtomic(p, dst, mode)
		})
		if err != nil {
			return false, fmt.Errorf("state: migrando %s desde %s: %w", rootSub, absLegacy, err)
		}
	}

	markerBody := fmt.Sprintf("migratedAt=%s\nsource=%s\nscope=click2read\n", time.Now().UTC().Format(time.RFC3339), absLegacy)
	_ = os.WriteFile(filepath.Join(absTarget, migrationMarker), []byte(markerBody), 0o600)
	return true, nil
}

func copyFileAtomic(src, dst string, mode os.FileMode) error {
	if err := os.MkdirAll(filepath.Dir(dst), 0o700); err != nil {
		return err
	}
	in, err := os.Open(src)
	if err != nil {
		return err
	}
	defer in.Close()

	tmp, err := os.CreateTemp(filepath.Dir(dst), "mig-*.tmp")
	if err != nil {
		return err
	}
	tmpName := tmp.Name()
	defer os.Remove(tmpName)

	if runtime.GOOS != "windows" {
		_ = tmp.Chmod(mode)
	}
	if _, err := io.Copy(tmp, in); err != nil {
		tmp.Close()
		return err
	}
	if err := tmp.Close(); err != nil {
		return err
	}
	if runtime.GOOS == "windows" {
		_ = os.Remove(dst)
	}
	return os.Rename(tmpName, dst)
}

func samePath(a, b string) bool {
	ca, cb := filepath.Clean(a), filepath.Clean(b)
	if runtime.GOOS == "windows" {
		return strings.EqualFold(ca, cb)
	}
	return ca == cb
}
