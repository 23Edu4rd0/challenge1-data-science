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
	id, err := b.Inserir(ctx, m, "ana", reg)
	if err != nil {
		t.Fatal(err)
	}
	reg["saldo"] = 30.0
	if err := b.Atualizar(ctx, m, "ana", id, reg); err != nil {
		t.Fatal(err)
	}
	if err := b.Atualizar(ctx, m, "ana", 999, reg); err != ErrNaoEncontrado {
		t.Errorf("esperava ErrNaoEncontrado, veio %v", err)
	}

	lote, err := b.SalvarLote(ctx, m, "ana", "a.csv", Acrescentar, []map[string]any{reg, reg}, 1)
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
	if err := b.ExcluirLote(ctx, m, "ana", lote); err != nil {
		t.Fatal(err)
	}
	if n, _ := b.Contar(ctx, m); n != 1 {
		t.Fatalf("depois de desfazer: esperava 1, há %d", n)
	}

	// substituir apaga tudo antes
	if _, err := b.SalvarLote(ctx, m, "ana", "b.csv", Substituir, []map[string]any{reg}, 0); err != nil {
		t.Fatal(err)
	}
	if n, _ := b.Contar(ctx, m); n != 1 {
		t.Fatalf("depois de substituir: esperava 1, há %d", n)
	}
	if n, err := b.Excluir(ctx, m, "ana", []int64{id}); err != nil || n != 0 {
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
	if _, err := b.Inserir(context.Background(), m, "x", map[string]any{"a": "x", "b": 1.5}); err != nil {
		t.Fatal(err)
	}
}

func TestHistoricoEdicaoEmMassaEBackup(t *testing.T) {
	ctx := context.Background()
	m := modulo.PorID("estoque")
	dir := t.TempDir()
	b, err := Abrir(filepath.Join(dir, "t.db"), modulo.Todos)
	if err != nil {
		t.Fatal(err)
	}
	defer b.Fechar()
	v0, _ := b.Versao(ctx)
	reg := map[string]any{"item": "ONU", "regional": "DIV", "saldo": 10.0, "minimo": 20.0}
	id1, _ := b.Inserir(ctx, m, "ana", reg)
	id2, _ := b.Inserir(ctx, m, "ana", reg)
	reg2 := map[string]any{"item": "ONU", "regional": "DIV", "saldo": 15.0, "minimo": 20.0}
	if err := b.Atualizar(ctx, m, "bruno", id1, reg2); err != nil {
		t.Fatal(err)
	}
	if err := b.Atualizar(ctx, m, "bruno", id1, reg2); err != nil { // sem mudança: não registra
		t.Fatal(err)
	}
	ev, err := b.Atividade(ctx, FiltroAtividade{Modulo: "estoque", RegistroID: id1})
	if err != nil || len(ev) != 2 || ev[0].Acao != "editou" || ev[0].Usuario != "bruno" || string(ev[0].Antes) != `{"saldo":10}` || string(ev[0].Depois) != `{"saldo":15}` {
		t.Fatalf("histórico do registro: %+v %v", ev, err)
	}
	if v, _ := b.Versao(ctx); v <= v0 {
		t.Error("a versão deveria avançar a cada alteração")
	}

	n, err := b.EditarMassa(ctx, m, "carla", []int64{id1, id2, 999}, "regional", "LAV")
	if err != nil || n != 2 {
		t.Fatalf("edição em massa: %d %v", n, err)
	}
	if _, err := b.EditarMassa(ctx, m, "carla", []int64{id1}, "naoexiste", "x"); err == nil {
		t.Error("campo inexistente deveria falhar")
	}
	if _, err := b.Excluir(ctx, m, "carla", []int64{id2}); err != nil {
		t.Fatal(err)
	}
	ev, _ = b.Atividade(ctx, FiltroAtividade{Usuario: "carla"})
	if len(ev) != 3 || ev[0].Acao != "excluiu" || ev[0].Antes == nil {
		t.Fatalf("atividade da carla: %+v", ev)
	}

	destino := filepath.Join(dir, "copia.db")
	if err := b.Backup(ctx, destino); err != nil {
		t.Fatal(err)
	}
	c, err := Abrir(destino, modulo.Todos)
	if err != nil {
		t.Fatal(err)
	}
	defer c.Fechar()
	if n, _ := c.Contar(ctx, m); n != 1 {
		t.Errorf("backup deveria ter 1 registro, tem %d", n)
	}
}
