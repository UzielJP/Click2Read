//go:build windows

package installer

import (
	"encoding/base64"
	"encoding/binary"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
	"syscall"
	"time"
	"unicode/utf16"
)

const (
	uninstallRegKey       = `HKCU\Software\Microsoft\Windows\CurrentVersion\Uninstall\Click2Read`
	legacyUninstallRegKey = `HKCU\Software\Microsoft\Windows\CurrentVersion\Uninstall\Fischglas`
)

// DefaultInstallDir devuelve la ruta estándar por usuario en Windows (sin admin/UAC).
func DefaultInstallDir() string {
	local := os.Getenv("LOCALAPPDATA")
	if local == "" {
		home, _ := os.UserHomeDir()
		local = filepath.Join(home, "AppData", "Local")
	}
	return filepath.Join(local, "Click2Read")
}

func runHidden(name string, args ...string) error {
	cmd := exec.Command(name, args...)
	cmd.SysProcAttr = &syscall.SysProcAttr{HideWindow: true}
	out, err := cmd.CombinedOutput()
	if err != nil {
		msg := strings.TrimSpace(string(out))
		if msg != "" {
			return fmt.Errorf("%w: %s", err, msg)
		}
		return err
	}
	return nil
}

func encodePowerShellUTF16LE(script string) string {
	u16 := utf16.Encode([]rune(script))
	raw := make([]byte, len(u16)*2)
	for i, v := range u16 {
		binary.LittleEndian.PutUint16(raw[i*2:], v)
	}
	return base64.StdEncoding.EncodeToString(raw)
}

func runHiddenPS(script string) error {
	return runHidden("powershell", "-NoProfile", "-ExecutionPolicy", "Bypass", "-EncodedCommand", encodePowerShellUTF16LE(script))
}

func psQuote(s string) string {
	return "'" + strings.ReplaceAll(s, "'", "''") + "'"
}

// StopRunningInDir cierra procesos previos de Click2Read (y sus alias previos
// suiso/fischglas) sin tocar nunca Click2Site ni prompt2site (IN-3).
func StopRunningInDir(dir string) {
	cleanDir := filepath.Clean(dir)
	stableBinDir := ""
	fischBinDir := ""
	suisoBinDir := ""
	if cfgDir, err := os.UserConfigDir(); err == nil && cfgDir != "" {
		stableBinDir = filepath.Join(cfgDir, "click2read", "bin")
		suisoBinDir = filepath.Join(cfgDir, "suiso", "bin")
		fischBinDir = filepath.Join(cfgDir, "fischglas", "bin")
	}
	script := fmt.Sprintf(`$d1 = %s
$d2 = %s
$d3 = %s
$d4 = %s
Get-Process -Name 'click2read-ui','suiso-ui' -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
Get-Process -Name 'click2read','suiso','fischglas' -ErrorAction SilentlyContinue | Where-Object {
  $_.Path -and (
    $_.Path.StartsWith($d1, [System.StringComparison]::OrdinalIgnoreCase) -or
    ($d2 -and $_.Path.StartsWith($d2, [System.StringComparison]::OrdinalIgnoreCase)) -or
    ($d3 -and $_.Path.StartsWith($d3, [System.StringComparison]::OrdinalIgnoreCase)) -or
    ($d4 -and $_.Path.StartsWith($d4, [System.StringComparison]::OrdinalIgnoreCase))
  )
} | Stop-Process -Force -ErrorAction SilentlyContinue`, psQuote(cleanDir), psQuote(stableBinDir), psQuote(suisoBinDir), psQuote(fischBinDir))
	_ = runHiddenPS(script)
	time.Sleep(450 * time.Millisecond)
	for _, bdir := range []string{stableBinDir, suisoBinDir, fischBinDir} {
		if bdir != "" {
			_ = os.Remove(filepath.Join(bdir, "click2read.exe"))
			_ = os.Remove(filepath.Join(bdir, "suiso.exe"))
			_ = os.Remove(filepath.Join(bdir, "fischglas.exe"))
			if olds, gerr := filepath.Glob(filepath.Join(bdir, "*.old*")); gerr == nil {
				for _, old := range olds {
					_ = os.Remove(old)
				}
			}
			_ = os.Remove(filepath.Join(filepath.Dir(bdir), "daemon.json"))
		}
	}
}

// CreateShortcuts crea los accesos directos en Escritorio y Menú Inicio con el logo de Click2Read (IN-4).
func CreateShortcuts(targetDir string, opts Options) error {
	uiExe := filepath.Join(targetDir, "click2read-ui.exe")
	uninstExe := filepath.Join(targetDir, "click2read-uninstall.exe")
	icoPath := filepath.Join(targetDir, "icon.ico")
	icoLoc := icoPath + ",0"
	uninstIco := filepath.Join(targetDir, "uninstall-icon.ico")
	if _, err := os.Stat(uninstIco); err != nil {
		uninstIco = icoPath
	}
	uninstIcoLoc := uninstIco + ",0"

	var b strings.Builder
	b.WriteString("$ErrorActionPreference = 'Stop'\n")
	b.WriteString("$wsh = New-Object -ComObject WScript.Shell\n")

	if opts.StartMenu {
		startDir := filepath.Join(os.Getenv("APPDATA"), "Microsoft", "Windows", "Start Menu", "Programs", "Click2Read")
		b.WriteString(fmt.Sprintf("New-Item -ItemType Directory -Force -Path %s | Out-Null\n", psQuote(startDir)))
		b.WriteString(fmt.Sprintf(`$s1 = $wsh.CreateShortcut(%s)
$s1.TargetPath = %s
$s1.WorkingDirectory = %s
$s1.IconLocation = %s
$s1.Description = 'Click2Read — Explorador y lector universal offline'
$s1.Save()
`, psQuote(filepath.Join(startDir, "Click2Read.lnk")), psQuote(uiExe), psQuote(targetDir), psQuote(icoLoc)))

		b.WriteString(fmt.Sprintf(`$s2 = $wsh.CreateShortcut(%s)
$s2.TargetPath = %s
$s2.WorkingDirectory = %s
$s2.IconLocation = %s
$s2.Description = 'Desinstalar Click2Read'
$s2.Save()
`, psQuote(filepath.Join(startDir, "Desinstalar Click2Read.lnk")), psQuote(uninstExe), psQuote(targetDir), psQuote(uninstIcoLoc)))
	}

	if opts.DesktopShortcut {
		b.WriteString(fmt.Sprintf(`$desk = [Environment]::GetFolderPath('Desktop')
$sd = $wsh.CreateShortcut((Join-Path $desk 'Click2Read.lnk'))
$sd.TargetPath = %s
$sd.WorkingDirectory = %s
$sd.IconLocation = %s
$sd.Description = 'Click2Read — Explorador y lector universal offline'
$sd.Save()
`, psQuote(uiExe), psQuote(targetDir), psQuote(icoLoc)))
	}

	if !opts.StartMenu && !opts.DesktopShortcut {
		return nil
	}
	// Refrescar la caché de íconos del Explorador de Windows para mostrar el logo de inmediato.
	b.WriteString(`try {
  Add-Type -Namespace Click2ReadShell -Name Native -MemberDefinition '[DllImport("shell32.dll")] public static extern void SHChangeNotify(int wEventId, uint uFlags, IntPtr dwItem1, IntPtr dwItem2);' -ErrorAction SilentlyContinue
  [Click2ReadShell.Native]::SHChangeNotify(0x08000000, 0x0000, [IntPtr]::Zero, [IntPtr]::Zero)
} catch {}
`)
	return runHiddenPS(b.String())
}

// AddToUserPath agrega targetDir al PATH de usuario sin duplicarlo ni generar ';' inicial.
func AddToUserPath(targetDir string) error {
	script := fmt.Sprintf(`$dir = %s
$cur = [Environment]::GetEnvironmentVariable('Path', [EnvironmentVariableTarget]::User)
if ($cur -notlike "*$dir*") {
  $next = if ([string]::IsNullOrWhiteSpace($cur)) { $dir } else { "$($cur.TrimEnd(';'));$dir" }
  [Environment]::SetEnvironmentVariable('Path', $next, [EnvironmentVariableTarget]::User)
}`, psQuote(targetDir))
	return runHiddenPS(script)
}

// RegisterUninstall registra Click2Read en "Aplicaciones instaladas" de Windows (HKCU, sin admin) (IN-4).
func RegisterUninstall(targetDir, version string, sizeKB int) error {
	uninstExe := filepath.Join(targetDir, "click2read-uninstall.exe")
	icoPath := filepath.Join(targetDir, "icon.ico")
	entries := [][]string{
		{"add", uninstallRegKey, "/v", "DisplayName", "/t", "REG_SZ", "/d", "Click2Read", "/f"},
		{"add", uninstallRegKey, "/v", "DisplayVersion", "/t", "REG_SZ", "/d", version, "/f"},
		{"add", uninstallRegKey, "/v", "Publisher", "/t", "REG_SZ", "/d", "Click2Read", "/f"},
		{"add", uninstallRegKey, "/v", "InstallLocation", "/t", "REG_SZ", "/d", targetDir, "/f"},
		{"add", uninstallRegKey, "/v", "DisplayIcon", "/t", "REG_SZ", "/d", icoPath + ",0", "/f"},
		{"add", uninstallRegKey, "/v", "UninstallString", "/t", "REG_SZ", "/d", `"` + uninstExe + `"`, "/f"},
		{"add", uninstallRegKey, "/v", "EstimatedSize", "/t", "REG_DWORD", "/d", strconv.Itoa(sizeKB), "/f"},
		{"add", uninstallRegKey, "/v", "NoModify", "/t", "REG_DWORD", "/d", "1", "/f"},
		{"add", uninstallRegKey, "/v", "NoRepair", "/t", "REG_DWORD", "/d", "1", "/f"},
	}
	_ = runHidden("reg.exe", "delete", legacyUninstallRegKey, "/f")
	for _, args := range entries {
		if err := runHidden("reg.exe", args...); err != nil {
			return err
		}
	}
	return nil
}

// RunPostInstallEngine ejecuta un comando opcional del motor recién instalado sin abrir consola.
func RunPostInstallEngine(targetDir string, args ...string) error {
	engine := filepath.Join(targetDir, "click2read.exe")
	return runHidden(engine, args...)
}

// LaunchInstalledApp inicia la aplicación de escritorio recién instalada.
func LaunchInstalledApp(targetDir string, openGuide bool) error {
	uiExe := filepath.Join(targetDir, "click2read-ui.exe")
	var args []string
	if openGuide {
		args = append(args, "-guide")
	}
	cmd := exec.Command(uiExe, args...)
	cmd.Dir = targetDir
	return cmd.Start()
}

// RunUninstall desinstala Click2Read limpiamente en Windows sin tocar jamás las carpetas del usuario ni Click2Site (IN-5).
func RunUninstall(targetDir string, removeUserData bool, skipOS bool) error {
	if targetDir == "" {
		targetDir = DefaultInstallDir()
	}
	engine := filepath.Join(targetDir, "click2read.exe")
	if _, err := os.Stat(engine); err == nil && !skipOS {
		_ = runHidden(engine, "stop", "--all")
		_ = runHidden(engine, "autostart", "off")
	}
	if !skipOS {
		StopRunningInDir(targetDir)
		// Quitar accesos directos de Click2Read (sin tocar Click2Site)
		_ = os.RemoveAll(filepath.Join(os.Getenv("APPDATA"), "Microsoft", "Windows", "Start Menu", "Programs", "Click2Read"))
		_ = os.Remove(filepath.Join(os.Getenv("APPDATA"), "Microsoft", "Windows", "Start Menu", "Programs", "Click2Read.lnk"))
		_ = runHiddenPS(`$desk = [Environment]::GetFolderPath('Desktop'); Remove-Item -Force -ErrorAction SilentlyContinue (Join-Path $desk 'Click2Read.lnk')`)
		// Quitar clave de "Aplicaciones instaladas" y asociaciones HKCU de "Abrir con"
		_ = UnregisterOpenWith(targetDir)
		_ = runHidden("reg.exe", "delete", uninstallRegKey, "/f")
		_ = runHidden("reg.exe", "delete", legacyUninstallRegKey, "/f")
		// Quitar del PATH de usuario si estaba
		_ = runHiddenPS(fmt.Sprintf(`$dir = %s
$cur = [Environment]::GetEnvironmentVariable('Path', [EnvironmentVariableTarget]::User)
if ($cur -and ($cur -like "*$dir*")) {
  $parts = $cur -split ';' | Where-Object { $_ -and (-not $_.Equals($dir, [System.StringComparison]::OrdinalIgnoreCase)) }
  [Environment]::SetEnvironmentVariable('Path', ($parts -join ';'), [EnvironmentVariableTarget]::User)
}`, psQuote(targetDir)))
		if removeUserData {
			cfgDir, err := os.UserConfigDir()
			if err == nil && cfgDir != "" {
				_ = os.RemoveAll(filepath.Join(cfgDir, "click2read"))
			}
		}
		// Borrar lo que se pueda ahora y programar limpieza segura sin cmd.exe /c.
		cleanDir := filepath.Clean(targetDir)
		if err := validateInstallDir(cleanDir); err == nil {
			psScript := `Start-Sleep -Seconds 2; $d = [Environment]::GetEnvironmentVariable('CLICK2READ_UNINSTALL_DIR'); if ($d -and (Test-Path -LiteralPath $d)) { Remove-Item -LiteralPath $d -Recurse -Force -ErrorAction SilentlyContinue }`
			encoded := encodeUTF16LEBase64(psScript)
			cmd := exec.Command("powershell.exe", "-NoProfile", "-NonInteractive", "-WindowStyle", "Hidden", "-EncodedCommand", encoded)
			cmd.Env = append(os.Environ(), "CLICK2READ_UNINSTALL_DIR="+cleanDir)
			cmd.SysProcAttr = &syscall.SysProcAttr{HideWindow: true}
			_ = cmd.Start()
		}
		return nil
	}
	return os.RemoveAll(targetDir)
}

func validateInstallDir(dir string) error {
	if strings.TrimSpace(dir) == "" {
		return fmt.Errorf("ruta de instalación vacía")
	}
	if strings.ContainsAny(dir, "\"&|%^;`\r\n\x00$") {
		return fmt.Errorf("ruta de instalación contiene caracteres no permitidos")
	}
	return nil
}

func encodeUTF16LEBase64(s string) string {
	u := utf16.Encode([]rune(s))
	buf := make([]byte, len(u)*2)
	for i, v := range u {
		binary.LittleEndian.PutUint16(buf[i*2:], v)
	}
	return base64.StdEncoding.EncodeToString(buf)
}
