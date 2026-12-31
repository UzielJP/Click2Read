package explorer

import (
	"path/filepath"
	"strings"
)

// Order defines the on-disk byte codes. Bump filterVersion when changing groups.
// The final option in each category catches any remaining extensions.
type FormatChoice struct {
	ID    string `json:"id"`
	Label string `json:"label"`
	Hint  string `json:"hint"`
	Count int    `json:"count"`
}

var formatGroups = map[string][]FormatChoice{
	"docs": {
		{"word", "Word", "DOC DOCX ODT DOCM DOTX OTT", 0},
		{"excel", "Excel", "XLS XLSX ODS XLSM XLSB FODS NUMBERS", 0},
		{"ppt", "PowerPoint", "PPT PPTX ODP PPTM PPS PPSX POT POTX KEY", 0},
		{"txt", "TXT", "TXT", 0}, {"md", "Markdown", "MD MDX MARKDOWN MDOWN MKD RMD QMD", 0},
		{"other", "Otros documentos", "RTF XPS OXPS PAGES PUB ODG", 0}},
	"ebook": {{"epub", "EPUB", "EPUB", 0}, {"kindle", "Kindle", "MOBI AZW AZW3 KFX", 0}, {"comic", "Cómics", "CBZ CBR CB7", 0}, {"other", "Otros libros", "DJVU FB2", 0}},
	"code": {{"web", "Web", "HTML HTM XHTML XHT CSS SCSS LESS SASS STYL PCSS VUE SVELTE ASTRO MHTML", 0},
		{"data", "Datos", "JSON JSONL NDJSON JSONC JSON5 CSV TSV XML SQLITE SQLITE3 DB SQL", 0},
		{"config", "Configuración", "INI YAML YML TOML ENV CONF CFG PROPERTIES EDITORCONFIG GITIGNORE NPMRC LOCK", 0},
		{"other", "Otros", "LOG DIFF PATCH SRT VTT ASS SSA LRC M3U M3U8 NFO MMD MERMAID EXCALIDRAW RST ADOC ASCIIDOC BIB ORG SWF", 0},
		{"source", "Código fuente", "JS TS PY GO JAVA C CPP RS KT", 0}},
	"image":   {{"photo", "Fotografías", "JPG JPEG JFIF JPE PJPEG HEIC HEIF HEICS HEIFS AVIF JXL", 0}, {"png", "PNG", "PNG", 0}, {"gif", "GIF", "GIF", 0}, {"raw", "RAW", "DNG CR2 NEF ARW", 0}, {"svg", "SVG", "SVG SVGZ", 0}, {"other", "Otras imágenes", "WEBP BMP ICO TIFF TIF PSD", 0}},
	"audio":   {{"mp3", "MP3", "MP3", 0}, {"wav", "WAV", "WAV", 0}, {"flac", "FLAC", "FLAC", 0}, {"other", "Otros audios", "AAC M4A OGG OPUS", 0}},
	"video":   {{"mp4", "MP4", "MP4 M4V", 0}, {"mkv", "MKV", "MKV", 0}, {"avi", "AVI", "AVI", 0}, {"other", "Otros videos", "WEBM MOV WMV", 0}},
	"archive": {{"zip", "ZIP", "ZIP", 0}, {"rar", "RAR", "RAR", 0}, {"7z", "7Z", "7Z", 0}, {"tar", "TAR", "TAR TGZ", 0}, {"other", "Otros comprimidos", "GZ XZ", 0}},
	"other":   {{"app", "Instaladores", "APK EXE MSI MSIX AAB DEB DMG PKG", 0}, {"font", "Fuentes", "TTF OTF WOFF WOFF2", 0}, {"3d", "Modelos 3D", "GLB GLTF STL OBJ", 0}, {"contacts", "Contactos y calendario", "VCF ICS", 0}, {"other", "Otros archivos", "EML GPX BIN", 0}},
}
var formatCodes = func() map[string]map[string]byte {
	out := map[string]map[string]byte{}
	for cat, choices := range formatGroups {
		codes := map[string]byte{}
		for i, c := range choices {
			for _, ext := range strings.Fields(c.Hint) {
				codes["."+strings.ToLower(ext)] = byte(i + 1)
			}
		}
		out[cat] = codes
	}
	return out
}()

func formatCode(cat, name string) byte {
	ext := strings.ToLower(filepath.Ext(name))
	code := formatCodes[cat][ext]
	if code == 0 {
		code = byte(len(formatGroups[cat]))
	}
	if cat == "code" && strings.HasPrefix(name, ".") && strings.HasPrefix(strings.ToLower(name), ".env") {
		code = formatCodes[cat][".env"]
	}
	if cat == "archive" && (ext == ".gz" || ext == ".xz") && strings.HasSuffix(strings.ToLower(name), ".tar"+ext) {
		code = formatCodes[cat][".tar"]
	}
	if strings.HasPrefix(name, ".") {
		code |= 128
	}
	return code
}

// A nil tag slice is the ordinary unfiltered fast path.
func formatWindow(o SearchOptions, tags []byte) ([]FormatChoice, byte, int) {
	choices := append([]FormatChoice(nil), formatGroups[o.Category]...)
	var selected byte
	if o.Format != "" {
		selected = 127
	}
	for i, c := range choices {
		if c.ID == o.Format {
			selected = byte(i + 1)
		}
		parts := strings.Fields(c.Hint)
		c.Hint = strings.Join(parts[:min(len(parts), 4)], " · ")
		if len(parts) > 4 {
			c.Hint += " …"
		}
		choices[i] = c
	}
	total := 0
	for _, tag := range tags {
		if o.HideDots && tag >= 128 {
			continue
		}
		code := tag & 127
		if code > 0 && int(code) <= len(choices) {
			choices[code-1].Count++
		}
		if selected == 0 || code == selected {
			total++
		}
	}
	return choices, selected, total
}
func matchesTag(o SearchOptions, tag, selected byte) bool {
	return (!o.HideDots || tag < 128) && (selected == 0 || tag&127 == selected)
}

func systemNoise(name string) bool {
	n := strings.ToLower(name)
	switch n {
	case "desktop.ini", "thumbs.db", "ntuser.dat", "pagefile.sys", "hiberfil.sys", "swapfile.sys", "dumpstack.log.tmp", "system volume information", "config.msi", "recovery", "msocache":
		return true
	}
	return strings.HasPrefix(n, "$") || strings.HasPrefix(n, "ntuser.dat.")
}
