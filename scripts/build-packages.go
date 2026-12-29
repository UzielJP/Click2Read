//go:build ignore

// build-packages.go compila y empaqueta los ejecutables de escritorio + instaladores
// visuales sin CMD de Click2Read (Windows, Linux y macOS) en dist/, preservando
// permisos POSIX en .tar.gz y generando dist/checksums.txt (SHA-256).
//
// Uso: go run scripts/build-packages.go [-version 1.0.0]
package main

import (
	"archive/tar"
	"archive/zip"
	"bytes"
	"compress/gzip"
	"crypto/sha256"
	"encoding/hex"
	"flag"
	"fmt"
	"io"
	"io/fs"
	"os"
	"os/exec"
	"path/filepath"
	"sort"
	"strings"
	"time"
)

func main() {
	var version string
	flag.StringVar(&version, "version", "1.0.0", "versión embebida en los binarios")
	flag.Parse()

	rootDir, err := os.Getwd()
	must(err)

	// 1. Generar íconos Frutiger Aero + recursos Win32 (.syso).
	fmt.Println("==> Generando íconos y recursos Win32 (.syso) para Click2Read...")
	runGoRun(rootDir, "scripts/gen-win-resources.go",
		"-app-assets", "ui/app/frontend",
		"-setup-dir", "ui/cmd/click2read-setup",
		"-uninstall-dir", "ui/cmd/click2read-uninstall",
		"-ui-dir", "ui/cmd/click2read-ui",
	)

	setupPayloadPath := filepath.Join(rootDir, "ui", "cmd", "click2read-setup", "payload.tar.gz")
	emptyPlaceholder := makeEmptyTarGz()
	defer func() {
		_ = writeFileRetry(setupPayloadPath, emptyPlaceholder, 0o644)
	}()

	distDir := filepath.Join(rootDir, "dist")
	must(os.MkdirAll(distDir, 0o755))
	// Limpiar artefactos de escritorio sin borrar los APK Android existentes en dist/.
	if entries, err := os.ReadDir(distDir); err == nil {
		for _, ent := range entries {
			if !ent.IsDir() && strings.EqualFold(filepath.Ext(ent.Name()), ".apk") {
				continue
			}
			must(os.RemoveAll(filepath.Join(distDir, ent.Name())))
		}
	}

	// 2. Windows (amd64): instalador visual en 1 archivo .exe + carpeta portable + .zip
	fmt.Println("==> Construyendo instalador visual y paquete Windows (amd64)...")
	winDir := filepath.Join(distDir, "windows-amd64")
	winSetupStandalone := filepath.Join(distDir, "Click2Read-setup-windows-amd64.exe")
	buildWindows(rootDir, winDir, winSetupStandalone, setupPayloadPath, version)
	winZip := filepath.Join(distDir, "Click2Read-app_windows_amd64.zip")
	must(createZip(winDir, winZip))

	// 3. Linux (amd64): instalador visual en 1 archivo + paquete .tar.gz
	fmt.Println("==> Construyendo instalador visual y paquete Linux (amd64)...")
	linuxDir := filepath.Join(distDir, "linux-amd64")
	linuxSetupStandalone := filepath.Join(distDir, "Click2Read-setup-linux-amd64")
	buildLinux(rootDir, linuxDir, linuxSetupStandalone, setupPayloadPath, version)
	linuxTar := filepath.Join(distDir, "Click2Read-app_linux_amd64.tar.gz")
	must(createTarGz(linuxDir, linuxTar, map[string]bool{
		"click2read":           true,
		"fischglas":            true,
		"suiso":                true,
		"click2read-ui":        true,
		"click2read-uninstall": true,
		"click2read-setup":     true,
	}))

	// 4. macOS (arm64): Instalar Click2Read.app + Click2Read.app + .tar.gz
	fmt.Println("==> Construyendo instalador visual y paquete macOS (arm64)...")
	macDir := filepath.Join(distDir, "macos-arm64")
	buildMacOS(rootDir, macDir, setupPayloadPath, version)
	macTar := filepath.Join(distDir, "Click2Read-app_macos_arm64.tar.gz")
	must(createTarGz(macDir, macTar, map[string]bool{
		"Click2Read.app/Contents/MacOS/click2read":                true,
		"Click2Read.app/Contents/MacOS/fischglas":                 true,
		"Click2Read.app/Contents/MacOS/suiso":                     true,
		"Click2Read.app/Contents/MacOS/click2read-ui":             true,
		"Click2Read.app/Contents/MacOS/click2read-uninstall":      true,
		"Instalar Click2Read.app/Contents/MacOS/click2read-setup": true,
	}))

	// Restaurar placeholder liviano antes de cerrar.
	must(writeFileRetry(setupPayloadPath, emptyPlaceholder, 0o644))

	fmt.Println("==> Generando dist/checksums.txt (SHA-256)...")
	checksumFiles := []string{
		winSetupStandalone,
		linuxSetupStandalone,
		winZip,
		linuxTar,
		macTar,
		filepath.Join(winDir, "click2read.exe"),
		filepath.Join(winDir, "fischglas.exe"),
		filepath.Join(winDir, "suiso.exe"),
		filepath.Join(winDir, "click2read-ui.exe"),
		filepath.Join(winDir, "click2read-uninstall.exe"),
		filepath.Join(linuxDir, "click2read"),
		filepath.Join(linuxDir, "fischglas"),
		filepath.Join(linuxDir, "suiso"),
		filepath.Join(linuxDir, "click2read-ui"),
		filepath.Join(macDir, "Click2Read.app", "Contents", "MacOS", "click2read"),
		filepath.Join(macDir, "Click2Read.app", "Contents", "MacOS", "fischglas"),
		filepath.Join(macDir, "Click2Read.app", "Contents", "MacOS", "suiso"),
		filepath.Join(macDir, "Click2Read.app", "Contents", "MacOS", "click2read-ui"),
	}
	if entries, err := os.ReadDir(distDir); err == nil {
		for _, ent := range entries {
			if !ent.IsDir() && strings.EqualFold(filepath.Ext(ent.Name()), ".apk") {
				checksumFiles = append(checksumFiles, filepath.Join(distDir, ent.Name()))
			}
		}
	}
	must(writeChecksums(distDir, checksumFiles))

	fmt.Println("Listo. Instaladores visuales y paquetes generados en:", distDir)
}

func runGoRun(workDir string, args ...string) {
	cmd := exec.Command("go", append([]string{"run"}, args...)...)
	cmd.Dir = workDir
	out, err := cmd.CombinedOutput()
	if err != nil {
		fmt.Fprintf(os.Stderr, "Error ejecutando go run %v: %v\n%s\n", args, err, string(out))
		os.Exit(1)
	}
}

func goBuild(workDir, goos, goarch, outPath, ldflags, pkg string) {
	cmd := exec.Command("go", "build", "-trimpath", "-ldflags", ldflags, "-o", outPath, pkg)
	cmd.Dir = workDir
	cmd.Env = append(os.Environ(),
		"CGO_ENABLED=0",
		"GOOS="+goos,
		"GOARCH="+goarch,
	)
	out, err := cmd.CombinedOutput()
	if err != nil {
		fmt.Fprintf(os.Stderr, "Error compilando %s (%s/%s): %v\n%s\n", outPath, goos, goarch, err, string(out))
		os.Exit(1)
	}
}

func copyLegalDocs(rootDir, dstDir string) {
	for _, name := range []string{"LICENSE", "NOTICE", "ACCEPTABLE_USE.md", "PRIVACY.md"} {
		src := filepath.Join(rootDir, name)
		data, err := os.ReadFile(src)
		if err == nil {
			must(os.WriteFile(filepath.Join(dstDir, name), data, 0o644))
		}
	}
}

func writeFileRetry(dst string, data []byte, mode os.FileMode) error {
	var err error
	for i := 0; i < 12; i++ {
		err = os.WriteFile(dst, data, mode)
		if err == nil {
			return nil
		}
		time.Sleep(250 * time.Millisecond)
	}
	return err
}

func copyFile(src, dst string, mode os.FileMode) {
	data, err := os.ReadFile(src)
	must(err)
	must(os.WriteFile(dst, data, mode))
}

func copyBundledPacks(rootDir, dstPacksDir string) map[string]string {
	srcPacks := filepath.Join(rootDir, "packs")
	fi, err := os.Stat(srcPacks)
	if err != nil || !fi.IsDir() {
		return nil
	}
	collected := make(map[string]string)
	err = filepath.WalkDir(srcPacks, func(p string, d fs.DirEntry, walkErr error) error {
		if walkErr != nil {
			return walkErr
		}
		if p == srcPacks {
			return nil
		}
		name := d.Name()
		if isExcludedBundleName(name) {
			if d.IsDir() {
				return filepath.SkipDir
			}
			return nil
		}
		if d.Type()&os.ModeSymlink != 0 || d.IsDir() {
			return nil
		}
		rel, err := filepath.Rel(srcPacks, p)
		if err != nil {
			return err
		}
		relSlash := filepath.ToSlash(rel)
		if dstPacksDir != "" {
			dst := filepath.Join(dstPacksDir, rel)
			if err := os.MkdirAll(filepath.Dir(dst), 0o755); err != nil {
				return err
			}
			copyFileStream(p, dst, 0o644)
		}
		collected["packs/"+relSlash] = p
		return nil
	})
	must(err)
	return collected
}

func isExcludedBundleName(name string) bool {
	if name == "node_modules" || name == ".git" || strings.HasPrefix(name, ".") {
		return true
	}
	lower := strings.ToLower(name)
	if strings.HasPrefix(lower, ".env") || strings.HasSuffix(lower, ".key") {
		return true
	}
	return false
}

func copyFileStream(src, dst string, mode os.FileMode) {
	in, err := os.Open(src)
	must(err)
	defer in.Close()
	out, err := os.OpenFile(dst, os.O_CREATE|os.O_WRONLY|os.O_TRUNC, mode)
	must(err)
	_, copyErr := io.Copy(out, in)
	closeErr := out.Close()
	must(copyErr)
	must(closeErr)
}

func writePayloadTarGzFile(dstPath string, files map[string]string, execSet map[string]bool) {
	tmp := dstPath + ".tmp"
	f, err := os.OpenFile(tmp, os.O_CREATE|os.O_WRONLY|os.O_TRUNC, 0o644)
	must(err)
	gw := gzip.NewWriter(f)
	tw := tar.NewWriter(gw)
	names := make([]string, 0, len(files))
	for k := range files {
		names = append(names, k)
	}
	sort.Strings(names)
	for _, name := range names {
		srcPath := files[name]
		info, err := os.Stat(srcPath)
		must(err)
		mode := int64(0o644)
		if execSet[name] {
			mode = 0o755
		}
		must(tw.WriteHeader(&tar.Header{
			Name: name,
			Mode: mode,
			Size: info.Size(),
		}))
		in, err := os.Open(srcPath)
		must(err)
		_, copyErr := io.Copy(tw, in)
		_ = in.Close()
		must(copyErr)
	}
	must(tw.Close())
	must(gw.Close())
	must(f.Close())
	var renameErr error
	for i := 0; i < 12; i++ {
		_ = os.Remove(dstPath)
		renameErr = os.Rename(tmp, dstPath)
		if renameErr == nil {
			return
		}
		time.Sleep(250 * time.Millisecond)
	}
	must(renameErr)
}

func makeEmptyTarGz() []byte {
	var buf bytes.Buffer
	gw := gzip.NewWriter(&buf)
	tw := tar.NewWriter(gw)
	must(tw.Close())
	must(gw.Close())
	return buf.Bytes()
}

func buildWindows(rootDir, outDir, standaloneSetup, setupPayloadPath, version string) {
	must(os.MkdirAll(outDir, 0o755))
	engineLD := fmt.Sprintf("-s -w -X click2read/internal/cli.Version=%s -X click2read/internal/daemon.Version=%s", version, version)
	uiLD := fmt.Sprintf("-s -w -H=windowsgui -X click2read-ui/app.Version=%s", version)
	setupLD := fmt.Sprintf("-s -w -H=windowsgui -X main.Version=%s", version)

	engineOut := filepath.Join(outDir, "click2read.exe")
	fischOut := filepath.Join(outDir, "fischglas.exe")
	suisoOut := filepath.Join(outDir, "suiso.exe")
	uiOut := filepath.Join(outDir, "click2read-ui.exe")
	uninstOut := filepath.Join(outDir, "click2read-uninstall.exe")
	icoSrc := filepath.Join(rootDir, "ui", "app", "frontend", "icon.ico")
	uninstIcoSrc := filepath.Join(rootDir, "ui", "cmd", "click2read-uninstall", "icon.ico")
	pngSrc := filepath.Join(rootDir, "ui", "app", "frontend", "icon-256.png")

	goBuild(rootDir, "windows", "amd64", engineOut, engineLD, "./cmd/click2read")
	goBuild(rootDir, "windows", "amd64", fischOut, engineLD, "./cmd/fischglas")
	goBuild(rootDir, "windows", "amd64", suisoOut, engineLD, "./cmd/suiso")
	goBuild(filepath.Join(rootDir, "ui"), "windows", "amd64", uiOut, uiLD, "./cmd/click2read-ui")
	goBuild(filepath.Join(rootDir, "ui"), "windows", "amd64", uninstOut, setupLD, "./cmd/click2read-uninstall")
	copyFile(icoSrc, filepath.Join(outDir, "icon.ico"), 0o644)
	copyFile(uninstIcoSrc, filepath.Join(outDir, "uninstall-icon.ico"), 0o644)
	copyLegalDocs(rootDir, outDir)
	bundledPacks := copyBundledPacks(rootDir, filepath.Join(outDir, "packs"))

	payloadFiles := map[string]string{
		"click2read.exe":           engineOut,
		"fischglas.exe":            fischOut,
		"suiso.exe":                suisoOut,
		"click2read-ui.exe":        uiOut,
		"click2read-uninstall.exe": uninstOut,
		"icon.ico":                 icoSrc,
		"uninstall-icon.ico":       uninstIcoSrc,
		"icon-256.png":             pngSrc,
	}
	for k, v := range bundledPacks {
		payloadFiles[k] = v
	}
	writePayloadTarGzFile(setupPayloadPath, payloadFiles, map[string]bool{
		"click2read.exe":           true,
		"fischglas.exe":            true,
		"suiso.exe":                true,
		"click2read-ui.exe":        true,
		"click2read-uninstall.exe": true,
	})
	goBuild(filepath.Join(rootDir, "ui"), "windows", "amd64", standaloneSetup, setupLD, "./cmd/click2read-setup")
	copyFile(standaloneSetup, filepath.Join(outDir, "Instalar-Click2Read.exe"), 0o755)
	must(os.WriteFile(filepath.Join(outDir, "LEEME.txt"), []byte(winReadme), 0o644))
}

func buildLinux(rootDir, outDir, standaloneSetup, setupPayloadPath, version string) {
	must(os.MkdirAll(outDir, 0o755))
	engineLD := fmt.Sprintf("-s -w -X click2read/internal/cli.Version=%s -X click2read/internal/daemon.Version=%s", version, version)
	uiLD := fmt.Sprintf("-s -w -X click2read-ui/app.Version=%s", version)
	setupLD := fmt.Sprintf("-s -w -X main.Version=%s", version)

	engineOut := filepath.Join(outDir, "click2read")
	fischOut := filepath.Join(outDir, "fischglas")
	suisoOut := filepath.Join(outDir, "suiso")
	uiOut := filepath.Join(outDir, "click2read-ui")
	uninstOut := filepath.Join(outDir, "click2read-uninstall")
	pngSrc := filepath.Join(rootDir, "ui", "app", "frontend", "icon-256.png")

	goBuild(rootDir, "linux", "amd64", engineOut, engineLD, "./cmd/click2read")
	goBuild(rootDir, "linux", "amd64", fischOut, engineLD, "./cmd/fischglas")
	goBuild(rootDir, "linux", "amd64", suisoOut, engineLD, "./cmd/suiso")
	goBuild(filepath.Join(rootDir, "ui"), "linux", "amd64", uiOut, uiLD, "./cmd/click2read-ui")
	goBuild(filepath.Join(rootDir, "ui"), "linux", "amd64", uninstOut, setupLD, "./cmd/click2read-uninstall")
	copyFile(pngSrc, filepath.Join(outDir, "icon-256.png"), 0o644)
	copyLegalDocs(rootDir, outDir)
	bundledPacks := copyBundledPacks(rootDir, filepath.Join(outDir, "packs"))

	payloadFiles := map[string]string{
		"click2read":           engineOut,
		"fischglas":            fischOut,
		"suiso":                suisoOut,
		"click2read-ui":        uiOut,
		"click2read-uninstall": uninstOut,
		"icon-256.png":         pngSrc,
	}
	for k, v := range bundledPacks {
		payloadFiles[k] = v
	}
	writePayloadTarGzFile(setupPayloadPath, payloadFiles, map[string]bool{
		"click2read":           true,
		"fischglas":            true,
		"suiso":                true,
		"click2read-ui":        true,
		"click2read-uninstall": true,
	})
	goBuild(filepath.Join(rootDir, "ui"), "linux", "amd64", standaloneSetup, setupLD, "./cmd/click2read-setup")
	copyFile(standaloneSetup, filepath.Join(outDir, "click2read-setup"), 0o755)
	must(os.WriteFile(filepath.Join(outDir, "LEEME.txt"), []byte(linuxReadme), 0o644))
}

func buildMacOS(rootDir, outDir, setupPayloadPath, version string) {
	appContents := filepath.Join(outDir, "Click2Read.app", "Contents")
	macOSBinDir := filepath.Join(appContents, "MacOS")
	resDir := filepath.Join(appContents, "Resources")
	must(os.MkdirAll(macOSBinDir, 0o755))
	must(os.MkdirAll(resDir, 0o755))

	engineLD := fmt.Sprintf("-s -w -X click2read/internal/cli.Version=%s -X click2read/internal/daemon.Version=%s", version, version)
	uiLD := fmt.Sprintf("-s -w -X click2read-ui/app.Version=%s", version)
	setupLD := fmt.Sprintf("-s -w -X main.Version=%s", version)

	engineOut := filepath.Join(macOSBinDir, "click2read")
	fischOut := filepath.Join(macOSBinDir, "fischglas")
	suisoOut := filepath.Join(macOSBinDir, "suiso")
	uiOut := filepath.Join(macOSBinDir, "click2read-ui")
	uninstOut := filepath.Join(macOSBinDir, "click2read-uninstall")
	pngSrc := filepath.Join(rootDir, "ui", "app", "frontend", "icon-256.png")

	goBuild(rootDir, "darwin", "arm64", engineOut, engineLD, "./cmd/click2read")
	goBuild(rootDir, "darwin", "arm64", fischOut, engineLD, "./cmd/fischglas")
	goBuild(rootDir, "darwin", "arm64", suisoOut, engineLD, "./cmd/suiso")
	goBuild(filepath.Join(rootDir, "ui"), "darwin", "arm64", uiOut, uiLD, "./cmd/click2read-ui")
	goBuild(filepath.Join(rootDir, "ui"), "darwin", "arm64", uninstOut, setupLD, "./cmd/click2read-uninstall")
	copyFile(pngSrc, filepath.Join(resDir, "icon-256.png"), 0o644)
	icnsSrc := filepath.Join(rootDir, "assets", "suiso", "macos", "Suiso.icns")
	if _, err := os.Stat(icnsSrc); err == nil {
		copyFile(icnsSrc, filepath.Join(resDir, "Click2Read.icns"), 0o644)
	}
	must(os.WriteFile(filepath.Join(appContents, "Info.plist"), []byte(fmt.Sprintf(macInfoPlist, version, version)), 0o644))

	setupContents := filepath.Join(outDir, "Instalar Click2Read.app", "Contents")
	setupMacOS := filepath.Join(setupContents, "MacOS")
	setupRes := filepath.Join(setupContents, "Resources")
	must(os.MkdirAll(setupMacOS, 0o755))
	must(os.MkdirAll(setupRes, 0o755))
	if _, err := os.Stat(icnsSrc); err == nil {
		copyFile(icnsSrc, filepath.Join(setupRes, "Click2Read.icns"), 0o644)
	}
	bundledPacks := copyBundledPacks(rootDir, filepath.Join(macOSBinDir, "packs"))
	payloadFiles := map[string]string{
		"click2read":           engineOut,
		"fischglas":            fischOut,
		"suiso":                suisoOut,
		"click2read-ui":        uiOut,
		"click2read-uninstall": uninstOut,
		"icon-256.png":         pngSrc,
	}
	for k, v := range bundledPacks {
		payloadFiles[k] = v
	}
	writePayloadTarGzFile(setupPayloadPath, payloadFiles, map[string]bool{
		"click2read":           true,
		"fischglas":            true,
		"suiso":                true,
		"click2read-ui":        true,
		"click2read-uninstall": true,
	})
	goBuild(filepath.Join(rootDir, "ui"), "darwin", "arm64", filepath.Join(setupMacOS, "click2read-setup"), setupLD, "./cmd/click2read-setup")
	must(os.WriteFile(filepath.Join(setupContents, "Info.plist"), []byte(fmt.Sprintf(macSetupInfoPlist, version, version)), 0o644))

	copyLegalDocs(rootDir, outDir)
	must(os.WriteFile(filepath.Join(outDir, "LEEME.txt"), []byte(macReadme), 0o644))
}

func createZip(srcDir, dstZip string) error {
	f, err := os.Create(dstZip)
	if err != nil {
		return err
	}
	defer f.Close()
	zw := zip.NewWriter(f)
	defer zw.Close()

	return filepath.WalkDir(srcDir, func(p string, d fs.DirEntry, walkErr error) error {
		if walkErr != nil || d.IsDir() {
			return walkErr
		}
		rel, err := filepath.Rel(srcDir, p)
		if err != nil {
			return err
		}
		info, err := d.Info()
		if err != nil {
			return err
		}
		hdr, err := zip.FileInfoHeader(info)
		if err != nil {
			return err
		}
		hdr.Name = filepath.ToSlash(rel)
		hdr.Method = zip.Deflate
		w, err := zw.CreateHeader(hdr)
		if err != nil {
			return err
		}
		in, err := os.Open(p)
		if err != nil {
			return err
		}
		defer in.Close()
		_, err = io.Copy(w, in)
		return err
	})
}

func createTarGz(srcDir, dstTarGz string, executables map[string]bool) error {
	f, err := os.Create(dstTarGz)
	if err != nil {
		return err
	}
	defer f.Close()
	gz := gzip.NewWriter(f)
	defer gz.Close()
	tw := tar.NewWriter(gz)
	defer tw.Close()

	return filepath.WalkDir(srcDir, func(p string, d fs.DirEntry, walkErr error) error {
		if walkErr != nil || p == srcDir {
			return walkErr
		}
		rel, err := filepath.Rel(srcDir, p)
		if err != nil {
			return err
		}
		relSlash := filepath.ToSlash(rel)
		info, err := d.Info()
		if err != nil {
			return err
		}
		hdr, err := tar.FileInfoHeader(info, "")
		if err != nil {
			return err
		}
		hdr.Name = relSlash
		if d.IsDir() || executables[relSlash] {
			hdr.Mode = 0o755
		} else {
			hdr.Mode = 0o644
		}
		if err := tw.WriteHeader(hdr); err != nil {
			return err
		}
		if d.IsDir() {
			return nil
		}
		in, err := os.Open(p)
		if err != nil {
			return err
		}
		defer in.Close()
		_, err = io.Copy(tw, in)
		return err
	})
}

func writeChecksums(distDir string, files []string) error {
	var lines []string
	for _, p := range files {
		f, err := os.Open(p)
		if err != nil {
			return err
		}
		h := sha256.New()
		_, err = io.Copy(h, f)
		f.Close()
		if err != nil {
			return err
		}
		rel, err := filepath.Rel(distDir, p)
		if err != nil {
			rel = filepath.Base(p)
		}
		lines = append(lines, fmt.Sprintf("%s  %s", hex.EncodeToString(h.Sum(nil)), filepath.ToSlash(rel)))
	}
	sort.Strings(lines)
	return os.WriteFile(filepath.Join(distDir, "checksums.txt"), []byte(strings.Join(lines, "\n")+"\n"), 0o644)
}

func must(err error) {
	if err != nil {
		fmt.Fprintf(os.Stderr, "error: %v\n", err)
		os.Exit(1)
	}
}

const winReadme = `Click2Read para Windows (64 bits)
=================================

OPCION 1 — Instalador visual (recomendado, sin ventana de comandos):
  Hacé doble clic en "Instalar-Click2Read.exe" (o en "Click2Read-setup-windows-amd64.exe").
  Te guía paso a paso, crea los accesos directos con ícono y registra el
  desinstalador visual en Configuración -> Aplicaciones instaladas.

OPCION 2 — Uso portable (sin instalar):
  Hacé doble clic en "click2read-ui.exe".
  Se abrirá como aplicación de escritorio con ventana propia.

Nota de SmartScreen:
  Si Windows muestra "Windows protegió su PC", verificá el hash SHA-256 en checksums.txt
  y hacé clic en "Más información" -> "Ejecutar de todas formas".
`

const linuxReadme = `Click2Read para Linux (x86_64)
==============================

OPCION 1 — Instalador visual:
  Ejecutá ./click2read-setup (o hacé doble clic).
  Instala en ~/.local/share/click2read y agrega Click2Read al menú de aplicaciones.

OPCION 2 — Uso portable:
  Ejecutá ./click2read-ui para abrir la ventana de escritorio.
`

const macInfoPlist = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleDevelopmentRegion</key><string>es</string>
  <key>CFBundleDisplayName</key><string>Click2Read</string>
  <key>CFBundleExecutable</key><string>click2read-ui</string>
  <key>CFBundleIconFile</key><string>Click2Read.icns</string>
  <key>CFBundleIdentifier</key><string>dev.click2read.app</string>
  <key>CFBundleInfoDictionaryVersion</key><string>6.0</string>
  <key>CFBundleName</key><string>Click2Read</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>CFBundleShortVersionString</key><string>%s</string>
  <key>CFBundleVersion</key><string>%s</string>
  <key>LSMinimumSystemVersion</key><string>12.0</string>
  <key>NSHighResolutionCapable</key><true/>
</dict>
</plist>
`

const macSetupInfoPlist = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleDevelopmentRegion</key><string>es</string>
  <key>CFBundleDisplayName</key><string>Instalar Click2Read</string>
  <key>CFBundleExecutable</key><string>click2read-setup</string>
  <key>CFBundleIconFile</key><string>Click2Read.icns</string>
  <key>CFBundleIdentifier</key><string>dev.click2read.setup</string>
  <key>CFBundleInfoDictionaryVersion</key><string>6.0</string>
  <key>CFBundleName</key><string>Instalar Click2Read</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>CFBundleShortVersionString</key><string>%s</string>
  <key>CFBundleVersion</key><string>%s</string>
  <key>LSMinimumSystemVersion</key><string>12.0</string>
  <key>NSHighResolutionCapable</key><true/>
</dict>
</plist>
`

const macReadme = `Click2Read para macOS (Apple Silicon arm64)
===========================================

OPCION 1 — Instalador visual:
  Abrí "Instalar Click2Read.app" (la primera vez: clic derecho -> Abrir).

OPCION 2 — Uso inmediato:
  Arrastrá "Click2Read.app" a tu carpeta Aplicaciones y abrila.
`
