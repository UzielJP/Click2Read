package explorer

import (
	"archive/zip"
	"bytes"
	"encoding/xml"
	"errors"
	"fmt"
	"io"
	"regexp"
	"strconv"
	"strings"
)

// ---- Excel (.xlsx) ----

// ErrFormulaProtected impide sobrescribir silenciosamente una celda Excel con fórmula.
var ErrFormulaProtected = errors.New("explorer: la celda contiene una fórmula protegida (Excel no recalcula fórmulas y las fórmulas originales se conservan intactas)")

type XLSXCell struct {
	Ref        string `json:"ref"`
	Value      string `json:"value"`
	Type       string `json:"type"` // s, n, b, inlineStr, str
	HasFormula bool   `json:"hasFormula,omitempty"`
	Formula    string `json:"formula,omitempty"`
}

type XLSXSheet struct {
	Index      int          `json:"index"`
	Name       string       `json:"name"`
	TargetPath string       `json:"targetPath"`
	Rows       [][]XLSXCell `json:"rows"`
	HasFormula bool         `json:"hasFormula,omitempty"`
}

type XLSXWorkbook struct {
	RelPath     string      `json:"relPath"`
	Version     string      `json:"version"`
	Sheets      []XLSXSheet `json:"sheets"`
	HasFormulas bool        `json:"hasFormulas,omitempty"`
	FormulaNote string      `json:"formulaNote,omitempty"`
}

type XLSXCellEdit struct {
	SheetIndex int    `json:"sheetIndex"`
	CellRef    string `json:"cellRef"` // ej. "B2"
	Value      string `json:"value"`
}

// ReadXLSX lee hojas, celdas y fórmulas de un .xlsx usando únicamente Go stdlib (H5-01).
func (s *Store) ReadXLSX(relPath string) (XLSXWorkbook, error) {
	abs, cleanRel, err := s.Resolve(relPath)
	if err != nil {
		return XLSXWorkbook{}, err
	}
	entry, err := s.Stat(cleanRel)
	if err != nil {
		return XLSXWorkbook{}, err
	}
	zr, err := zip.OpenReader(abs)
	if err != nil {
		return XLSXWorkbook{}, fmt.Errorf("archivo .xlsx inválido: %w", err)
	}
	defer zr.Close()

	files := indexZipFiles(zr.File)
	sharedStrings := parseXLSXSharedStrings(files["xl/sharedStrings.xml"])
	sheetDefs, err := parseXLSXWorkbookSheets(files)
	if err != nil {
		return XLSXWorkbook{}, err
	}

	wb := XLSXWorkbook{
		RelPath: cleanRel,
		Version: entry.Version,
		Sheets:  make([]XLSXSheet, 0, len(sheetDefs)),
	}
	var totalXMLBytes int64
	const maxTotalOOXMLBytes int64 = 64 << 20
	for idx, def := range sheetDefs {
		zf := files[def.target]
		if zf == nil {
			continue
		}
		raw, err := readZipFileBytes(zf, 16<<20)
		if err != nil {
			return XLSXWorkbook{}, err
		}
		totalXMLBytes += int64(len(raw))
		if totalXMLBytes > maxTotalOOXMLBytes {
			return XLSXWorkbook{}, fmt.Errorf("el libro .xlsx supera el presupuesto acumulado de lectura (%d MiB)", maxTotalOOXMLBytes>>20)
		}
		rows, hasF, err := parseXLSXSheetXML(raw, sharedStrings)
		if err != nil {
			return XLSXWorkbook{}, err
		}
		if hasF {
			wb.HasFormulas = true
		}
		wb.Sheets = append(wb.Sheets, XLSXSheet{
			Index:      idx,
			Name:       def.name,
			TargetPath: def.target,
			Rows:       rows,
			HasFormula: hasF,
		})
	}
	if wb.HasFormulas {
		wb.FormulaNote = "Excel no recalcula fórmulas: se muestran los valores cacheados y las fórmulas originales se conservan intactas al guardar."
	}
	return wb, nil
}

// EditXLSXCells modifica únicamente las celdas indicadas dentro del XML de la hoja
// y copia el resto del ZIP (estilos, gráficos, imágenes, temas) tal como estaba (H5-02, Guía G).
func (s *Store) EditXLSXCells(relPath string, edits []XLSXCellEdit, expectedVersion, author string) (SaveResult, error) {
	if len(edits) == 0 {
		return SaveResult{}, errors.New("no hay cambios de celdas para guardar")
	}
	abs, cleanRel, err := s.Resolve(relPath)
	if err != nil {
		return SaveResult{}, err
	}
	origBytes, err := readFileAll(abs)
	if err != nil {
		return SaveResult{}, err
	}
	zr, err := zip.NewReader(bytes.NewReader(origBytes), int64(len(origBytes)))
	if err != nil {
		return SaveResult{}, fmt.Errorf(".xlsx inválido: %w", err)
	}
	files := indexZipFiles(zr.File)
	sheetDefs, err := parseXLSXWorkbookSheets(files)
	if err != nil {
		return SaveResult{}, err
	}

	editsByTarget := map[string]map[string]string{}
	for _, ed := range edits {
		if ed.SheetIndex < 0 || ed.SheetIndex >= len(sheetDefs) {
			return SaveResult{}, fmt.Errorf("índice de hoja fuera de rango: %d", ed.SheetIndex)
		}
		ref := strings.ToUpper(strings.TrimSpace(ed.CellRef))
		if !validCellRefRe.MatchString(ref) {
			return SaveResult{}, fmt.Errorf("referencia de celda inválida: %q", ed.CellRef)
		}
		target := sheetDefs[ed.SheetIndex].target
		if editsByTarget[target] == nil {
			editsByTarget[target] = map[string]string{}
		}
		editsByTarget[target][ref] = ed.Value
	}

	replacements := map[string][]byte{}
	for target, cellMap := range editsByTarget {
		zf := files[target]
		if zf == nil {
			return SaveResult{}, fmt.Errorf("hoja no encontrada en el archivo: %s", target)
		}
		raw, err := readZipFileBytes(zf, 16<<20)
		if err != nil {
			return SaveResult{}, err
		}
		patched, err := patchXLSXSheetXML(raw, cellMap)
		if err != nil {
			return SaveResult{}, err
		}
		replacements[target] = patched
	}

	outBytes, err := rebuildZipWithReplacements(zr.File, replacements)
	if err != nil {
		return SaveResult{}, err
	}
	return s.SaveFile(cleanRel, outBytes, SaveOptions{
		ExpectedVersion: expectedVersion,
		Author:          author,
		Note:            fmt.Sprintf("edición de %d celda(s) en .xlsx", len(edits)),
		Validator:       validateOOXMLZip,
	})
}

type sheetDef struct {
	name   string
	target string
}

func parseXLSXWorkbookSheets(files map[string]*zip.File) ([]sheetDef, error) {
	wbFile := files["xl/workbook.xml"]
	if wbFile == nil {
		return nil, errors.New("falta xl/workbook.xml")
	}
	wbRaw, err := readZipFileBytes(wbFile, 4<<20)
	if err != nil {
		return nil, err
	}
	rels := parseOOXMLRels(files["xl/_rels/workbook.xml.rels"], "xl")

	dec := xml.NewDecoder(bytes.NewReader(wbRaw))
	var defs []sheetDef
	for {
		tok, err := dec.Token()
		if err == io.EOF {
			break
		}
		if err != nil {
			return nil, err
		}
		if se, ok := tok.(xml.StartElement); ok && se.Name.Local == "sheet" {
			var name, rid string
			for _, a := range se.Attr {
				switch a.Name.Local {
				case "name":
					name = a.Value
				case "id":
					rid = a.Value
				}
			}
			target := rels[rid]
			if target == "" {
				target = fmt.Sprintf("xl/worksheets/sheet%d.xml", len(defs)+1)
			}
			defs = append(defs, sheetDef{name: name, target: target})
		}
	}
	return defs, nil
}

func parseXLSXSharedStrings(zf *zip.File) []string {
	if zf == nil {
		return nil
	}
	raw, err := readZipFileBytes(zf, 16<<20)
	if err != nil {
		return nil
	}
	dec := xml.NewDecoder(bytes.NewReader(raw))
	var out []string
	inSI := false
	inT := false
	var cur strings.Builder
	for {
		tok, err := dec.Token()
		if err != nil {
			break
		}
		switch t := tok.(type) {
		case xml.StartElement:
			if t.Name.Local == "si" {
				inSI = true
				cur.Reset()
			} else if inSI && t.Name.Local == "t" {
				inT = true
			}
		case xml.EndElement:
			if t.Name.Local == "t" {
				inT = false
			} else if t.Name.Local == "si" {
				out = append(out, cur.String())
				inSI = false
			}
		case xml.CharData:
			if inSI && inT {
				cur.Write(t)
			}
		}
	}
	return out
}

func parseXLSXSheetXML(raw []byte, sharedStrings []string) ([][]XLSXCell, bool, error) {
	dec := xml.NewDecoder(bytes.NewReader(raw))
	var rows [][]XLSXCell
	var curRow []XLSXCell
	var curCell *XLSXCell
	var tag string
	hasAnyFormula := false
	var buf strings.Builder

	for {
		tok, err := dec.Token()
		if err == io.EOF {
			break
		}
		if err != nil {
			return nil, false, err
		}
		switch t := tok.(type) {
		case xml.StartElement:
			switch t.Name.Local {
			case "row":
				curRow = nil
			case "c":
				c := XLSXCell{Type: "n"}
				for _, a := range t.Attr {
					switch a.Name.Local {
					case "r":
						c.Ref = a.Value
					case "t":
						c.Type = a.Value
					}
				}
				curCell = &c
			case "v", "t", "f":
				if curCell != nil {
					tag = t.Name.Local
					buf.Reset()
				}
			}
		case xml.CharData:
			if curCell != nil && tag != "" {
				buf.Write(t)
			}
		case xml.EndElement:
			switch t.Name.Local {
			case "v":
				if curCell != nil {
					val := buf.String()
					if curCell.Type == "s" {
						if idx, err := strconv.Atoi(strings.TrimSpace(val)); err == nil && idx >= 0 && idx < len(sharedStrings) {
							curCell.Value = sharedStrings[idx]
						} else {
							curCell.Value = val
						}
					} else {
						curCell.Value = val
					}
					tag = ""
				}
			case "t":
				if curCell != nil && curCell.Type == "inlineStr" {
					curCell.Value += buf.String()
					tag = ""
				}
			case "f":
				if curCell != nil {
					curCell.HasFormula = true
					curCell.Formula = buf.String()
					hasAnyFormula = true
					tag = ""
				}
			case "c":
				if curCell != nil {
					curRow = append(curRow, *curCell)
					curCell = nil
				}
			case "row":
				if len(curRow) > 0 {
					rows = append(rows, curRow)
				}
			}
		}
	}
	return rows, hasAnyFormula, nil
}

var validCellRefRe = regexp.MustCompile(`^[A-Z]{1,3}[1-9][0-9]{0,6}$`)

// patchXLSXSheetXML reemplaza quirúrgicamente el contenido de las celdas editadas
// conservando el atributo s="..." (estilo) y el resto del XML intacto.
func patchXLSXSheetXML(raw []byte, edits map[string]string) ([]byte, error) {
	xmlStr := string(raw)
	for ref, newVal := range edits {
		// Buscar <c ... r="REF" ...>...</c> o autocerrada <c ... r="REF" .../>
		pat := regexp.MustCompile(`(?s)<c\b([^>]*\br="` + regexp.QuoteMeta(ref) + `"[^>]*)>(.*?)</c>|<c\b([^>]*\br="` + regexp.QuoteMeta(ref) + `"[^>]*)/>`)
		loc := pat.FindStringSubmatchIndex(xmlStr)
		if loc == nil {
			// Si la celda no existía aún en la hoja, avisar o omitir sin corromper.
			continue
		}
		if loc[4] >= 0 && loc[5] >= 0 {
			inner := xmlStr[loc[4]:loc[5]]
			if strings.Contains(inner, "<f>") || strings.Contains(inner, "<f ") || strings.Contains(inner, "<f/") {
				return nil, fmt.Errorf("%w (%s)", ErrFormulaProtected, ref)
			}
		}
		attrs := ""
		if loc[2] >= 0 {
			attrs = xmlStr[loc[2]:loc[3]]
		} else if loc[6] >= 0 {
			attrs = xmlStr[loc[6]:loc[7]]
		}
		// Eliminar atributo t="..." previo para escribir el tipo exacto (n o inlineStr).
		cleanAttrs := regexp.MustCompile(`\s+t="[^"]*"`).ReplaceAllString(attrs, "")
		var replacement string
		if _, err := strconv.ParseFloat(strings.TrimSpace(newVal), 64); err == nil && strings.TrimSpace(newVal) != "" {
			replacement = fmt.Sprintf(`<c%s><v>%s</v></c>`, cleanAttrs, escapeXMLText(strings.TrimSpace(newVal)))
		} else {
			replacement = fmt.Sprintf(`<c%s t="inlineStr"><is><t xml:space="preserve">%s</t></is></c>`, cleanAttrs, escapeXMLText(newVal))
		}
		xmlStr = xmlStr[:loc[0]] + replacement + xmlStr[loc[1]:]
	}
	// Verificar que el XML resultante sigue siendo bien formado.
	dec := xml.NewDecoder(strings.NewReader(xmlStr))
	for {
		if _, err := dec.Token(); err != nil {
			if err == io.EOF {
				break
			}
			return nil, fmt.Errorf("XML resultante inválido en hoja xlsx: %w", err)
		}
	}
	return []byte(xmlStr), nil
}
