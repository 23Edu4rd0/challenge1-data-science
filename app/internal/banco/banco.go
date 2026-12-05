// Package banco grava os registros de cada módulo no SQLite.
// As tabelas são criadas (e ganham colunas novas) a partir das definições em modulo.
// Toda alteração fica registrada na tabela auditoria (quem, quando, o que mudou).
package banco

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"strings"
	"time"

	"painel/internal/modulo"

	_ "modernc.org/sqlite"
)

var ErrNaoEncontrado = errors.New("registro não encontrado")

// ErrEntrada indica um pedido inválido (vira 400/422 na API, não 500).
type ErrEntrada struct{ Msg string }

func (e ErrEntrada) Error() string { return e.Msg }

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
	for _, q := range []string{
		`CREATE TABLE IF NOT EXISTS lotes (
			id INTEGER PRIMARY KEY AUTOINCREMENT, modulo TEXT NOT NULL, arquivo TEXT NOT NULL,
			linhas INTEGER NOT NULL, rejeitadas INTEGER NOT NULL, criado_em TEXT NOT NULL)`,
		`CREATE TABLE IF NOT EXISTS auditoria (
			id INTEGER PRIMARY KEY AUTOINCREMENT, quando TEXT NOT NULL, usuario TEXT NOT NULL,
			modulo TEXT NOT NULL, registro_id INTEGER, acao TEXT NOT NULL, resumo TEXT NOT NULL,
			antes TEXT, depois TEXT)`,
		`CREATE INDEX IF NOT EXISTS ix_auditoria_registro ON auditoria(modulo, registro_id)`,
	} {
		if _, err := b.db.Exec(q); err != nil {
			return err
		}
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

func placeholders(n int) string { return "?" + strings.Repeat(",?", n-1) }

func idsArgs(ids []int64) []any {
	a := make([]any, len(ids))
	for i, id := range ids {
		a[i] = id
	}
	return a
}

// Linhas devolve todos os registros do módulo em formato colunar compacto:
// cabeçalho ["id", "lote_id", "atualizado_em", campos...] e uma matriz de valores. É o que alimenta o BI.
func (b *Banco) Linhas(ctx context.Context, m *modulo.Modulo) ([]string, [][]any, error) {
	cab := append([]string{"id", "lote_id", "atualizado_em"}, colunas(m)...)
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

type consulta interface {
	QueryContext(ctx context.Context, q string, args ...any) (*sql.Rows, error)
	ExecContext(ctx context.Context, q string, args ...any) (sql.Result, error)
}

// registros lê os campos de vários registros (para o histórico guardar o "antes").
func registros(ctx context.Context, q consulta, m *modulo.Modulo, ids []int64) (map[int64]map[string]any, error) {
	cs := colunas(m)
	rows, err := q.QueryContext(ctx, fmt.Sprintf(`SELECT id, %s FROM %s WHERE id IN (%s)`, strings.Join(cs, ", "), tabela(m), placeholders(len(ids))), idsArgs(ids)...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := map[int64]map[string]any{}
	for rows.Next() {
		var id int64
		vals := make([]any, len(cs))
		ptrs := []any{&id}
		for i := range vals {
			ptrs = append(ptrs, &vals[i])
		}
		if err := rows.Scan(ptrs...); err != nil {
			return nil, err
		}
		reg := map[string]any{}
		for i, c := range cs {
			reg[c] = vals[i]
		}
		out[id] = reg
	}
	return out, rows.Err()
}

func paraJSON(v map[string]any) any {
	if len(v) == 0 {
		return nil
	}
	b, _ := json.Marshal(v)
	return string(b)
}

func auditar(ctx context.Context, q consulta, quem string, m *modulo.Modulo, id any, acao, resumo string, antes, depois map[string]any) error {
	_, err := q.ExecContext(ctx, `INSERT INTO auditoria (quando, usuario, modulo, registro_id, acao, resumo, antes, depois) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
		agora(), quem, m.ID, id, acao, resumo, paraJSON(antes), paraJSON(depois))
	return err
}

// mesmoValor compara o que veio do banco (int64, float64, string) com o convertido (int64, float64, string).
func mesmoValor(a, b any) bool { return fmt.Sprint(a) == fmt.Sprint(b) }

func (b *Banco) Inserir(ctx context.Context, m *modulo.Modulo, quem string, reg map[string]any) (int64, error) {
	tx, err := b.db.BeginTx(ctx, nil)
	if err != nil {
		return 0, err
	}
	defer tx.Rollback()
	t := agora()
	r, err := tx.ExecContext(ctx, insertSQL(m), append([]any{nil, t, t}, valores(m, reg)...)...)
	if err != nil {
		return 0, err
	}
	id, _ := r.LastInsertId()
	novo := map[string]any{}
	for k, v := range reg {
		if v != nil {
			novo[k] = v
		}
	}
	if err := auditar(ctx, tx, quem, m, id, "criou", m.Titulo(reg), nil, novo); err != nil {
		return 0, err
	}
	return id, tx.Commit()
}

func (b *Banco) Atualizar(ctx context.Context, m *modulo.Modulo, quem string, id int64, reg map[string]any) error {
	tx, err := b.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()
	atuais, err := registros(ctx, tx, m, []int64{id})
	if err != nil {
		return err
	}
	velho, ok := atuais[id]
	if !ok {
		return ErrNaoEncontrado
	}
	antes, depois := map[string]any{}, map[string]any{}
	for _, c := range m.Campos {
		if !mesmoValor(velho[c.Chave], reg[c.Chave]) {
			antes[c.Chave], depois[c.Chave] = velho[c.Chave], reg[c.Chave]
		}
	}
	if len(depois) == 0 {
		return nil // nada mudou: não mexe em atualizado_em nem polui o histórico
	}
	sets := make([]string, len(m.Campos))
	for i, c := range m.Campos {
		sets[i] = c.Chave + " = ?"
	}
	args := append(valores(m, reg), agora(), id)
	if _, err := tx.ExecContext(ctx, fmt.Sprintf(`UPDATE %s SET %s, atualizado_em = ? WHERE id = ?`, tabela(m), strings.Join(sets, ", ")), args...); err != nil {
		return err
	}
	if err := auditar(ctx, tx, quem, m, id, "editou", m.Titulo(reg), antes, depois); err != nil {
		return err
	}
	return tx.Commit()
}

const maxLote = 5000

func checarIDs(ids []int64) error {
	if len(ids) == 0 || len(ids) > maxLote {
		return ErrEntrada{fmt.Sprintf("informe entre 1 e %d registros", maxLote)}
	}
	return nil
}

func (b *Banco) Excluir(ctx context.Context, m *modulo.Modulo, quem string, ids []int64) (int64, error) {
	if err := checarIDs(ids); err != nil {
		return 0, err
	}
	tx, err := b.db.BeginTx(ctx, nil)
	if err != nil {
		return 0, err
	}
	defer tx.Rollback()
	atuais, err := registros(ctx, tx, m, ids)
	if err != nil {
		return 0, err
	}
	r, err := tx.ExecContext(ctx, fmt.Sprintf(`DELETE FROM %s WHERE id IN (%s)`, tabela(m), placeholders(len(ids))), idsArgs(ids)...)
	if err != nil {
		return 0, err
	}
	for _, id := range ids {
		if reg, ok := atuais[id]; ok {
			if err := auditar(ctx, tx, quem, m, id, "excluiu", m.Titulo(reg), reg, nil); err != nil {
				return 0, err
			}
		}
	}
	n, _ := r.RowsAffected()
	return n, tx.Commit()
}

// EditarMassa grava o mesmo valor (já convertido) num campo de vários registros.
func (b *Banco) EditarMassa(ctx context.Context, m *modulo.Modulo, quem string, ids []int64, campo string, valor any) (int64, error) {
	if err := checarIDs(ids); err != nil {
		return 0, err
	}
	c, ok := m.Campo(campo)
	if !ok {
		return 0, ErrEntrada{"campo inexistente"}
	}
	tx, err := b.db.BeginTx(ctx, nil)
	if err != nil {
		return 0, err
	}
	defer tx.Rollback()
	atuais, err := registros(ctx, tx, m, ids)
	if err != nil {
		return 0, err
	}
	var n int64
	t := agora()
	for _, id := range ids {
		reg, ok := atuais[id]
		if !ok || mesmoValor(reg[c.Chave], valor) {
			continue
		}
		if _, err := tx.ExecContext(ctx, fmt.Sprintf(`UPDATE %s SET %s = ?, atualizado_em = ? WHERE id = ?`, tabela(m), c.Chave), valor, t, id); err != nil {
			return 0, err
		}
		antes := map[string]any{c.Chave: reg[c.Chave]}
		reg[c.Chave] = valor
		if err := auditar(ctx, tx, quem, m, id, "editou em massa", m.Titulo(reg), antes, map[string]any{c.Chave: valor}); err != nil {
			return 0, err
		}
		n++
	}
	return n, tx.Commit()
}

// Modo de importação.
const (
	Acrescentar = "acrescentar" // mantém o que já existe
	Substituir  = "substituir"  // apaga todos os registros do módulo antes (ex.: relatório de estoque do dia)
)

// SalvarLote grava uma importação inteira numa transação: entra tudo ou nada.
func (b *Banco) SalvarLote(ctx context.Context, m *modulo.Modulo, quem, arquivo, modo string, regs []map[string]any, rejeitadas int) (int64, error) {
	tx, err := b.db.BeginTx(ctx, nil)
	if err != nil {
		return 0, err
	}
	defer tx.Rollback()
	var apagados int64
	if modo == Substituir {
		r, err := tx.ExecContext(ctx, fmt.Sprintf(`DELETE FROM %s`, tabela(m)))
		if err != nil {
			return 0, err
		}
		apagados, _ = r.RowsAffected()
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
	resumo := fmt.Sprintf("%s: %d linhas importadas", arquivo, len(regs))
	if rejeitadas > 0 {
		resumo += fmt.Sprintf(", %d rejeitadas", rejeitadas)
	}
	acao := "importou"
	if modo == Substituir {
		acao, resumo = "substituiu tudo", resumo+fmt.Sprintf(" (%d registros anteriores apagados)", apagados)
	}
	if err := auditar(ctx, tx, quem, m, nil, acao, resumo, nil, nil); err != nil {
		return 0, err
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
func (b *Banco) ExcluirLote(ctx context.Context, m *modulo.Modulo, quem string, id int64) error {
	tx, err := b.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()
	var arquivo string
	var n int
	err = tx.QueryRowContext(ctx, fmt.Sprintf(`SELECT arquivo, (SELECT count(*) FROM %s WHERE lote_id = lotes.id) FROM lotes WHERE id = ? AND modulo = ?`, tabela(m)), id, m.ID).Scan(&arquivo, &n)
	if errors.Is(err, sql.ErrNoRows) {
		return ErrNaoEncontrado
	} else if err != nil {
		return err
	}
	if _, err := tx.ExecContext(ctx, `DELETE FROM lotes WHERE id = ?`, id); err != nil {
		return err
	}
	if err := auditar(ctx, tx, quem, m, nil, "desfez importação", fmt.Sprintf("%s: %d registros removidos", arquivo, n), nil, nil); err != nil {
		return err
	}
	return tx.Commit()
}

func (b *Banco) Contar(ctx context.Context, m *modulo.Modulo) (int, error) {
	var n int
	err := b.db.QueryRowContext(ctx, fmt.Sprintf(`SELECT count(*) FROM %s`, tabela(m))).Scan(&n)
	return n, err
}

// ---- histórico ----

type Evento struct {
	ID         int64           `json:"id"`
	Quando     string          `json:"quando"`
	Usuario    string          `json:"usuario"`
	Modulo     string          `json:"modulo"`
	RegistroID *int64          `json:"registro_id"`
	Acao       string          `json:"acao"`
	Resumo     string          `json:"resumo"`
	Antes      json.RawMessage `json:"antes,omitempty"`
	Depois     json.RawMessage `json:"depois,omitempty"`
}

type FiltroAtividade struct {
	Modulo     string
	RegistroID int64
	Usuario    string
	Antes      int64 // paginação: eventos com id menor que este
	Limite     int
}

// Atividade lista o histórico de alterações, do mais recente para o mais antigo.
func (b *Banco) Atividade(ctx context.Context, f FiltroAtividade) ([]Evento, error) {
	var cond []string
	var args []any
	if f.Modulo != "" {
		cond, args = append(cond, "modulo = ?"), append(args, f.Modulo)
	}
	if f.RegistroID > 0 {
		cond, args = append(cond, "registro_id = ?"), append(args, f.RegistroID)
	}
	if f.Usuario != "" {
		cond, args = append(cond, "usuario = ?"), append(args, f.Usuario)
	}
	if f.Antes > 0 {
		cond, args = append(cond, "id < ?"), append(args, f.Antes)
	}
	if f.Limite <= 0 || f.Limite > 500 {
		f.Limite = 100
	}
	q := `SELECT id, quando, usuario, modulo, registro_id, acao, resumo, coalesce(antes, ''), coalesce(depois, '') FROM auditoria`
	if len(cond) > 0 {
		q += " WHERE " + strings.Join(cond, " AND ")
	}
	rows, err := b.db.QueryContext(ctx, q+" ORDER BY id DESC LIMIT ?", append(args, f.Limite)...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []Evento{}
	for rows.Next() {
		var e Evento
		var antes, depois string
		if err := rows.Scan(&e.ID, &e.Quando, &e.Usuario, &e.Modulo, &e.RegistroID, &e.Acao, &e.Resumo, &antes, &depois); err != nil {
			return nil, err
		}
		if antes != "" {
			e.Antes = json.RawMessage(antes)
		}
		if depois != "" {
			e.Depois = json.RawMessage(depois)
		}
		out = append(out, e)
	}
	return out, rows.Err()
}

// Versao muda a cada alteração gravada: as telas abertas comparam para saber se precisam recarregar.
func (b *Banco) Versao(ctx context.Context) (int64, error) {
	var v int64
	err := b.db.QueryRowContext(ctx, `SELECT coalesce(max(id), 0) FROM auditoria`).Scan(&v)
	return v, err
}

// Backup grava uma cópia consistente do banco em destino (sem parar o sistema).
func (b *Banco) Backup(ctx context.Context, destino string) error {
	os.Remove(destino) // VACUUM INTO não sobrescreve
	_, err := b.db.ExecContext(ctx, `VACUUM INTO ?`, destino)
	return err
}
