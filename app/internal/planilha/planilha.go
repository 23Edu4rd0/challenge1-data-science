// Package planilha lê arquivos CSV/TSV/XLSX como uma grade de texto e converte valores brasileiros.
package planilha

import (
	"bytes"
	"encoding/csv"
	"errors"
	"fmt"
	"io"
	"path/filepath"
	"strconv"
	"strings"
	"time"
	"unicode"

	"github.com/xuri/excelize/v2"
	"golang.org/x/text/runes"
	"golang.org/x/text/transform"
	"golang.org/x/text/unicode/norm"
)

// Tabela é o conteúdo bruto de uma planilha: cabeçalho + linhas não vazias.
// Numeros guarda, para cada linha, o número dela no arquivo original (como o Excel mostra).
type Tabela struct {
	Cabecalho []string
	Linhas    [][]string
	Numeros   []int
}

// Ler detecta o formato pela extensão do arquivo.
func Ler(nome string, r io.Reader) (*Tabela, error) {
	dados, err := io.ReadAll(r)
	if err != nil {
		return nil, err
	}
	var grade [][]string
	switch strings.ToLower(filepath.Ext(nome)) {
	case ".xlsx", ".xlsm":
		grade, err = lerXLSX(dados)
	case ".csv", ".txt", ".tsv":
		grade, err = lerCSV(dados)
	default:
		return nil, fmt.Errorf("formato não suportado: %q (use .csv, .tsv ou .xlsx)", filepath.Ext(nome))
	}
	if err != nil {
		return nil, err
	}
	// o cabeçalho é a linha mais "cheia" entre as primeiras: assim títulos e linhas em branco
	// acima da tabela ("Relatório de estoque - dezembro") são ignorados
	cab, melhor := 0, 0
	for i := 0; i < len(grade) && i < 15; i++ {
		if n := preenchidas(grade[i]); n > melhor {
			cab, melhor = i, n
		}
	}
	if len(grade)-cab < 2 {
		return nil, errors.New("arquivo vazio ou sem linhas de dados")
	}
	t := &Tabela{Cabecalho: grade[cab]}
	for i := cab + 1; i < len(grade); i++ {
		if !vazia(grade[i]) {
			t.Linhas = append(t.Linhas, grade[i])
			t.Numeros = append(t.Numeros, i+1)
		}
	}
	return t, nil
}

func lerCSV(b []byte) ([][]string, error) {
	b = bytes.TrimPrefix(b, []byte{0xEF, 0xBB, 0xBF}) // BOM do Excel
	// decide o separador pela primeira linha com texto (o cabeçalho), que não tem decimais com vírgula
	var cab []byte
	for _, l := range bytes.Split(b[:min(len(b), 64<<10)], []byte("\n")) {
		if len(bytes.Trim(l, ",;\t \r")) > 0 {
			cab = l
			break
		}
	}
	sep, melhor := ',', bytes.Count(cab, []byte(","))
	for _, c := range []rune{';', '\t'} {
		if n := bytes.Count(cab, []byte(string(c))); n > melhor {
			sep, melhor = c, n
		}
	}
	cr := csv.NewReader(bytes.NewReader(b))
	cr.Comma, cr.FieldsPerRecord, cr.LazyQuotes = sep, -1, true
	return cr.ReadAll()
}

func lerXLSX(b []byte) ([][]string, error) {
	f, err := excelize.OpenReader(bytes.NewReader(b))
	if err != nil {
		return nil, fmt.Errorf("planilha inválida: %w", err)
	}
	defer f.Close()
	return f.GetRows(f.GetSheetName(0))
}

func preenchidas(l []string) int {
	n := 0
	for _, c := range l {
		if strings.TrimSpace(c) != "" {
			n++
		}
	}
	return n
}

func vazia(l []string) bool {
	for _, c := range l {
		if strings.TrimSpace(c) != "" {
			return false
		}
	}
	return true
}

var semAcento = transform.Chain(norm.NFD, runes.Remove(runes.In(unicode.Mn)), norm.NFC)

// Chave normaliza um texto para comparação: minúsculas, sem acento, só letras e dígitos.
func Chave(s string) string {
	s, _, _ = transform.String(semAcento, strings.ToLower(s))
	return strings.Map(func(r rune) rune {
		if unicode.IsLetter(r) || unicode.IsDigit(r) {
			return r
		}
		return -1
	}, s)
}

// Numero aceita "1234.5", "1.234,50", "R$ 1.234,50", "12,5" e "45%".
func Numero(s string) (float64, error) {
	s = strings.NewReplacer("R$", "", " ", "", " ", "", "%", "").Replace(strings.TrimSpace(s))
	if s == "" {
		return 0, errors.New("vazio")
	}
	ponto, virg := strings.LastIndex(s, "."), strings.LastIndex(s, ",")
	switch {
	case virg > ponto:
		s = strings.ReplaceAll(s, ".", "")
		s = strings.Replace(s, ",", ".", 1)
	case virg >= 0:
		s = strings.ReplaceAll(s, ",", "")
	case strings.Count(s, ".") > 1: // 1.234.567
		s = strings.ReplaceAll(s, ".", "")
	}
	return strconv.ParseFloat(s, 64)
}

var formatosData = []string{"02/01/2006", "2006-01-02", "2/1/2006", "02-01-2006", "02/01/06", "2006-01-02 15:04:05", "02/01/2006 15:04", "2006-01-02T15:04:05Z07:00", "01-02-06"}

// Data aceita formatos brasileiros, ISO e o número serial de datas do Excel.
func Data(s string) (time.Time, error) {
	s = strings.TrimSpace(s)
	for _, f := range formatosData {
		if t, err := time.Parse(f, s); err == nil {
			return t, nil
		}
	}
	if n, err := strconv.ParseFloat(s, 64); err == nil && n > 20000 && n < 80000 {
		return time.Date(1899, 12, 30, 0, 0, 0, 0, time.UTC).AddDate(0, 0, int(n)), nil
	}
	return time.Time{}, fmt.Errorf("data inválida %q (use dd/mm/aaaa)", s)
}
