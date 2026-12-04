package importer

import (
	"strings"
	"testing"
)

func TestNumero(t *testing.T) {
	casos := map[string]float64{"219.08": 219.08, "1.234,50": 1234.5, "R$ 1.234,50": 1234.5, "12,5": 12.5, "1,234.5": 1234.5}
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
}

func TestCSVComPontoEVirgulaEColunasDiferentes(t *testing.T) {
	csv := "\xef\xbb\xbfItem;Valor;Data;Nota;UF;Forma de pagamento\nMesa;1.200,00;05/03/2022;5;rj;Cartão Crédito\n;10;01/01/2022;1;sp;pix\nCadeira;abc;01/01/2022;1;sp;pix\n\n"
	r, err := Ler("x.csv", strings.NewReader(csv))
	if err != nil {
		t.Fatal(err)
	}
	if r.Lidas != 3 || len(r.Vendas) != 1 || r.Rejeitadas != 2 {
		t.Fatalf("lidas=%d ok=%d rej=%d erros=%v", r.Lidas, len(r.Vendas), r.Rejeitadas, r.Erros)
	}
	v := r.Vendas[0]
	if v.Preco != 1200 || v.Estado != "RJ" || v.Pagamento != "cartao_credito" || v.Avaliacao != 5 {
		t.Errorf("venda mal tratada: %+v", v)
	}
}

func TestColunaObrigatoriaFaltando(t *testing.T) {
	if _, err := Ler("x.csv", strings.NewReader("Produto,Data\nA,01/01/2022\n")); err == nil || !strings.Contains(err.Error(), "preco") {
		t.Errorf("esperava erro de coluna preco, veio %v", err)
	}
}
