// Package importer lê planilhas (CSV, TSV, XLSX) e converte cada linha em uma Venda limpa.
package importer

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

// Venda é uma linha já tratada, pronta para salvar.
type Venda struct {
	Produto, Categoria, Vendedor, Estado, Pagamento string
	Preco, Frete                                    float64
	Data                                            time.Time
	Avaliacao, Parcelas                             int
	Lat, Lon                                        float64
}

// Resultado resume uma importação.
type Resultado struct {
	Vendas    []Venda
	Lidas     int
	Rejeitadas int
	Erros     []string // no máximo 50, para não estourar a resposta
}

// Campos internos e os nomes de coluna aceitos (já normalizados: minúsculas, sem acento/espaço).
var aliases = map[string][]string{
	"produto":   {"produto", "item", "nomedoproduto"},
	"categoria": {"categoriadoproduto", "categoria"},
	"preco":     {"preco", "valor", "precounitario", "price"},
	"frete":     {"frete", "valorfrete", "shipping"},
	"data":      {"datadacompra", "data", "datavenda", "date"},
	"vendedor":  {"vendedor", "seller"},
	"estado":    {"localdacompra", "estado", "uf", "local"},
	"avaliacao": {"avaliacaodacompra", "avaliacao", "nota", "rating"},
	"pagamento": {"tipodepagamento", "pagamento", "formadepagamento"},
	"parcelas":  {"quantidadedeparcelas", "parcelas"},
	"lat":       {"lat", "latitude"},
	"lon":       {"lon", "lng", "longitude"},
}

var obrigatorios = []string{"produto", "preco", "data"}

// Ler detecta o formato pelo nome do arquivo e devolve as vendas tratadas.
func Ler(nome string, r io.Reader) (*Resultado, error) {
	dados, err := io.ReadAll(r)
	if err != nil {
		return nil, err
	}
	var linhas [][]string
	switch strings.ToLower(filepath.Ext(nome)) {
	case ".xlsx", ".xlsm":
		linhas, err = lerXLSX(dados)
	case ".csv", ".txt", ".tsv":
		linhas, err = lerCSV(dados)
	default:
		return nil, fmt.Errorf("formato não suportado: %s (use .csv, .tsv ou .xlsx)", filepath.Ext(nome))
	}
	if err != nil {
		return nil, err
	}
	if len(linhas) < 2 {
		return nil, errors.New("arquivo vazio ou sem linhas de dados")
	}
	return converter(linhas)
}

func lerCSV(b []byte) ([][]string, error) {
	b = bytes.TrimPrefix(b, []byte("\xef\xbb\xbf")) // BOM do Excel
	primeira, _, _ := bytes.Cut(b, []byte("\n"))
	sep := ','
	for _, c := range []rune{';', '\t'} {
		if bytes.Count(primeira, []byte(string(c))) > bytes.Count(primeira, []byte(string(sep))) {
			sep = c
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

func chave(s string) string {
	t := transform.Chain(norm.NFD, runes.Remove(runes.In(unicode.Mn)), norm.NFC)
	s, _, _ = transform.String(t, strings.ToLower(s))
	return strings.Map(func(r rune) rune {
		if unicode.IsLetter(r) || unicode.IsDigit(r) {
			return r
		}
		return -1
	}, s)
}

func converter(linhas [][]string) (*Resultado, error) {
	idx := map[string]int{}
	for i, h := range linhas[0] {
		k := chave(h)
		for campo, nomes := range aliases {
			for _, n := range nomes {
				if k == n {
					if _, ok := idx[campo]; !ok {
						idx[campo] = i
					}
				}
			}
		}
	}
	var faltam []string
	for _, c := range obrigatorios {
		if _, ok := idx[c]; !ok {
			faltam = append(faltam, c)
		}
	}
	if len(faltam) > 0 {
		return nil, fmt.Errorf("colunas obrigatórias não encontradas: %s", strings.Join(faltam, ", "))
	}

	res := &Resultado{}
	for n, l := range linhas[1:] {
		if vazia(l) {
			continue
		}
		res.Lidas++
		v, err := linha(l, idx)
		if err != nil {
			res.Rejeitadas++
			if len(res.Erros) < 50 {
				res.Erros = append(res.Erros, fmt.Sprintf("linha %d: %v", n+2, err))
			}
			continue
		}
		res.Vendas = append(res.Vendas, v)
	}
	return res, nil
}

func vazia(l []string) bool {
	for _, c := range l {
		if strings.TrimSpace(c) != "" {
			return false
		}
	}
	return true
}

func linha(l []string, idx map[string]int) (Venda, error) {
	get := func(c string) string {
		if i, ok := idx[c]; ok && i < len(l) {
			return strings.TrimSpace(l[i])
		}
		return ""
	}
	var v Venda
	var err error
	if v.Produto = get("produto"); v.Produto == "" {
		return v, errors.New("produto vazio")
	}
	if v.Preco, err = Numero(get("preco")); err != nil || v.Preco < 0 {
		return v, fmt.Errorf("preço inválido %q", get("preco"))
	}
	if v.Data, err = Data(get("data")); err != nil {
		return v, err
	}
	v.Frete, _ = Numero(get("frete"))
	v.Lat, _ = Numero(get("lat"))
	v.Lon, _ = Numero(get("lon"))
	a, _ := Numero(get("avaliacao"))
	v.Avaliacao = min(max(int(a+0.5), 0), 5)
	p, _ := Numero(get("parcelas"))
	v.Parcelas = max(int(p), 1)
	v.Categoria = strings.ToLower(orDefault(get("categoria"), "sem categoria"))
	v.Vendedor = orDefault(get("vendedor"), "—")
	v.Estado = strings.ToUpper(orDefault(get("estado"), "—"))
	v.Pagamento = strings.ReplaceAll(chaveSimples(orDefault(get("pagamento"), "outro")), " ", "_")
	return v, nil
}

func orDefault(s, d string) string {
	if s == "" {
		return d
	}
	return s
}

func chaveSimples(s string) string {
	t := transform.Chain(norm.NFD, runes.Remove(runes.In(unicode.Mn)), norm.NFC)
	s, _, _ = transform.String(t, strings.ToLower(strings.TrimSpace(s)))
	return s
}

// Numero aceita "1234.5", "1.234,50", "R$ 1.234,50" e "12,5".
func Numero(s string) (float64, error) {
	s = strings.TrimSpace(strings.NewReplacer("R$", "", " ", "", " ", "").Replace(s))
	if s == "" {
		return 0, errors.New("vazio")
	}
	ponto, virg := strings.LastIndex(s, "."), strings.LastIndex(s, ",")
	switch {
	case virg > ponto: // vírgula é o decimal
		s = strings.ReplaceAll(s, ".", "")
		s = strings.Replace(s, ",", ".", 1)
	case virg >= 0: // ponto é o decimal, vírgula é milhar
		s = strings.ReplaceAll(s, ",", "")
	}
	return strconv.ParseFloat(s, 64)
}

var formatosData = []string{"02/01/2006", "2006-01-02", "2/1/2006", "02-01-2006", "01-02-06", "2006-01-02 15:04:05", "02/01/2006 15:04"}

// Data aceita os formatos brasileiros, ISO e o número serial do Excel.
func Data(s string) (time.Time, error) {
	for _, f := range formatosData {
		if t, err := time.Parse(f, s); err == nil {
			return t, nil
		}
	}
	if n, err := strconv.ParseFloat(s, 64); err == nil && n > 20000 && n < 80000 {
		return time.Date(1899, 12, 30, 0, 0, 0, 0, time.UTC).AddDate(0, 0, int(n)), nil
	}
	return time.Time{}, fmt.Errorf("data inválida %q", s)
}
