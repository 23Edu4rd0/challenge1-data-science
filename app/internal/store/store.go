// Package store guarda as vendas em SQLite e calcula os agregados do painel.
package store

import (
	"context"
	"database/sql"
	"fmt"
	"strings"
	"time"

	"alurastore/internal/importer"

	_ "modernc.org/sqlite"
)

type Store struct{ db *sql.DB }

const schema = `
CREATE TABLE IF NOT EXISTS importacoes (
  id         INTEGER PRIMARY KEY,
  arquivo    TEXT NOT NULL,
  loja       TEXT NOT NULL,
  linhas     INTEGER NOT NULL,
  rejeitadas INTEGER NOT NULL,
  criado_em  TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS vendas (
  id            INTEGER PRIMARY KEY,
  importacao_id INTEGER NOT NULL REFERENCES importacoes(id) ON DELETE CASCADE,
  loja       TEXT NOT NULL,
  produto    TEXT NOT NULL,
  categoria  TEXT NOT NULL,
  preco      REAL NOT NULL CHECK (preco >= 0),
  frete      REAL NOT NULL,
  data       TEXT NOT NULL,
  vendedor   TEXT NOT NULL,
  estado     TEXT NOT NULL,
  avaliacao  INTEGER NOT NULL CHECK (avaliacao BETWEEN 0 AND 5),
  pagamento  TEXT NOT NULL,
  parcelas   INTEGER NOT NULL,
  lat REAL, lon REAL
);
CREATE INDEX IF NOT EXISTS ix_vendas_loja ON vendas(loja);
CREATE INDEX IF NOT EXISTS ix_vendas_importacao ON vendas(importacao_id);`

func Abrir(caminho string) (*Store, error) {
	db, err := sql.Open("sqlite", caminho+"?_pragma=foreign_keys(1)&_pragma=journal_mode(WAL)&_pragma=busy_timeout(5000)")
	if err != nil {
		return nil, err
	}
	db.SetMaxOpenConns(1) // SQLite: um escritor; evita "database is locked"
	if _, err := db.Exec(schema); err != nil {
		return nil, fmt.Errorf("criando schema: %w", err)
	}
	return &Store{db}, nil
}

func (s *Store) Fechar() error { return s.db.Close() }

// Salvar grava uma importação inteira numa única transação: ou entra tudo, ou nada.
func (s *Store) Salvar(ctx context.Context, arquivo, loja string, r *importer.Resultado) (int64, error) {
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return 0, err
	}
	defer tx.Rollback()
	res, err := tx.ExecContext(ctx, `INSERT INTO importacoes(arquivo,loja,linhas,rejeitadas,criado_em) VALUES(?,?,?,?,?)`,
		arquivo, loja, len(r.Vendas), r.Rejeitadas, time.Now().UTC().Format(time.RFC3339))
	if err != nil {
		return 0, err
	}
	id, _ := res.LastInsertId()
	st, err := tx.PrepareContext(ctx, `INSERT INTO vendas(importacao_id,loja,produto,categoria,preco,frete,data,vendedor,estado,avaliacao,pagamento,parcelas,lat,lon)
		VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
	if err != nil {
		return 0, err
	}
	defer st.Close()
	for _, v := range r.Vendas {
		if _, err := st.ExecContext(ctx, id, loja, v.Produto, v.Categoria, v.Preco, v.Frete, v.Data.Format("2006-01-02"),
			v.Vendedor, v.Estado, v.Avaliacao, v.Pagamento, v.Parcelas, v.Lat, v.Lon); err != nil {
			return 0, err
		}
	}
	return id, tx.Commit()
}

func (s *Store) Vazio(ctx context.Context) (bool, error) {
	var n int
	err := s.db.QueryRowContext(ctx, `SELECT count(*) FROM importacoes`).Scan(&n)
	return n == 0, err
}

type Importacao struct {
	ID         int64  `json:"id"`
	Arquivo    string `json:"arquivo"`
	Loja       string `json:"loja"`
	Linhas     int    `json:"linhas"`
	Rejeitadas int    `json:"rejeitadas"`
	CriadoEm   string `json:"criado_em"`
}

func (s *Store) Importacoes(ctx context.Context) ([]Importacao, error) {
	rows, err := s.db.QueryContext(ctx, `SELECT id,arquivo,loja,linhas,rejeitadas,criado_em FROM importacoes ORDER BY id DESC`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []Importacao{}
	for rows.Next() {
		var i Importacao
		if err := rows.Scan(&i.ID, &i.Arquivo, &i.Loja, &i.Linhas, &i.Rejeitadas, &i.CriadoEm); err != nil {
			return nil, err
		}
		out = append(out, i)
	}
	return out, rows.Err()
}

// ExcluirImportacao remove a importação e (por cascata) todas as suas vendas.
func (s *Store) ExcluirImportacao(ctx context.Context, id int64) (bool, error) {
	r, err := s.db.ExecContext(ctx, `DELETE FROM importacoes WHERE id=?`, id)
	if err != nil {
		return false, err
	}
	n, _ := r.RowsAffected()
	return n > 0, nil
}

func (s *Store) ExcluirVenda(ctx context.Context, id int64) (bool, error) {
	r, err := s.db.ExecContext(ctx, `DELETE FROM vendas WHERE id=?`, id)
	if err != nil {
		return false, err
	}
	n, _ := r.RowsAffected()
	return n > 0, nil
}

type Venda struct {
	ID        int64   `json:"id"`
	Loja      string  `json:"loja"`
	Produto   string  `json:"produto"`
	Categoria string  `json:"categoria"`
	Preco     float64 `json:"preco"`
	Frete     float64 `json:"frete"`
	Data      string  `json:"data"`
	Vendedor  string  `json:"vendedor"`
	Estado    string  `json:"estado"`
	Avaliacao int     `json:"avaliacao"`
	Pagamento string  `json:"pagamento"`
}

type Pagina struct {
	Total  int     `json:"total"`
	Vendas []Venda `json:"vendas"`
}

// ListarVendas filtra por loja e texto livre (produto, categoria, vendedor), com paginação limitada.
func (s *Store) ListarVendas(ctx context.Context, loja, busca string, pagina, tamanho int) (*Pagina, error) {
	tamanho = min(max(tamanho, 1), 200)
	pagina = max(pagina, 1)
	where, args := []string{"1=1"}, []any{}
	if loja != "" {
		where, args = append(where, "loja=?"), append(args, loja)
	}
	if busca != "" {
		b := "%" + strings.ToLower(busca) + "%"
		where = append(where, "(lower(produto) LIKE ? OR categoria LIKE ? OR lower(vendedor) LIKE ?)")
		args = append(args, b, b, b)
	}
	w := strings.Join(where, " AND ")
	p := &Pagina{Vendas: []Venda{}}
	if err := s.db.QueryRowContext(ctx, `SELECT count(*) FROM vendas WHERE `+w, args...).Scan(&p.Total); err != nil {
		return nil, err
	}
	rows, err := s.db.QueryContext(ctx, `SELECT id,loja,produto,categoria,preco,frete,data,vendedor,estado,avaliacao,pagamento
		FROM vendas WHERE `+w+` ORDER BY data DESC, id DESC LIMIT ? OFFSET ?`, append(args, tamanho, (pagina-1)*tamanho)...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	for rows.Next() {
		var v Venda
		if err := rows.Scan(&v.ID, &v.Loja, &v.Produto, &v.Categoria, &v.Preco, &v.Frete, &v.Data, &v.Vendedor, &v.Estado, &v.Avaliacao, &v.Pagamento); err != nil {
			return nil, err
		}
		p.Vendas = append(p.Vendas, v)
	}
	return p, rows.Err()
}

// Resumo de uma loja, no formato que o front-end do painel consome.
type Resumo struct {
	Faturamento  float64            `json:"faturamento"`
	Vendas       int                `json:"vendas"`
	Ticket       float64            `json:"ticket"`
	Frete        float64            `json:"frete"`
	Avaliacao    float64            `json:"avaliacao"`
	Notas        map[string]float64 `json:"notas"`
	Categorias   map[string]float64 `json:"categorias"`
	FatCategoria map[string]float64 `json:"fat_categoria"`
	Mensal       map[string]float64 `json:"mensal"`
	Top          map[string]float64 `json:"top"`
	Bottom       map[string]float64 `json:"bottom"`
	Pagamento    map[string]float64 `json:"pagamento"`
	Estados      map[string]float64 `json:"estados"`
}

// Painel calcula tudo no SQLite com poucas consultas agrupadas por loja.
func (s *Store) Painel(ctx context.Context) (map[string]*Resumo, error) {
	out := map[string]*Resumo{}
	rows, err := s.db.QueryContext(ctx, `SELECT loja, sum(preco), count(*), avg(preco), avg(frete), avg(avaliacao) FROM vendas GROUP BY loja ORDER BY loja`)
	if err != nil {
		return nil, err
	}
	for rows.Next() {
		r := &Resumo{}
		var loja string
		if err := rows.Scan(&loja, &r.Faturamento, &r.Vendas, &r.Ticket, &r.Frete, &r.Avaliacao); err != nil {
			rows.Close()
			return nil, err
		}
		out[loja] = r
	}
	rows.Close()

	grupos := []struct {
		sql string
		dst func(*Resumo) *map[string]float64
	}{
		{`SELECT loja, CAST(avaliacao AS TEXT), count(*) FROM vendas GROUP BY 1,2`, func(r *Resumo) *map[string]float64 { return &r.Notas }},
		{`SELECT loja, categoria, count(*) FROM vendas GROUP BY 1,2`, func(r *Resumo) *map[string]float64 { return &r.Categorias }},
		{`SELECT loja, categoria, sum(preco) FROM vendas GROUP BY 1,2`, func(r *Resumo) *map[string]float64 { return &r.FatCategoria }},
		{`SELECT loja, substr(data,1,7), sum(preco) FROM vendas GROUP BY 1,2`, func(r *Resumo) *map[string]float64 { return &r.Mensal }},
		{`SELECT loja, pagamento, count(*) FROM vendas GROUP BY 1,2`, func(r *Resumo) *map[string]float64 { return &r.Pagamento }},
		{`SELECT loja, estado, count(*) FROM vendas GROUP BY 1,2`, func(r *Resumo) *map[string]float64 { return &r.Estados }},
		{`SELECT loja, produto, n FROM (SELECT loja, produto, count(*) n, row_number() OVER (PARTITION BY loja ORDER BY count(*) DESC, produto) rk FROM vendas GROUP BY 1,2) WHERE rk<=5`,
			func(r *Resumo) *map[string]float64 { return &r.Top }},
		{`SELECT loja, produto, n FROM (SELECT loja, produto, count(*) n, row_number() OVER (PARTITION BY loja ORDER BY count(*), produto) rk FROM vendas GROUP BY 1,2) WHERE rk<=5`,
			func(r *Resumo) *map[string]float64 { return &r.Bottom }},
	}
	for _, g := range grupos {
		rows, err := s.db.QueryContext(ctx, g.sql)
		if err != nil {
			return nil, err
		}
		for rows.Next() {
			var loja, k string
			var v float64
			if err := rows.Scan(&loja, &k, &v); err != nil {
				rows.Close()
				return nil, err
			}
			if r := out[loja]; r != nil {
				m := g.dst(r)
				if *m == nil {
					*m = map[string]float64{}
				}
				(*m)[k] = v
			}
		}
		rows.Close()
	}
	return out, nil
}
