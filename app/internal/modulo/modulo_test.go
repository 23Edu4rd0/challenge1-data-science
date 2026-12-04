package modulo

import (
	"strings"
	"testing"
)

func TestDefinicoesValidas(t *testing.T) {
	for _, m := range Todos {
		if err := m.Validar(); err != nil {
			t.Error(err)
		}
	}
}

func TestOpcaoTolerante(t *testing.T) {
	c, _ := PorID("b2b").Campo("status")
	for in, want := range map[string]string{"concluido": "Concluída", "EM ANDAMENTO": "Em andamento", "nao iniciada": "Não iniciada", "Atrasado": "Atrasada"} {
		if got, err := c.Converter(in); err != nil || got != want {
			t.Errorf("%q → %v, %v; quer %q", in, got, err, want)
		}
	}
	if _, err := c.Converter("talvez"); err == nil {
		t.Error("esperava erro para opção inexistente")
	}
}

func TestMapearEConverter(t *testing.T) {
	m := PorID("estoque")
	cab := []string{"Material", "Regional", "Qtd", "Estoque Mínimo", "Custo unitário", "Coluna extra"}
	mapa := m.Mapear(cab)
	if mapa["item"] != 0 || mapa["saldo"] != 2 || mapa["minimo"] != 3 || mapa["custo"] != 4 || mapa["codigo"] != -1 {
		t.Fatalf("mapa inesperado: %v", mapa)
	}
	r, err := m.ConverterLinhas([][]string{
		{"ONU", "div", "12", "20", "R$ 180,00"},
		{"Cabo drop", "XYZ", "10", "5", ""},
		{"", "LAV", "1", "1", ""},
	}, []int{5, 6, 9}, mapa)
	if err != nil {
		t.Fatal(err)
	}
	if len(r.Registros) != 1 || r.Rejeitadas != 2 {
		t.Fatalf("ok=%d rej=%d erros=%v", len(r.Registros), r.Rejeitadas, r.Erros)
	}
	if !strings.HasPrefix(r.Erros[0], "linha 6:") || !strings.HasPrefix(r.Erros[1], "linha 9:") {
		t.Errorf("números de linha errados: %v", r.Erros)
	}
	if g := r.Registros[0]; g["regional"] != "DIV" || g["saldo"] != 12.0 || g["custo"] != 180.0 || g["codigo"] != nil {
		t.Errorf("registro mal convertido: %v", g)
	}
}

func TestObrigatoriaSemColuna(t *testing.T) {
	m := PorID("estoque")
	if _, err := m.ConverterLinhas(nil, nil, m.Mapear([]string{"Item"})); err == nil {
		t.Error("esperava erro de coluna obrigatória")
	}
}

func TestConverterRegistroDoFormulario(t *testing.T) {
	m := PorID("financeiro")
	r, err := m.ConverterRegistro(map[string]any{"data": "2026-01-10", "tipo": "receita", "categoria": "Energia", "regional": "MOC", "valor": 1500.5, "situacao": "pago"})
	if err != nil {
		t.Fatal(err)
	}
	if r["valor"] != 1500.5 || r["tipo"] != "Receita" || r["descricao"] != nil {
		t.Errorf("registro: %v", r)
	}
	if _, err := m.ConverterRegistro(map[string]any{"tipo": "Receita"}); err == nil {
		t.Error("esperava erro de obrigatórios")
	}
}
