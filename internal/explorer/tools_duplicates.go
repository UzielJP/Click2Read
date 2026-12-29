package explorer

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"io"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"time"
)

type DuplicateOptions struct {
	RelDir       string `json:"relDir"`
	MaxFiles     int    `json:"maxFiles"`
	MinSize      int64  `json:"minSize"`
	IncludeEmpty bool   `json:"includeEmpty"`
}

// DuplicateFile describe una copia encontrada dentro de un grupo de duplicados.
type DuplicateFile struct {
	Name     string `json:"name"`
	RelPath  string `json:"relPath"`
	Size     int64  `json:"size"`
	ModTime  string `json:"modTime"`
	Ext      string `json:"ext,omitempty"`
	Category string `json:"category"`
}

// DuplicateGroup agrupa archivos idénticos por tamaño exacto y SHA-256.
type DuplicateGroup struct {
	SHA256      string          `json:"sha256"`
	Size        int64           `json:"size"`
	Count       int             `json:"count"`
	WastedBytes int64           `json:"wastedBytes"`
	Files       []DuplicateFile `json:"files"`
}

// DuplicateReport resume los duplicados detectados sin modificar ni borrar nada.
type DuplicateReport struct {
	Root             string           `json:"root"`
	RelDir           string           `json:"relDir"`
	ScannedFiles     int              `json:"scannedFiles"`
	HashedFiles      int              `json:"hashedFiles"`
	TotalGroups      int              `json:"totalGroups"`
	DuplicateFiles   int              `json:"duplicateFiles"`
	ReclaimableBytes int64            `json:"reclaimableBytes"`
	Truncated        bool             `json:"truncated"`
	ElapsedMs        int64            `json:"elapsedMs"`
	Groups           []DuplicateGroup `json:"groups"`
}

// FindDuplicates escanea recursivamente dentro de la cárcel de rutas agrupando
// primero por tamaño exacto y luego por SHA-256 en streaming (estrictamente solo lectura).
func (s *Store) FindDuplicates(ctx context.Context, opts DuplicateOptions) (DuplicateReport, error) {
	started := time.Now()
	startAbs, startRel, err := s.Resolve(opts.RelDir)
	if err != nil {
		return DuplicateReport{}, err
	}
	startInfo, err := os.Stat(startAbs)
	if err != nil {
		return DuplicateReport{}, err
	}
	if !startInfo.IsDir() {
		return DuplicateReport{}, errors.New("explorer: la ruta a escanear no es una carpeta")
	}

	maxFiles := opts.MaxFiles
	if maxFiles <= 0 {
		maxFiles = DefaultMaxDuplicateFiles
	}
	if maxFiles > HardMaxDuplicateFiles {
		maxFiles = HardMaxDuplicateFiles
	}
	minSize := opts.MinSize
	if minSize < 0 {
		minSize = 0
	}
	if minSize == 0 && !opts.IncludeEmpty {
		minSize = 1
	}

	type dupCandidate struct {
		absPath string
		file    DuplicateFile
	}
	bySize := make(map[int64][]dupCandidate)
	scanned := 0
	truncated := false

	var walk func(curAbs, curRel string) error
	walk = func(curAbs, curRel string) error {
		if ctx != nil && ctx.Err() != nil {
			return ctx.Err()
		}
		entries, rerr := os.ReadDir(curAbs)
		if rerr != nil {
			return nil
		}
		for _, de := range entries {
			if ctx != nil && ctx.Err() != nil {
				return ctx.Err()
			}
			// Nunca seguir symlinks: previene escape de cárcel, ciclos y falsos duplicados.
			if de.Type()&os.ModeSymlink != 0 {
				continue
			}
			name := de.Name()
			childRel := joinRel(curRel, name)
			childAbs := filepath.Join(curAbs, name)

			if de.IsDir() {
				if err := walk(childAbs, childRel); err != nil {
					return err
				}
				if truncated {
					return nil
				}
				continue
			}

			info, ierr := de.Info()
			if ierr != nil || !info.Mode().IsRegular() {
				continue
			}
			scanned++
			if scanned > maxFiles {
				scanned = maxFiles
				truncated = true
				return nil
			}
			if info.Size() < minSize {
				continue
			}
			ext := strings.ToLower(filepath.Ext(name))
			cat, _, _, _, _, _ := classifyFile(ext, name)
			bySize[info.Size()] = append(bySize[info.Size()], dupCandidate{
				absPath: childAbs,
				file: DuplicateFile{
					Name:     name,
					RelPath:  childRel,
					Size:     info.Size(),
					ModTime:  info.ModTime().UTC().Format(time.RFC3339),
					Ext:      ext,
					Category: cat,
				},
			})
		}
		return nil
	}

	if err := walk(startAbs, startRel); err != nil {
		return DuplicateReport{}, err
	}

	// Segunda fase: calcular SHA-256 en streaming solo para archivos que comparten tamaño exacto.
	buf := make([]byte, 32*1024)
	hashedFiles := 0
	groups := make([]DuplicateGroup, 0)
	var reclaimable int64
	duplicateCopies := 0

	for size, bucket := range bySize {
		if len(bucket) < 2 {
			continue
		}
		byHash := make(map[string][]DuplicateFile, len(bucket))
		for _, cand := range bucket {
			if ctx != nil && ctx.Err() != nil {
				return DuplicateReport{}, ctx.Err()
			}
			sum, herr := streamSHA256(ctx, cand.absPath, buf)
			if herr != nil {
				if ctx != nil && ctx.Err() != nil {
					return DuplicateReport{}, ctx.Err()
				}
				continue
			}
			hashedFiles++
			byHash[sum] = append(byHash[sum], cand.file)
		}
		for digest, files := range byHash {
			if len(files) < 2 {
				continue
			}
			sort.Slice(files, func(i, j int) bool {
				return files[i].RelPath < files[j].RelPath
			})
			wasted := size * int64(len(files)-1)
			reclaimable += wasted
			duplicateCopies += len(files) - 1
			groups = append(groups, DuplicateGroup{
				SHA256:      digest,
				Size:        size,
				Count:       len(files),
				WastedBytes: wasted,
				Files:       files,
			})
		}
	}

	sort.Slice(groups, func(i, j int) bool {
		if groups[i].WastedBytes != groups[j].WastedBytes {
			return groups[i].WastedBytes > groups[j].WastedBytes
		}
		if groups[i].Size != groups[j].Size {
			return groups[i].Size > groups[j].Size
		}
		return groups[i].SHA256 < groups[j].SHA256
	})

	return DuplicateReport{
		Root:             s.root,
		RelDir:           startRel,
		ScannedFiles:     scanned,
		HashedFiles:      hashedFiles,
		TotalGroups:      len(groups),
		DuplicateFiles:   duplicateCopies,
		ReclaimableBytes: reclaimable,
		Truncated:        truncated,
		ElapsedMs:        time.Since(started).Milliseconds(),
		Groups:           groups,
	}, nil
}

func streamSHA256(ctx context.Context, absPath string, buf []byte) (string, error) {
	f, err := os.Open(absPath)
	if err != nil {
		return "", err
	}
	defer f.Close()

	h := sha256.New()
	for {
		if ctx != nil && ctx.Err() != nil {
			return "", ctx.Err()
		}
		n, rerr := f.Read(buf)
		if n > 0 {
			_, _ = h.Write(buf[:n])
		}
		if rerr == io.EOF {
			break
		}
		if rerr != nil {
			return "", rerr
		}
	}
	return hex.EncodeToString(h.Sum(nil)), nil
}

// ---- Etiquetas y Favoritos (almacenados solo en <stateDir>/explorer-meta/tags.json) ----

// TagItem guarda etiquetas y favorito para una ruta dentro de una carpeta raíz.
