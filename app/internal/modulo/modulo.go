// Package modulo descreve cada área do sistema (B2B, Estoque…) de forma declarativa.
// Banco, formulários, importação e exportação são gerados a partir dessas definições:
// para criar um campo novo basta acrescentá-lo em definicoes.go.
package modulo

import (
	"fmt"
	"math"
	"regexp"
	"strconv"
	"strings"

	"painel/internal/planilha"
)

type Tipo string

const (
	Texto    Tipo = "texto"
	Numero   Tipo = "numero"
	Inteiro  Tipo = "inteiro"
	Moeda    Tipo = "moeda"
	Data     Tipo = "data"
	DataHora Tipo = "datahora"
	Opcao    Tipo = "opcao"
)

type Campo struct {
	Chave       string   `json:"chave"`
	Rotulo      string   `json:"rotulo"`
	Tipo        Tipo     `json:"tipo"`
	Opcoes      []string `json:"opcoes,omitempty"`
	Obrigatorio bool     `json:"obrigatorio,omitempty"`
	Ajuda       string   `json:"ajuda,omitempty"`
	Aliases     []string `json:"-"` // outros nomes de coluna aceitos na importação
}

type Modulo struct {
	ID        string  `json:"id"`
	Nome      string  `json:"nome"`
	Descricao string  `json:"descricao"`
	Campos    []Campo `json:"campos"`
}

var identificador = regexp.MustCompile(`^[a-z][a-z0-9_]*$`)

// Validar garante que a definição é segura para virar SQL (nomes de tabela/coluna).
func (m *Modulo) Validar() error {
	if !identificador.MatchString(m.ID) {
		return fmt.Errorf("id de módulo inválido %q", m.ID)
	}
	vistos := map[string]bool{"id": true, "lote_id": true, "criado_em": true, "atualizado_em": true}
	for _, c := range m.Campos {
		if !identificador.MatchString(c.Chave) || vistos[c.Chave] {
			return fmt.Errorf("%s: chave de campo inválida ou repetida %q", m.ID, c.Chave)
		}
		vistos[c.Chave] = true
		if c.Tipo == Opcao && len(c.Opcoes) == 0 {
			return fmt.Errorf("%s.%s: campo de opção sem opções", m.ID, c.Chave)
		}
	}
	return nil
}

// Titulo identifica um registro em mensagens e no histórico (primeiro campo de texto obrigatório).
func (m *Modulo) Titulo(reg map[string]any) string {
	for _, c := range m.Campos {
		if c.Tipo == Texto && c.Obrigatorio && reg[c.Chave] != nil {
			return fmt.Sprint(reg[c.Chave])
		}
	}
	var partes []string
	for _, c := range m.Campos[:min(3, len(m.Campos))] {
		if v := reg[c.Chave]; v != nil {
			partes = append(partes, fmt.Sprint(v))
		}
	}
	return strings.Join(partes, " · ")
}

func (m *Modulo) Campo(chave string) (Campo, bool) {
	for _, c := range m.Campos {
		if c.Chave == chave {
			return c, true
		}
	}
	return Campo{}, false
}

// TipoSQL é o tipo da coluna no SQLite.
func (c Campo) TipoSQL() string {
	switch c.Tipo {
	case Numero, Moeda:
		return "REAL"
	case Inteiro:
		return "INTEGER"
	}
	return "TEXT"
}

// Converter transforma o texto digitado/lido em valor pronto para gravar (nil = vazio).
func (c Campo) Converter(s string) (any, error) {
	s = strings.TrimSpace(s)
	if s == "" {
		if c.Obrigatorio {
			return nil, fmt.Errorf("%s é obrigatório", c.Rotulo)
		}
		return nil, nil
	}
	switch c.Tipo {
	case Numero, Moeda:
		n, err := planilha.Numero(s)
		if err != nil || math.IsNaN(n) || math.IsInf(n, 0) {
			return nil, fmt.Errorf("%s: número inválido %q", c.Rotulo, s)
		}
		return n, nil
	case Inteiro:
		n, err := planilha.Numero(s)
		if err != nil {
			return nil, fmt.Errorf("%s: número inválido %q", c.Rotulo, s)
		}
		return int64(math.Round(n)), nil
	case Data:
		d, err := planilha.Data(s)
		if err != nil {
			return nil, fmt.Errorf("%s: %v", c.Rotulo, err)
		}
		return d.Format("2006-01-02"), nil
	case DataHora:
		d, err := planilha.DataHora(s)
		if err != nil {
			return nil, fmt.Errorf("%s: %v", c.Rotulo, err)
		}
		return d.Format("2006-01-02 15:04"), nil
	case Opcao:
		if o, ok := c.opcao(s); ok {
			return o, nil
		}
		return nil, fmt.Errorf("%s: %q não é uma opção válida (%s)", c.Rotulo, s, strings.Join(c.Opcoes, ", "))
	}
	if len(s) > 500 {
		s = s[:500]
	}
	return s, nil
}

// opcao encontra a opção ignorando maiúsculas, acentos e pontuação ("concluido" → "Concluída").
func (c Campo) opcao(s string) (string, bool) {
	k := planilha.Chave(s)
	for _, o := range c.Opcoes {
		if planilha.Chave(o) == k {
			return o, true
		}
	}
	// tolera variação de gênero/plural no final: "Concluido" × "Concluída", "Críticos" × "Crítico"
	if len(k) >= 5 {
		for _, o := range c.Opcoes {
			ko := planilha.Chave(o)
			if len(ko) >= 5 && k[:len(k)-1] == ko[:len(ko)-1] {
				return o, true
			}
		}
	}
	return "", false
}

// ConverterRegistro valida um registro vindo do formulário (valores como texto ou número).
func (m *Modulo) ConverterRegistro(in map[string]any) (map[string]any, error) {
	out := map[string]any{}
	var erros []string
	for _, c := range m.Campos {
		bruto, ok := in[c.Chave]
		if !ok {
			bruto = ""
		}
		var s string
		switch v := bruto.(type) {
		case nil:
		case string:
			s = v
		case float64:
			s = strconv.FormatFloat(v, 'f', -1, 64)
		default:
			s = fmt.Sprint(v)
		}
		val, err := c.Converter(s)
		if err != nil {
			erros = append(erros, err.Error())
			continue
		}
		out[c.Chave] = val
	}
	if len(erros) > 0 {
		return nil, fmt.Errorf("%s", strings.Join(erros, "; "))
	}
	return out, nil
}

// Mapear sugere qual coluna da planilha alimenta cada campo (-1 = nenhuma).
func (m *Modulo) Mapear(cabecalho []string) map[string]int {
	mapa := map[string]int{}
	usadas := map[int]bool{}
	for _, c := range m.Campos {
		mapa[c.Chave] = -1
		nomes := append([]string{c.Chave, c.Rotulo}, c.Aliases...)
		for i, h := range cabecalho {
			if usadas[i] {
				continue
			}
			kh := planilha.Chave(h)
			for _, n := range nomes {
				if kh != "" && kh == planilha.Chave(n) {
					mapa[c.Chave], usadas[i] = i, true
					break
				}
			}
			if mapa[c.Chave] >= 0 {
				break
			}
		}
	}
	return mapa
}

// Resultado de converter as linhas de uma planilha.
type Resultado struct {
	Registros  []map[string]any
	Rejeitadas int
	Erros      []string
}

const maxErros = 100

// ConverterLinhas aplica o mapa de colunas e valida cada linha.
// numeros[i] é o número da linha i no arquivo, usado nas mensagens de erro (nil = conta a partir de 2).
func (m *Modulo) ConverterLinhas(linhas [][]string, numeros []int, mapa map[string]int) (*Resultado, error) {
	for _, c := range m.Campos {
		if c.Obrigatorio && mapa[c.Chave] < 0 {
			return nil, fmt.Errorf("a coluna obrigatória %q não foi associada a nenhuma coluna da planilha", c.Rotulo)
		}
	}
	r := &Resultado{}
	for n, l := range linhas {
		reg := map[string]any{}
		var erros []string
		for _, c := range m.Campos {
			i := mapa[c.Chave]
			s := ""
			if i >= 0 && i < len(l) {
				s = l[i]
			}
			v, err := c.Converter(s)
			if err != nil {
				erros = append(erros, err.Error())
			}
			reg[c.Chave] = v
		}
		if len(erros) > 0 {
			r.Rejeitadas++
			if len(r.Erros) < maxErros {
				num := n + 2
				if n < len(numeros) {
					num = numeros[n]
				}
				r.Erros = append(r.Erros, fmt.Sprintf("linha %d: %s", num, strings.Join(erros, "; ")))
			}
			continue
		}
		r.Registros = append(r.Registros, reg)
	}
	return r, nil
}
