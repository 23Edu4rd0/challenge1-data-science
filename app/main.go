// Servidor do painel Alura Store: serve o front-end e a API de gestão de dados.
package main

import (
	"context"
	"embed"
	"encoding/json"
	"errors"
	"flag"
	"io/fs"
	"log/slog"
	"net/http"
	"os"
	"os/signal"
	"path/filepath"
	"strconv"
	"strings"
	"syscall"
	"time"

	"alurastore/internal/importer"
	"alurastore/internal/store"
)

//go:embed web
var webFS embed.FS

const maxUpload = 50 << 20 // 50 MB

type app struct{ db *store.Store }

func main() {
	addr := flag.String("addr", ":8080", "endereço HTTP")
	dbPath := flag.String("db", "dados.db", "arquivo SQLite")
	seed := flag.String("seed", "../base-de-dados-challenge-1", "pasta com loja_*.csv carregados se o banco estiver vazio")
	flag.Parse()

	db, err := store.Abrir(*dbPath)
	if err != nil {
		slog.Error("abrindo banco", "err", err)
		os.Exit(1)
	}
	defer db.Fechar()
	if err := semear(db, *seed); err != nil {
		slog.Warn("carga inicial", "err", err)
	}

	a := &app{db}
	mux := http.NewServeMux()
	mux.HandleFunc("GET /api/painel", a.painel)
	mux.HandleFunc("GET /api/importacoes", a.importacoes)
	mux.HandleFunc("POST /api/importacoes", a.importar)
	mux.HandleFunc("DELETE /api/importacoes/{id}", a.excluirImportacao)
	mux.HandleFunc("GET /api/vendas", a.vendas)
	mux.HandleFunc("DELETE /api/vendas/{id}", a.excluirVenda)
	mux.HandleFunc("GET /healthz", func(w http.ResponseWriter, r *http.Request) { w.Write([]byte("ok")) })
	web, _ := fs.Sub(webFS, "web")
	mux.Handle("GET /", http.FileServerFS(web))

	srv := &http.Server{Addr: *addr, Handler: logar(mux), ReadHeaderTimeout: 10 * time.Second}
	go func() {
		slog.Info("servidor no ar", "addr", *addr)
		if err := srv.ListenAndServe(); !errors.Is(err, http.ErrServerClosed) {
			slog.Error("servidor", "err", err)
			os.Exit(1)
		}
	}()
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	<-ctx.Done()
	sctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	srv.Shutdown(sctx)
}

// semear carrega os CSVs de exemplo na primeira execução.
func semear(db *store.Store, dir string) error {
	ctx := context.Background()
	if vazio, err := db.Vazio(ctx); err != nil || !vazio {
		return err
	}
	arqs, _ := filepath.Glob(filepath.Join(dir, "loja_*.csv"))
	for _, p := range arqs {
		f, err := os.Open(p)
		if err != nil {
			return err
		}
		r, err := importer.Ler(p, f)
		f.Close()
		if err != nil {
			return err
		}
		nome := strings.TrimSuffix(filepath.Base(p), ".csv")
		loja := "Loja " + strings.TrimPrefix(nome, "loja_")
		if _, err := db.Salvar(ctx, filepath.Base(p), loja, r); err != nil {
			return err
		}
		slog.Info("carga inicial", "arquivo", p, "vendas", len(r.Vendas))
	}
	return nil
}

func (a *app) painel(w http.ResponseWriter, r *http.Request) {
	p, err := a.db.Painel(r.Context())
	responder(w, r, p, err)
}

func (a *app) importacoes(w http.ResponseWriter, r *http.Request) {
	l, err := a.db.Importacoes(r.Context())
	responder(w, r, l, err)
}

func (a *app) importar(w http.ResponseWriter, r *http.Request) {
	r.Body = http.MaxBytesReader(w, r.Body, maxUpload)
	if err := r.ParseMultipartForm(8 << 20); err != nil {
		erro(w, http.StatusBadRequest, "arquivo grande demais ou envio inválido (máx. 50 MB)")
		return
	}
	loja := strings.TrimSpace(r.FormValue("loja"))
	if loja == "" || len(loja) > 60 {
		erro(w, http.StatusBadRequest, "informe o nome da loja (até 60 caracteres)")
		return
	}
	f, h, err := r.FormFile("arquivo")
	if err != nil {
		erro(w, http.StatusBadRequest, "envie um arquivo no campo 'arquivo'")
		return
	}
	defer f.Close()
	res, err := importer.Ler(h.Filename, f)
	if err != nil {
		erro(w, http.StatusUnprocessableEntity, err.Error())
		return
	}
	if len(res.Vendas) == 0 {
		writeJSON(w, http.StatusUnprocessableEntity, map[string]any{"erro": "nenhuma linha válida no arquivo", "detalhes": res.Erros})
		return
	}
	id, err := a.db.Salvar(r.Context(), filepath.Base(h.Filename), loja, res)
	if err != nil {
		responder(w, r, nil, err)
		return
	}
	slog.Info("importação", "id", id, "arquivo", h.Filename, "loja", loja, "ok", len(res.Vendas), "rejeitadas", res.Rejeitadas)
	writeJSON(w, http.StatusCreated, map[string]any{"id": id, "importadas": len(res.Vendas), "rejeitadas": res.Rejeitadas, "erros": res.Erros})
}

func (a *app) excluirImportacao(w http.ResponseWriter, r *http.Request) {
	excluir(w, r, a.db.ExcluirImportacao)
}

func (a *app) excluirVenda(w http.ResponseWriter, r *http.Request) {
	excluir(w, r, a.db.ExcluirVenda)
}

func excluir(w http.ResponseWriter, r *http.Request, fn func(context.Context, int64) (bool, error)) {
	id, err := strconv.ParseInt(r.PathValue("id"), 10, 64)
	if err != nil {
		erro(w, http.StatusBadRequest, "id inválido")
		return
	}
	ok, err := fn(r.Context(), id)
	if err == nil && !ok {
		erro(w, http.StatusNotFound, "não encontrado")
		return
	}
	responder(w, r, map[string]bool{"ok": true}, err)
}

func (a *app) vendas(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()
	pag, _ := strconv.Atoi(q.Get("pagina"))
	tam, _ := strconv.Atoi(q.Get("tamanho"))
	p, err := a.db.ListarVendas(r.Context(), q.Get("loja"), q.Get("busca"), pag, max(tam, 25))
	responder(w, r, p, err)
}

func responder(w http.ResponseWriter, r *http.Request, v any, err error) {
	if err != nil {
		slog.Error("requisição", "path", r.URL.Path, "err", err)
		erro(w, http.StatusInternalServerError, "erro interno")
		return
	}
	writeJSON(w, http.StatusOK, v)
}

func erro(w http.ResponseWriter, code int, msg string) { writeJSON(w, code, map[string]string{"erro": msg}) }

func writeJSON(w http.ResponseWriter, code int, v any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(code)
	json.NewEncoder(w).Encode(v)
}

func logar(h http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		t := time.Now()
		h.ServeHTTP(w, r)
		if strings.HasPrefix(r.URL.Path, "/api/") {
			slog.Info("http", "método", r.Method, "path", r.URL.Path, "ms", time.Since(t).Milliseconds())
		}
	})
}
