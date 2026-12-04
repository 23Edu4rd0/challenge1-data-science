package banco

import (
	"context"
	"path/filepath"
	"testing"

	"painel/internal/modulo"
)

func TestCicloCompleto(t *testing.T) {
	ctx := context.Background()
	m := modulo.PorID("estoque")
	b, err := Abrir(filepath.Join(t.TempDir(), "t.db"), modulo.Todos)
	if err != nil {
		t.Fatal(err)
	}
	defer b.Fechar()

	reg := map[string]any{"item": "ONU", "regional": "DIV", "saldo": 10.0, "minimo": 20.0}
	id, err := b.Inserir(ctx, m, reg)
	if err != nil {
		t.Fatal(err)
	}
	reg["saldo"] = 30.0
	if err := b.Atualizar(ctx, m, id, reg); err != nil {
		t.Fatal(err)
	}
	if err := b.Atualizar(ctx, m, 999, reg); err != ErrNaoEncontrado {
		t.Errorf("esperava ErrNaoEncontrado, veio %v", err)
	}

	lote, err := b.SalvarLote(ctx, m, "a.csv", Acrescentar, []map[string]any{reg, reg}, 1)
	if err != nil {
		t.Fatal(err)
	}
	if n, _ := b.Contar(ctx, m); n != 3 {
		t.Fatalf("esperava 3 registros, há %d", n)
	}
	cab, linhas, err := b.Linhas(ctx, m)
	if err != nil || len(linhas) != 3 || cab[0] != "id" {
		t.Fatalf("Linhas: %v %d %v", cab, len(linhas), err)
	}

	// desfazer a importação remove só o que veio dela
	if err := b.ExcluirLote(ctx, m, lote); err != nil {
		t.Fatal(err)
	}
	if n, _ := b.Contar(ctx, m); n != 1 {
		t.Fatalf("depois de desfazer: esperava 1, há %d", n)
	}

	// substituir apaga tudo antes
	if _, err := b.SalvarLote(ctx, m, "b.csv", Substituir, []map[string]any{reg}, 0); err != nil {
		t.Fatal(err)
	}
	if n, _ := b.Contar(ctx, m); n != 1 {
		t.Fatalf("depois de substituir: esperava 1, há %d", n)
	}
	if n, err := b.Excluir(ctx, m, []int64{id}); err != nil || n != 0 {
		t.Errorf("o registro manual devia ter sido apagado pelo substituir: n=%d err=%v", n, err)
	}
}

func TestMigracaoAcrescentaColuna(t *testing.T) {
	p := filepath.Join(t.TempDir(), "t.db")
	m := &modulo.Modulo{ID: "teste", Campos: []modulo.Campo{{Chave: "a", Rotulo: "A", Tipo: modulo.Texto}}}
	b, err := Abrir(p, []*modulo.Modulo{m})
	if err != nil {
		t.Fatal(err)
	}
	b.Fechar()
	m.Campos = append(m.Campos, modulo.Campo{Chave: "b", Rotulo: "B", Tipo: modulo.Numero})
	b, err = Abrir(p, []*modulo.Modulo{m})
	if err != nil {
		t.Fatal(err)
	}
	defer b.Fechar()
	if _, err := b.Inserir(context.Background(), m, map[string]any{"a": "x", "b": 1.5}); err != nil {
		t.Fatal(err)
	}
}
