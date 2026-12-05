package planilha

import (
	"strings"
	"testing"
)

func TestNumero(t *testing.T) {
	casos := map[string]float64{"219.08": 219.08, "1.234,50": 1234.5, "R$ 1.234,50": 1234.5, "12,5": 12.5, "1,234.5": 1234.5, "1.234.567": 1234567, "87%": 87}
	for in, want := range casos {
		if got, err := Numero(in); err != nil || got != want {
			t.Errorf("Numero(%q) = %v, %v; quer %v", in, got, err, want)
		}
	}
}

func TestData(t *testing.T) {
	for _, in := range []string{"16/01/2021", "2021-01-16", "44212"} {
		d, err := Data(in)
		if err != nil || d.Format("2006-01-02") != "2021-01-16" {
			t.Errorf("Data(%q) = %v, %v", in, d, err)
		}
	}
	if _, err := Data("ontem"); err == nil {
		t.Error("esperava erro")
	}
}

func TestLerCSVPontoEVirgulaComBOMELinhasVazias(t *testing.T) {
	csv := "\xef\xbb\xbf\n;;\nItem;Valor\nA;1,5\nC;1,5,2,3,4,5\n\n;\nB;2\n"
	tb, err := Ler("x.csv", strings.NewReader(csv))
	if err != nil {
		t.Fatal(err)
	}
	if len(tb.Cabecalho) != 2 || tb.Cabecalho[0] != "Item" || len(tb.Linhas) != 3 {
		t.Fatalf("tabela inesperada: %+v", tb)
	}
}

func TestChave(t *testing.T) {
	if Chave(" Preço Unitário (R$) ") != "precounitarior" {
		t.Error(Chave(" Preço Unitário (R$) "))
	}
}

func TestCabecalhoDepoisDeTitulo(t *testing.T) {
	csv := "Relatório de estoque - dezembro;;\n;;\nItem;Regional;Saldo\nONU;DIV;10\n"
	tb, err := Ler("x.csv", strings.NewReader(csv))
	if err != nil {
		t.Fatal(err)
	}
	if tb.Cabecalho[0] != "Item" || len(tb.Linhas) != 1 || tb.Numeros[0] != 4 {
		t.Fatalf("cabeçalho errado: %+v", tb)
	}
}

func TestDataHora(t *testing.T) {
	casos := map[string]string{"05/12/2026 14:30": "2026-12-05 14:30", "2026-12-05T08:05": "2026-12-05 08:05", "05/12/2026": "2026-12-05 00:00", "46361.5": "2026-12-05 12:00"}
	for in, want := range casos {
		d, err := DataHora(in)
		if err != nil || d.Format("2006-01-02 15:04") != want {
			t.Errorf("DataHora(%q) = %v, %v; quer %s", in, d, err, want)
		}
	}
	if d, _ := Data("05/12/2026 14:30"); d.Format("2006-01-02") != "2026-12-05" {
		t.Errorf("Data com hora: %v", d)
	}
}
