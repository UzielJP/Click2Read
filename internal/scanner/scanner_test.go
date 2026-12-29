package scanner

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestScanPatterns(t *testing.T) {
	cases := []struct {
		content string
		pattern string
	}{
		{"sk" + "-abcdefghijklmnopqrstuvwx", "clave de OpenAI"},
		{"sk" + "-proj-abcdefghijklmnopqrstuvwx", "clave de OpenAI"},
		{"AKIA" + "IOSFODNN7EXAMPLE", "clave de acceso AWS"},
		{"ghp" + "_abcdefghijklmnopqrstuvwxyzABCDEFGHIJK", "token de GitHub"},
		{"github_pat" + "_abcdefghijklmnopqrstuvwxyz123456", "token de GitHub"},
		{"AIza" + "SyA-1234567890abcdefghijklmnopqrstuv", "clave de API de Google"},
		{"-----BEGIN " + "OPENSSH PRIVATE KEY-----", "clave privada PEM"},
		{"-----BEGIN " + "PGP PRIVATE KEY BLOCK-----", "clave privada PEM"},
		{"xoxb" + "-123456789012-abcdefghijklmnop", "token de Slack"},
		{"sk_live" + "_abcdefghijklmnopqrstuvwxyz", "clave live de Stripe"},
		{`api_key = "abcdefghijkl"`, "asignación de secreto"},
	}
	for _, tc := range cases {
		dir := t.TempDir()
		if err := os.WriteFile(filepath.Join(dir, "app.js"), []byte(tc.content), 0o644); err != nil {
			t.Fatal(err)
		}
		findings, err := ScanDir(dir, 0)
		if err != nil {
			t.Fatal(err)
		}
		found := false
		for _, f := range findings {
			if f.Pattern == tc.pattern {
				found = true
			}
		}
		if !found {
			t.Errorf("contenido %q: no se detectó %q (findings=%v)", tc.content, tc.pattern, findings)
		}
	}
}

func TestScanSkipsBinary(t *testing.T) {
	dir := t.TempDir()
	// "sk-" dentro de un archivo con bytes NUL es binario: se saltea.
	if err := os.WriteFile(filepath.Join(dir, "x.bin"), []byte{0x00, 0x01, 0x02, 0x00, 's', 'k', '-'}, 0o644); err != nil {
		t.Fatal(err)
	}
	findings, err := ScanDir(dir, 0)
	if err != nil {
		t.Fatal(err)
	}
	if len(findings) != 0 {
		t.Fatalf("binario escaneado: %v", findings)
	}
}

// TestScanEnvFile: ScanDir marca los .env aunque el pipeline de release
// nunca los copie (los excluye la regla de dotfiles antes de escanear).
func TestScanEnvFile(t *testing.T) {
	dir := t.TempDir()
	if err := os.WriteFile(filepath.Join(dir, ".env"), []byte("X=1"), 0o644); err != nil {
		t.Fatal(err)
	}
	findings, err := ScanDir(dir, 0)
	if err != nil {
		t.Fatal(err)
	}
	if len(findings) == 0 || findings[0].Pattern != "archivo .env" {
		t.Fatalf("findings = %v", findings)
	}
}

func TestScanCleanFile(t *testing.T) {
	dir := t.TempDir()
	if err := os.WriteFile(filepath.Join(dir, "index.html"), []byte("<h1>hola</h1>"), 0o644); err != nil {
		t.Fatal(err)
	}
	findings, err := ScanDir(dir, 0)
	if err != nil {
		t.Fatal(err)
	}
	if len(findings) != 0 {
		t.Fatalf("findings = %v", findings)
	}
}

// TestScanPrefixedAndQuotedSecrets reproduce el problema #2 (MS-2):
// nombres con prefijo (DB_PASSWORD, client_secret) y claves entre comillas en JSON/YAML.
func TestScanPrefixedAndQuotedSecrets(t *testing.T) {
	cases := []struct {
		name    string
		file    string
		content string
		secret  string
	}{
		{"env_db_password", "config.txt", "DB_PASSWORD=super_secret_pw_99\n", "super_secret_pw_99"},
		{"json_api_key", "config.json", `{"api_key": "live_key_987654321"}`, "live_key_987654321"},
		{"json_compact_secret", "config.json", `{"a":1,"client_secret":"cs_prod_123456789"}`, "cs_prod_123456789"},
		{"js_client_secret", "app.js", `const client_secret = "s3cr3t_value_456";`, "s3cr3t_value_456"},
		{"yaml_quoted", "config.yaml", "'db_password': 'yaml_secret_789'\n", "yaml_secret_789"},
		{"yaml_unquoted", "config.yml", "  auth_token: tok_yaml_12345678\n", "tok_yaml_12345678"},
		{"camel_case", "app.js", `const dbPassword = "camel_pass_12345";`, "camel_pass_12345"},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			dir := t.TempDir()
			if err := os.WriteFile(filepath.Join(dir, tc.file), []byte(tc.content), 0o644); err != nil {
				t.Fatal(err)
			}
			findings, err := ScanDir(dir, 0)
			if err != nil {
				t.Fatal(err)
			}
			if len(findings) == 0 {
				t.Fatalf("no se detectó el secreto en %s (%q)", tc.file, tc.content)
			}
			for _, f := range findings {
				if strings.Contains(f.Snippet, tc.secret) {
					t.Errorf("el hallazgo expuso el valor del secreto en Snippet: %+v", f)
				}
				if f.File == "" || f.Line == 0 || f.Pattern == "" {
					t.Errorf("hallazgo incompleto (falta archivo, línea o tipo): %+v", f)
				}
			}
		})
	}
}

// TestScanRedactsSecretValues reproduce el problema #3 (MS-2):
// ningún hallazgo debe exponer el secreto crudo, incluso con múltiples secretos en una línea.
func TestScanRedactsSecretValues(t *testing.T) {
	dir := t.TempDir()
	secret1 := "sk" + "-abcdefghijklmnopqrstuvwx"
	secret2 := "prod_db_pass_987654"
	content := "const a = \"" + secret1 + "\"; DB_PASSWORD=" + secret2 + "\n"
	if err := os.WriteFile(filepath.Join(dir, "leak.js"), []byte(content), 0o644); err != nil {
		t.Fatal(err)
	}
	findings, err := ScanDir(dir, 0)
	if err != nil {
		t.Fatal(err)
	}
	if len(findings) == 0 {
		t.Fatal("esperaba al menos un hallazgo")
	}
	for _, f := range findings {
		if strings.Contains(f.Snippet, secret1) || strings.Contains(f.Snippet, secret2) {
			t.Fatalf("Snippet filtró secreto: %q", f.Snippet)
		}
	}
}

// TestScanFalsePositivesAndTemplates verifica que casos comunes inofensivos y
// todos los archivos de las plantillas embebidas no generen falsos positivos.
func TestScanFalsePositivesAndTemplates(t *testing.T) {
	benign := []struct {
		name    string
		content string
	}{
		{"html_input", `<input type="password" name="password" placeholder="Enter your password">`},
		{"env_lookup", `const api_key = process.env.API_KEY; const db_password = os.Getenv("DB_PASSWORD");`},
		{"func_call", `const password = getPassword(); const token = localStorage.getItem("token");`},
		{"placeholders", "DB_PASSWORD=changeme\nAPI_KEY=\"YOUR_API_KEY_HERE\"\nclient_secret = \"${CLIENT_SECRET}\"\nsecret: \"********\"\ntoken: \"xxxxxxxxxxxx\"\n"},
		{"keywords", "const password = undefined;\nconst token = null;\nconst secret = \"password\";\n"},
		{"url_and_labels", "token_url: \"https://auth.example.com/oauth/token\"\npassword_placeholder: \"Ingresá tu clave\"\napi_key_header: \"X-Api-Key\"\n"},
		{"prose_sentence", `password: "Enter your account password here"`},
		{"minified_js_prop", `this._password=e.password;this.accessKey=e.accessKey||"";`},
		{"mermaid_result_token", `0,i instanceof kr&&(this.result.token=i.terminalType,this.result.occurrence=i.idx)`},
		{"mermaid_cancellation_token", `action:r,deferred:i,cancellationToken:n??Cr.CancellationToken.None};`},
		{"mermaid_token_object", `unqString:{rules:[],inclusive:!1},token:{rules:[],inclusive:!1},string:{rules:[48,49],inclusive:!1}`},
		{"soffice_uno_type", `XLibraryContainerPassword:instance.uno_Type_com$sun$star$script$XLibraryContainerPassword,XLibraryQueryExecutable:x`},
	}
	for _, tc := range benign {
		t.Run(tc.name, func(t *testing.T) {
			dir := t.TempDir()
			if err := os.WriteFile(filepath.Join(dir, "sample.txt"), []byte(tc.content), 0o644); err != nil {
				t.Fatal(err)
			}
			findings, err := ScanDir(dir, 0)
			if err != nil {
				t.Fatal(err)
			}
			if len(findings) != 0 {
				t.Errorf("falso positivo en %s: %+v", tc.name, findings)
			}
		})
	}
}

// TestScanLargeTextFileOver1MiB verifica que archivos de texto > 1 MiB se
// escanean igualmente y reportan la línea exacta con el valor oculto.
func TestScanLargeTextFileOver1MiB(t *testing.T) {
	dir := t.TempDir()
	// ~1.2 MiB de líneas de texto limpio + secreto al final.
	var b strings.Builder
	line := strings.Repeat("a", 1023) + "\n" // 1024 bytes por línea
	const cleanLines = 1200                  // 1.2 MiB
	for i := 0; i < cleanLines; i++ {
		b.WriteString(line)
	}
	secret := "super_large_file_secret_99"
	b.WriteString("DB_PASSWORD=" + secret + "\n")

	if err := os.WriteFile(filepath.Join(dir, "big.log"), []byte(b.String()), 0o644); err != nil {
		t.Fatal(err)
	}
	findings, err := ScanDir(dir, 0)
	if err != nil {
		t.Fatal(err)
	}
	if len(findings) != 1 {
		t.Fatalf("esperaba 1 hallazgo en archivo > 1 MiB, obtuvo %d (%+v)", len(findings), findings)
	}
	if findings[0].Line != cleanLines+1 {
		t.Errorf("Line = %d, esperaba %d", findings[0].Line, cleanLines+1)
	}
	if strings.Contains(findings[0].Snippet, secret) {
		t.Errorf("Snippet expuso el secreto: %q", findings[0].Snippet)
	}
}

// TestScanReportsBinariesAsUnreviewed verifica que los binarios no escaneables
// se listan como "unreviewed" en el resultado detallado.
func TestScanReportsBinariesAsUnreviewed(t *testing.T) {
	dir := t.TempDir()
	if err := os.WriteFile(filepath.Join(dir, "index.html"), []byte("<h1>ok</h1>"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dir, "game.wasm"), []byte{0x00, 'a', 's', 'm', 0x01, 0x00, 0x00, 0x00}, 0o644); err != nil {
		t.Fatal(err)
	}
	res, err := ScanDirDetailed(dir, 0)
	if err != nil {
		t.Fatal(err)
	}
	if len(res.Findings) != 0 {
		t.Fatalf("Findings = %+v, esperaba 0", res.Findings)
	}
	if len(res.Unreviewed) != 1 || res.Unreviewed[0] != "game.wasm" {
		t.Fatalf("Unreviewed = %v, esperaba [game.wasm]", res.Unreviewed)
	}
}

func TestScanMinifiedJSFalsePositiveGuardsKeepRealSecrets(t *testing.T) {
	positives := []struct {
		name    string
		content string
	}{
		{"quoted_dotted_string", `token: "i.terminalType"`},
		{"unquoted_dotted_digits", `DB_PASSWORD=prod.secret.987654`},
		{"unquoted_mid_braces", `DB_PASSWORD=my{sec[ret}99`},
	}
	for _, tc := range positives {
		t.Run(tc.name, func(t *testing.T) {
			dir := t.TempDir()
			if err := os.WriteFile(filepath.Join(dir, "app.js"), []byte(tc.content), 0o644); err != nil {
				t.Fatal(err)
			}
			findings, err := ScanDir(dir, 0)
			if err != nil {
				t.Fatal(err)
			}
			if len(findings) == 0 {
				t.Fatalf("debía detectar secreto en %s (%q)", tc.name, tc.content)
			}
		})
	}
}
