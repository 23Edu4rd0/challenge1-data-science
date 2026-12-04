// Package banco grava os registros de cada módulo no SQLite.
// As tabelas são criadas (e ganham colunas novas) a partir das definições em modulo.
package banco

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"strings"
	"time"

	"painel/internal/modulo"

	_ "modernc.org/sqlite"
)

var ErrNaoEncontrado = errors.New("registro não encontrado")

type Banco struct{ db *sql.DB }

func Abrir(caminho string, mods []*modulo.Modulo) (*Banco, error) {
	db, err := sql.Open("sqlite", caminho+"?_pragma=foreign_keys(1)&_pragma=journal_mode(WAL)&_pragma=busy_timeout(5000)&_pragma=synchronous(NORMAL)")
	if err != nil {
		return nil, err
	}
	db.SetMaxOpenConns(1) // SQLite tem um único escritor; uma conexão evita "database is locked"
	b := &Banco{db}
	if err := b.migrar(mods); err != nil {
		db.Close()
		return nil, err
	}
	return b, nil
}

func (b *Banco) Fechar() error { return b.db.Close() }

func tabela(m *modulo.Modulo) string { return "m_" + m.ID }

func (b *Banco) migrar(mods []*modulo.Modulo) error {
	if _, err := b.db.Exec(`CREATE TABLE IF NOT EXISTS lotes (
		id INTEGER PRIMARY KEY AUTOINCREMENT, modulo TEXT NOT NULL, arquivo TEXT NOT NULL,
		linhas INTEGER NOT NULL, rejeitadas INTEGER NOT NULL, criado_em TEXT NOT NULL)`); err != nil {
		return err
	}
	for _, m := range mods {
		if err := m.Validar(); err != nil {
			return err
		}
		t := tabela(m)
		if _, err := b.db.Exec(fmt.Sprintf(`CREATE TABLE IF NOT EXISTS %s (
			id INTEGER PRIMARY KEY AUTOINCREMENT,
			lote_id INTEGER REFERENCES lotes(id) ON DELETE CASCADE,
			criado_em TEXT NOT NULL, atualizado_em TEXT NOT NULL)`, t)); err != nil {
			return err
		}
		existentes := map[string]bool{}
		rows, err := b.db.Query(`SELECT name FROM pragma_table_info(?)`, t)
		if err != nil {
			return err
		}
		for rows.Next() {
			var n string
			rows.Scan(&n)
			existentes[n] = true
		}
		rows.Close()
		for _, c := range m.Campos {
			if !existentes[c.Chave] {
				if _, err := b.db.Exec(fmt.Sprintf(`ALTER TABLE %s ADD COLUMN %s %s`, t, c.Chave, c.TipoSQL())); err != nil {
					return fmt.Errorf("adicionando %s.%s: %w", t, c.Chave, err)
				}
			}
		}
		if _, err := b.db.Exec(fmt.Sprintf(`CREATE INDEX IF NOT EXISTS ix_%s_lote ON %s(lote_id)`, t, t)); err != nil {
			return err
		}
	}
	return nil
}

func agora() string { return time.Now().UTC().Format(time.RFC3339) }

func colunas(m *modulo.Modulo) []string {
	cs := make([]string, len(m.Campos))
	for i, c := range m.Campos {
		cs[i] = c.Chave
	}
	return cs
}

func insertSQL(m *modulo.Modulo) string {
	cs := colunas(m)
	return fmt.Sprintf(`INSERT INTO %s (lote_id, criado_em, atualizado_em, %s) VALUES (?, ?, ?%s)`,
		tabela(m), strings.Join(cs, ", "), strings.Repeat(", ?", len(cs)))
}

func valores(m *modulo.Modulo, reg map[string]any) []any {
	v := make([]any, len(m.Campos))
	for i, c := range m.Campos {
		v[i] = reg[c.Chave]
	}
	return v
}

// Linhas devolve todos os registros do módulo em formato colunar compacto:
// cabeçalho ["id", campos...] e uma matriz de valores. É o que alimenta o BI.
func (b *Banco) Linhas(ctx context.Context, m *modulo.Modulo) ([]string, [][]any, error) {
	cab := append([]string{"id", "lote_id"}, colunas(m)...)
	rows, err := b.db.QueryContext(ctx, fmt.Sprintf(`SELECT %s FROM %s ORDER BY id`, strings.Join(cab, ", "), tabela(m)))
	if err != nil {
		return nil, nil, err
	}
	defer rows.Close()
	out := [][]any{}
	for rows.Next() {
		vals := make([]any, len(cab))
		ptrs := make([]any, len(cab))
		for i := range vals {
			ptrs[i] = &vals[i]
		}
		if err := rows.Scan(ptrs...); err != nil {
			return nil, nil, err
		}
		out = append(out, vals)
	}
	return cab, out, rows.Err()
}

func (b *Banco) Inserir(ctx context.Context, m *modulo.Modulo, reg map[string]any) (int64, error) {
	t := agora()
	r, err := b.db.ExecContext(ctx, insertSQL(m), append([]any{nil, t, t}, valores(m, reg)...)...)
	if err != nil {
		return 0, err
	}
	return r.LastInsertId()
}

func (b *Banco) Atualizar(ctx context.Context, m *modulo.Modulo, id int64, reg map[string]any) error {
	sets := make([]string, len(m.Campos))
	for i, c := range m.Campos {
		sets[i] = c.Chave + " = ?"
	}
	args := append(valores(m, reg), agora(), id)
	r, err := b.db.ExecContext(ctx, fmt.Sprintf(`UPDATE %s SET %s, atualizado_em = ? WHERE id = ?`, tabela(m), strings.Join(sets, ", ")), args...)
	return checarAfetados(r, err)
}

func (b *Banco) Excluir(ctx context.Context, m *modulo.Modulo, ids []int64) (int64, error) {
	if len(ids) == 0 || len(ids) > 5000 {
		return 0, errors.New("informe entre 1 e 5000 registros")
	}
	args := make([]any, len(ids))
	for i, id := range ids {
		args[i] = id
	}
	r, err := b.db.ExecContext(ctx, fmt.Sprintf(`DELETE FROM %s WHERE id IN (?%s)`, tabela(m), strings.Repeat(",?", len(ids)-1)), args...)
	if err != nil {
		return 0, err
	}
	return r.RowsAffected()
}

// Modo de importação.
const (
	Acrescentar = "acrescentar" // mantém o que já existe
	Substituir  = "substituir"  // apaga todos os registros do módulo antes (ex.: relatório de estoque do dia)
)

// SalvarLote grava uma importação inteira numa transação: entra tudo ou nada.
func (b *Banco) SalvarLote(ctx context.Context, m *modulo.Modulo, arquivo, modo string, regs []map[string]any, rejeitadas int) (int64, error) {
	tx, err := b.db.BeginTx(ctx, nil)
	if err != nil {
		return 0, err
	}
	defer tx.Rollback()
	if modo == Substituir {
		if _, err := tx.ExecContext(ctx, fmt.Sprintf(`DELETE FROM %s`, tabela(m))); err != nil {
			return 0, err
		}
		if _, err := tx.ExecContext(ctx, `DELETE FROM lotes WHERE modulo = ?`, m.ID); err != nil {
			return 0, err
		}
	}
	t := agora()
	r, err := tx.ExecContext(ctx, `INSERT INTO lotes (modulo, arquivo, linhas, rejeitadas, criado_em) VALUES (?, ?, ?, ?, ?)`,
		m.ID, arquivo, len(regs), rejeitadas, t)
	if err != nil {
		return 0, err
	}
	lote, _ := r.LastInsertId()
	st, err := tx.PrepareContext(ctx, insertSQL(m))
	if err != nil {
		return 0, err
	}
	defer st.Close()
	for _, reg := range regs {
		if _, err := st.ExecContext(ctx, append([]any{lote, t, t}, valores(m, reg)...)...); err != nil {
			return 0, err
		}
	}
	return lote, tx.Commit()
}

type Lote struct {
	ID         int64  `json:"id"`
	Arquivo    string `json:"arquivo"`
	Linhas     int    `json:"linhas"`
	Restantes  int    `json:"restantes"`
	Rejeitadas int    `json:"rejeitadas"`
	CriadoEm   string `json:"criado_em"`
}

func (b *Banco) Lotes(ctx context.Context, m *modulo.Modulo) ([]Lote, error) {
	rows, err := b.db.QueryContext(ctx, fmt.Sprintf(`SELECT l.id, l.arquivo, l.linhas, l.rejeitadas, l.criado_em,
		(SELECT count(*) FROM %s WHERE lote_id = l.id) FROM lotes l WHERE l.modulo = ? ORDER BY l.id DESC`, tabela(m)), m.ID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []Lote{}
	for rows.Next() {
		var l Lote
		if err := rows.Scan(&l.ID, &l.Arquivo, &l.Linhas, &l.Rejeitadas, &l.CriadoEm, &l.Restantes); err != nil {
			return nil, err
		}
		out = append(out, l)
	}
	return out, rows.Err()
}

// ExcluirLote desfaz uma importação: apaga o lote e, em cascata, os registros que vieram dele.
func (b *Banco) ExcluirLote(ctx context.Context, m *modulo.Modulo, id int64) error {
	r, err := b.db.ExecContext(ctx, `DELETE FROM lotes WHERE id = ? AND modulo = ?`, id, m.ID)
	return checarAfetados(r, err)
}

func (b *Banco) Contar(ctx context.Context, m *modulo.Modulo) (int, error) {
	var n int
	err := b.db.QueryRowContext(ctx, fmt.Sprintf(`SELECT count(*) FROM %s`, tabela(m))).Scan(&n)
	return n, err
}

func checarAfetados(r sql.Result, err error) error {
	if err != nil {
		return err
	}
	if n, _ := r.RowsAffected(); n == 0 {
		return ErrNaoEncontrado
	}
	return nil
}
