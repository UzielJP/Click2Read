package scanner

import (
	"bufio"
	"bytes"
	"io"
	"io/fs"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strings"
	"sync"
)

// Finding es un hallazgo del escáner de secretos (siempre con el valor oculto).
type Finding struct {
	File    string `json:"file"`
	Pattern string `json:"pattern"`
	Line    int    `json:"line,omitempty"`
	Snippet string `json:"snippet,omitempty"`
}

// ScanResult agrupa los hallazgos del escáner y los archivos que no pudieron
// revisarse (por ejemplo, binarios).
type ScanResult struct {
	Findings   []Finding `json:"findings,omitempty"`
	Unreviewed []string  `json:"unreviewed,omitempty"`
}

const (
	DefaultMaxFileSize int64 = 64 << 20
	sniffBytes               = 8192
	chunkMaxSize             = 256 * 1024
	chunkOverlap             = 256
	redactedMark             = "[OCULTO]"
)

type rule struct {
	name string
	re   *regexp.Regexp
}

// tokenRules detectan formatos de credenciales conocidos sin depender del
// nombre de variable.
var tokenRules = []rule{
	{"clave privada PEM", regexp.MustCompile(`-----BEGIN [A-Z0-9 ]*PRIVATE KEY(?: BLOCK)?-----`)},
	{"clave privada PuTTY", regexp.MustCompile(`PuTTY-User-Key-File-[23]:`)},
	{"clave de acceso AWS", regexp.MustCompile(`\b(?:AKIA|ASIA)[0-9A-Z]{16}\b`)},
	{"token de GitHub", regexp.MustCompile(`\b(?:github_pat_[A-Za-z0-9_]{22,}|gh[pousr]_[A-Za-z0-9]{36,})`)},
	{"clave de OpenAI", regexp.MustCompile(`\bsk-(?:proj-)?[A-Za-z0-9_-]{20,}`)},
	{"clave de Anthropic", regexp.MustCompile(`\bsk-ant-[A-Za-z0-9_-]{20,}`)},
	{"clave de API de Google", regexp.MustCompile(`\bAIza[0-9A-Za-z_-]{35,}`)},
	{"clave live de Stripe", regexp.MustCompile(`\bsk_live_[0-9a-zA-Z]{24,}`)},
	{"token de Slack", regexp.MustCompile(`\bxox[baprs]-[0-9A-Za-z-]{10,}`)},
	{"token de Supabase", regexp.MustCompile(`\bsbp_[0-9a-f]{40}\b`)},
	{"token de Netlify", regexp.MustCompile(`\bnfp_[A-Za-z0-9_-]{24,}\b`)},
	{"token de Vercel", regexp.MustCompile(`\bvcp_[A-Za-z0-9_-]{24,}\b`)},
	{"token JWT", regexp.MustCompile(`\beyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b`)},
	{"URI de base de datos con credenciales", regexp.MustCompile(`(?i)\b(?:postgres(?:ql)?|mysql|mariadb|mongodb(?:\+srv)?|rediss?)://[^/\s:@]+:[^/\s@]+@[^\s]+`)},
}

// assignRe detecta asignaciones de secretos incluyendo nombres con prefijo
// (DB_PASSWORD, client_secret) y claves entre comillas en JSON o YAML.
// Grupos: 1=prefijo(clave+sep), 2=valor entre "", 3=valor entre ”, 4=valor sin comillas.
var assignRe = regexp.MustCompile(
	`(?i)(?:^|[\s,{(\[;])(["']?[A-Za-z0-9_.-]*(?:api[_-]?key|apikey|access[_-]?key|secret[_-]?key|private[_-]?key|signing[_-]?key|secret|password|passwd|token)["']?[ \t]*[:=][ \t]*)(?:"([^"\r\n\t ]{8,})"|'([^'\r\n\t ]{8,})'|([^\s"'` + "`" + `,;}\])#(]{8,}))`,
)

// bearerRe detecta cabeceras o valores `Bearer <token>` (frecuentes en colecciones Postman/OpenAPI, PL-12).
var bearerRe = regexp.MustCompile(`(?i)\b(Bearer[ \t]+)([A-Za-z0-9._~+/=-]{16,})`)

// kvSecretKeyRe y kvSecretValRe detectan pares {"key": "token|Authorization|apikey|...", "value": "..."} en JSON (p. ej. Postman, PL-12).
var (
	kvSecretKeyRe = regexp.MustCompile(`(?i)"key"\s*:\s*"[^"]*(?:authorization|x-api-key|api[_-]?key|apikey|token|secret|password)[^"]*"`)
	kvSecretValRe = regexp.MustCompile(`"value"\s*:\s*"([^"\r\n]{8,})"`)
)

// ScanDir busca secretos en los archivos de texto bajo root.
func ScanDir(root string, maxFileSize int64) ([]Finding, error) {
	res, err := ScanDirDetailed(root, maxFileSize)
	return res.Findings, err
}

// ScanFilePath escanea un archivo individual aplicando exactamente las mismas
// reglas que ScanDir (reutilizado por el generador del índice de búsqueda AG-2).
func ScanFilePath(path, rel string) ([]Finding, bool, error) {
	return scanFilePath(path, rel)
}

// ScanDirDetailed escanea todos los archivos de texto bajo root (incluso > 1 MiB)
// en paralelo con caché por (ruta, tamaño, mtime) y devuelve los hallazgos
// ordenados (con valores ocultos) y los binarios/no revisables en Unreviewed.
func ScanDirDetailed(root string, maxFileSize int64) (ScanResult, error) {
	if maxFileSize <= 0 {
		maxFileSize = DefaultMaxFileSize
	}
	type scanJob struct {
		path string
		rel  string
		info fs.FileInfo
	}
	var jobs []scanJob
	var res ScanResult
	err := filepath.WalkDir(root, func(p string, d fs.DirEntry, err error) error {
		if err != nil {
			return err
		}
		if d.IsDir() {
			return nil
		}
		if d.Type()&fs.ModeSymlink != 0 || !d.Type().IsRegular() {
			return nil
		}
		rel, err := filepath.Rel(root, p)
		if err != nil {
			rel = p
		}
		relSlash := filepath.ToSlash(rel)

		info, err := d.Info()
		if err != nil {
			return err
		}
		if info.Size() > maxFileSize {
			res.Unreviewed = append(res.Unreviewed, relSlash)
			return nil
		}
		jobs = append(jobs, scanJob{path: p, rel: relSlash, info: info})
		return nil
	})
	if err != nil {
		return res, err
	}
	if len(jobs) > 0 {
		nw := workerLimit()
		if nw > len(jobs) {
			nw = len(jobs)
		}
		ch := make(chan scanJob, len(jobs))
		for _, j := range jobs {
			ch <- j
		}
		close(ch)
		var (
			wg       sync.WaitGroup
			mu       sync.Mutex
			firstErr error
		)
		wg.Add(nw)
		for w := 0; w < nw; w++ {
			go func() {
				defer wg.Done()
				var localFindings []Finding
				var localUnrev []string
				for j := range ch {
					k := makeCacheKey(j.path, j.info.Size(), j.info.ModTime().UnixNano())
					if cf, cu, ok := getCachedScan(k); ok {
						if cu {
							localUnrev = append(localUnrev, j.rel)
						} else {
							for i := range cf {
								cf[i].File = j.rel
							}
							localFindings = append(localFindings, cf...)
						}
						continue
					}
					findings, unreviewed, sErr := scanFilePath(j.path, j.rel)
					if sErr != nil {
						mu.Lock()
						if firstErr == nil {
							firstErr = sErr
						}
						mu.Unlock()
						return
					}
					putCachedScan(k, findings, unreviewed)
					if unreviewed {
						localUnrev = append(localUnrev, j.rel)
					} else {
						localFindings = append(localFindings, findings...)
					}
				}
				mu.Lock()
				res.Findings = append(res.Findings, localFindings...)
				res.Unreviewed = append(res.Unreviewed, localUnrev...)
				mu.Unlock()
			}()
		}
		wg.Wait()
		if firstErr != nil {
			return res, firstErr
		}
	}
	sort.Slice(res.Findings, func(i, j int) bool {
		if res.Findings[i].File != res.Findings[j].File {
			return res.Findings[i].File < res.Findings[j].File
		}
		return res.Findings[i].Line < res.Findings[j].Line
	})
	sort.Strings(res.Unreviewed)
	return res, nil
}

func scanFilePath(path, rel string) ([]Finding, bool, error) {
	f, err := os.Open(path)
	if err != nil {
		return nil, false, err
	}
	defer f.Close()

	sniff := make([]byte, sniffBytes)
	n, err := f.Read(sniff)
	if err != nil && err != io.EOF {
		return nil, false, err
	}
	sniff = sniff[:n]
	base := filepath.Base(rel)
	lowerBase := strings.ToLower(base)
	isEnvFile := strings.HasPrefix(lowerBase, ".env")
	sensitiveKeyExts := map[string]bool{
		".pfx": true, ".p12": true, ".kdbx": true, ".jks": true,
		".ppk": true, ".pem": true, ".key": true,
	}
	if sensitiveKeyExts[strings.ToLower(filepath.Ext(lowerBase))] {
		return []Finding{{File: rel, Pattern: "archivo sensible de claves/certificados"}}, false, nil
	}
	isUTF16LE := len(sniff) >= 2 && sniff[0] == 0xFF && sniff[1] == 0xFE
	isUTF16BE := len(sniff) >= 2 && sniff[0] == 0xFE && sniff[1] == 0xFF
	if !isUTF16LE && !isUTF16BE && bytes.IndexByte(sniff, 0) >= 0 {
		// Archivos .env guardados en UTF-16 en Windows contienen bytes NUL: nunca omitirlos sin marcar hallazgo.
		if isEnvFile {
			return []Finding{{File: rel, Pattern: "archivo .env"}}, false, nil
		}
		return nil, true, nil // binario: sin revisar
	}
	if isUTF16LE || isUTF16BE {
		// Decodificar UTF-16 completo (hasta 1 MiB) para escanear líneas normalmente (M-11).
		if _, serr := f.Seek(0, io.SeekStart); serr == nil {
			if raw, rerr := io.ReadAll(io.LimitReader(f, 1<<20)); rerr == nil {
				var out []Finding
				if isEnvFile {
					out = append(out, Finding{File: rel, Pattern: "archivo .env"})
				}
				decoded := decodeUTF16BOM(raw, isUTF16BE)
				out = append(out, scanTextLines(decoded, rel)...)
				return out, false, nil
			}
		}
	}

	var out []Finding
	if isEnvFile {
		out = append(out, Finding{File: rel, Pattern: "archivo .env"})
	}

	r := bufio.NewReaderSize(io.MultiReader(bytes.NewReader(sniff), f), 64*1024)
	lineNum := 1
	foundOnLine := false
	pendingKVLines := 0
	var lineBuf []byte

	for {
		frag, readErr := r.ReadSlice('\n')
		if len(frag) > 0 {
			lineBuf = append(lineBuf, frag...)
		}

		if readErr == bufio.ErrBufferFull {
			if len(lineBuf) >= chunkMaxSize {
				if !foundOnLine {
					if fnd, ok := scanLine(rel, lineNum, lineBuf); ok {
						out = append(out, fnd)
						foundOnLine = true
					}
				}
				// Conservar solapamiento al final del chunk para no partir secretos.
				if len(lineBuf) > chunkOverlap {
					lineBuf = append(lineBuf[:0], lineBuf[len(lineBuf)-chunkOverlap:]...)
				}
			}
			continue
		}

		if len(lineBuf) > 0 && !foundOnLine {
			if fnd, ok := scanLine(rel, lineNum, lineBuf); ok {
				out = append(out, fnd)
				foundOnLine = true
			}
		}
		if len(lineBuf) > 0 {
			if kvSecretKeyRe.Match(lineBuf) {
				pendingKVLines = 3
			}
			if !foundOnLine && pendingKVLines > 0 {
				if fnd, ok := scanKVValueLine(rel, lineNum, lineBuf); ok {
					out = append(out, fnd)
					pendingKVLines = 0
				}
			}
			if pendingKVLines > 0 && !kvSecretKeyRe.Match(lineBuf) {
				pendingKVLines--
			}
		}

		lineBuf = lineBuf[:0]
		foundOnLine = false
		if readErr == io.EOF {
			break
		}
		if readErr != nil {
			return out, false, readErr
		}
		lineNum++
	}

	return out, false, nil
}

func scanLine(rel string, lineNum int, line []byte) (Finding, bool) {
	trimmed := bytes.TrimRight(line, "\r\n")
	for _, r := range tokenRules {
		if r.re.FindIndex(trimmed) != nil {
			return Finding{
				File:    rel,
				Pattern: r.name,
				Line:    lineNum,
				Snippet: redactSnippet(trimmed),
			}, true
		}
	}
	if hasBearerToken(trimmed) {
		return Finding{
			File:    rel,
			Pattern: "token Bearer",
			Line:    lineNum,
			Snippet: redactSnippet(trimmed),
		}, true
	}
	if hasSecretAssignment(trimmed) {
		return Finding{
			File:    rel,
			Pattern: "asignación de secreto",
			Line:    lineNum,
			Snippet: redactSnippet(trimmed),
		}, true
	}
	return Finding{}, false
}

func hasBearerToken(line []byte) bool {
	matches := bearerRe.FindAllSubmatchIndex(line, -1)
	for _, m := range matches {
		if m[4] >= 0 && m[5] >= 0 {
			val := string(line[m[4]:m[5]])
			if !isFalsePositiveValue(val, true) {
				return true
			}
		}
	}
	return false
}

func scanKVValueLine(rel string, lineNum int, line []byte) (Finding, bool) {
	trimmed := bytes.TrimRight(line, "\r\n")
	m := kvSecretValRe.FindSubmatchIndex(trimmed)
	if len(m) < 4 {
		return Finding{}, false
	}
	rawVal := string(trimmed[m[2]:m[3]])
	checkVal := strings.TrimSpace(rawVal)
	low := strings.ToLower(checkVal)
	for _, p := range []string{"bearer ", "basic ", "token "} {
		if strings.HasPrefix(low, p) {
			checkVal = strings.TrimSpace(checkVal[len(p):])
			break
		}
	}
	if isFalsePositiveValue(checkVal, true) {
		return Finding{}, false
	}
	redacted := make([]byte, 0, len(trimmed))
	redacted = append(redacted, trimmed[:m[2]]...)
	redacted = append(redacted, redactedMark...)
	redacted = append(redacted, trimmed[m[3]:]...)
	return Finding{
		File:    rel,
		Pattern: "token de ejemplo en colección/JSON",
		Line:    lineNum,
		Snippet: strings.TrimSpace(string(redacted)),
	}, true
}

func hasSecretAssignment(line []byte) bool {
	matches := assignRe.FindAllSubmatchIndex(line, -1)
	for _, m := range matches {
		if isRealAssignmentMatch(line, m) {
			return true
		}
	}
	return false
}

// isRealAssignmentMatch valida que un match de assignRe no sea una llamada a
// función ni un placeholder o falso positivo común.
func isRealAssignmentMatch(line []byte, m []int) bool {
	var val string
	quoted := false
	switch {
	case m[4] >= 0 && m[5] >= 0:
		val = string(line[m[4]:m[5]])
		quoted = true
	case m[6] >= 0 && m[7] >= 0:
		val = string(line[m[6]:m[7]])
		quoted = true
	case m[8] >= 0 && m[9] >= 0:
		val = string(line[m[8]:m[9]])
		// Si inmediatamente después viene '(', es una llamada a función (ej. getPassword()).
		if m[9] < len(line) && line[m[9]] == '(' {
			return false
		}
	default:
		return false
	}
	return !isFalsePositiveValue(val, quoted)
}

func isFalsePositiveValue(val string, quoted bool) bool {
	v := strings.TrimSpace(val)
	if len(v) < 8 {
		return true
	}
	if allSameRune(v) {
		return true
	}
	lv := strings.ToLower(v)

	switch lv {
	case "undefined", "function", "required", "optional", "disabled", "readonly",
		"password", "passwd", "secret", "apikey", "api_key", "api-key", "token",
		"changeme", "change_me", "change-me", "placeholder", "redacted",
		"[oculto]", "[redacted]":
		return true
	}

	// Referencias de entorno o plantillas.
	if strings.HasPrefix(v, "$") || strings.Contains(v, "${") || strings.Contains(v, "{{") {
		return true
	}
	if strings.HasPrefix(v, "<") && strings.HasSuffix(v, ">") {
		return true
	}

	// URLs simples sin credenciales embebidas (user:pass@host).
	if (strings.HasPrefix(lv, "http://") || strings.HasPrefix(lv, "https://")) && !strings.Contains(lv, "@") {
		return true
	}

	// Expresiones de código sin comillas (variables de entorno, DOM, objetos, literales contenedor).
	if !quoted {
		if strings.HasPrefix(v, "{") || strings.HasPrefix(v, "[") {
			return true
		}
		for _, prefix := range []string{
			"process.env.", "import.meta.env.", "os.environ", "env.",
			"this.", "self.", "props.", "state.", "config.",
			"req.", "ctx.", "form.", "window.", "document.",
			"localstorage.", "sessionstorage.",
		} {
			if strings.HasPrefix(lv, prefix) {
				return true
			}
		}
		if isJSPropertyAccess(lv) || isJSCodeExpression(v) {
			return true
		}
	}

	// Placeholders frecuentes en documentación y ejemplos.
	for _, prefix := range []string{
		"your_", "your-", "example_", "example-", "sample_", "sample-",
		"dummy_", "dummy-", "fake_", "fake-", "replace_me", "replace-me", "todo_", "todo-",
	} {
		if strings.HasPrefix(lv, prefix) {
			return true
		}
	}
	if strings.Contains(lv, "placeholder") || strings.Contains(lv, "changeme") {
		return true
	}

	return false
}

var (
	jsPropAccessRe   = regexp.MustCompile(`^[a-z_$][a-z0-9_$]{0,15}(?:\.[a-z_$][a-z0-9_$]*)*\.(?:_?(?:password|passwd|secret|token|apikey|api_key|accesskey|access_key|secretkey|secret_key|privatekey|private_key|signingkey|signing_key))$`)
	jsIdentRe        = regexp.MustCompile(`^[A-Za-z_$][A-Za-z0-9_$]{0,20}$`)
	jsDottedMemberRe = regexp.MustCompile(`^[A-Za-z_$][A-Za-z0-9_$]{0,20}(?:\.[A-Za-z_$][A-Za-z_$]*)+$`)
	jsLogicSplitRe   = regexp.MustCompile(`\?\?|\|\||&&`)
)

func isJSCodeExpression(v string) bool {
	cleaned := strings.TrimSuffix(strings.TrimSuffix(v, "||"), "&&")
	if jsDottedMemberRe.MatchString(cleaned) {
		return true
	}
	if strings.Contains(cleaned, "??") || strings.Contains(cleaned, "||") || strings.Contains(cleaned, "&&") {
		parts := jsLogicSplitRe.Split(cleaned, -1)
		if len(parts) < 2 {
			return false
		}
		hasDotted := false
		for _, p := range parts {
			p = strings.TrimSpace(p)
			if p == "" {
				continue
			}
			if jsDottedMemberRe.MatchString(p) {
				hasDotted = true
			} else if !jsIdentRe.MatchString(p) {
				return false
			}
		}
		return hasDotted
	}
	return false
}

func isJSPropertyAccess(lv string) bool {
	cleaned := strings.TrimSuffix(strings.TrimSuffix(lv, "||"), "&&")
	return jsPropAccessRe.MatchString(cleaned)
}

func allSameRune(s string) bool {
	var first rune
	for i, r := range s {
		if i == 0 {
			first = r
			continue
		}
		if r != first {
			return false
		}
	}
	return true
}

// redactSnippet oculta TODOS los secretos presentes en la línea (tanto tokens
// conocidos como valores asignados) y recorta un fragmento legible alrededor
// del marcador [OCULTO].
func redactSnippet(line []byte) string {
	// 1. Ocultar todos los tokens conocidos.
	redacted := make([]byte, len(line))
	copy(redacted, line)
	for _, r := range tokenRules {
		redacted = r.re.ReplaceAll(redacted, []byte(redactedMark))
	}
	redacted = bearerRe.ReplaceAllFunc(redacted, func(match []byte) []byte {
		sub := bearerRe.FindSubmatchIndex(match)
		if len(sub) >= 6 && !isFalsePositiveValue(string(match[sub[4]:sub[5]]), true) {
			out := make([]byte, 0, sub[4]+len(redactedMark))
			out = append(out, match[:sub[4]]...)
			out = append(out, redactedMark...)
			return out
		}
		return match
	})

	// 2. Ocultar todos los valores de asignaciones reales manteniendo clave/separador.
	matches := assignRe.FindAllSubmatchIndex(redacted, -1)
	if len(matches) > 0 {
		var b strings.Builder
		last := 0
		for _, m := range matches {
			if !isRealAssignmentMatch(redacted, m) {
				continue
			}
			var valStart, valEnd int
			switch {
			case m[4] >= 0 && m[5] >= 0:
				valStart, valEnd = m[4], m[5]
			case m[6] >= 0 && m[7] >= 0:
				valStart, valEnd = m[6], m[7]
			case m[8] >= 0 && m[9] >= 0:
				valStart, valEnd = m[8], m[9]
			default:
				continue
			}
			if valStart < last {
				continue
			}
			b.Write(redacted[last:valStart])
			b.WriteString(redactedMark)
			last = valEnd
		}
		b.Write(redacted[last:])
		redacted = []byte(b.String())
	}

	s := strings.TrimSpace(string(redacted))
	runes := []rune(s)
	const maxRunes = 80
	if len(runes) <= maxRunes {
		return s
	}

	// En líneas muy largas (p. ej. JS minificado), centrar el fragmento en [OCULTO].
	idx := strings.Index(s, redactedMark)
	if idx < 0 {
		return string(runes[:maxRunes]) + "…"
	}
	runeIdx := len([]rune(s[:idx]))
	start := runeIdx - 25
	if start < 0 {
		start = 0
	}
	end := start + maxRunes
	if end > len(runes) {
		end = len(runes)
		start = end - maxRunes
		if start < 0 {
			start = 0
		}
	}
	prefix := ""
	suffix := ""
	if start > 0 {
		prefix = "…"
	}
	if end < len(runes) {
		suffix = "…"
	}
	return prefix + string(runes[start:end]) + suffix
}

func decodeUTF16BOM(raw []byte, bigEndian bool) string {
	if len(raw) >= 2 && ((raw[0] == 0xFF && raw[1] == 0xFE) || (raw[0] == 0xFE && raw[1] == 0xFF)) {
		raw = raw[2:]
	}
	u16 := make([]uint16, 0, len(raw)/2)
	for i := 0; i+1 < len(raw); i += 2 {
		if bigEndian {
			u16 = append(u16, uint16(raw[i])<<8|uint16(raw[i+1]))
		} else {
			u16 = append(u16, uint16(raw[i])|uint16(raw[i+1])<<8)
		}
	}
	var b strings.Builder
	for i := 0; i < len(u16); i++ {
		r := rune(u16[i])
		if r >= 0xD800 && r <= 0xDBFF && i+1 < len(u16) && u16[i+1] >= 0xDC00 && u16[i+1] <= 0xDFFF {
			r = 0x10000 + ((r-0xD800)<<10 | (rune(u16[i+1]) - 0xDC00))
			i++
		}
		b.WriteRune(r)
	}
	return b.String()
}

func scanTextLines(text, rel string) []Finding {
	var out []Finding
	lines := strings.Split(text, "\n")
	pendingKVLines := 0
	for i, line := range lines {
		lineBytes := []byte(line)
		if fnd, ok := scanLine(rel, i+1, lineBytes); ok {
			out = append(out, fnd)
			continue
		}
		if kvSecretKeyRe.Match(lineBytes) {
			pendingKVLines = 3
		}
		if pendingKVLines > 0 {
			if fnd, ok := scanKVValueLine(rel, i+1, lineBytes); ok {
				out = append(out, fnd)
				pendingKVLines = 0
			} else if !kvSecretKeyRe.Match(lineBytes) {
				pendingKVLines--
			}
		}
	}
	return out
}
