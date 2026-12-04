// Painel: BI e gestão de dados (B2B, B2C, Estoque, Financeiro, Postes e SWAP) num só executável.
package main

import (
	"compress/gzip"
	"context"
	"embed"
	"encoding/csv"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"io"
	"io/fs"
	"log/slog"
	"net/http"
	"os"
	"os/signal"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"syscall"
	"time"

	"painel/internal/banco"
	"painel/internal/demo"
	"painel/internal/modulo"
	"painel/internal/planilha"
)

//go:embed web
var webFS embed.FS

const maxUpload = 50 << 20

type app struct{ db *banco.Banco }

func main() {
	addr := flag.String("addr", ":8080", "endereço HTTP")
	dbPath := flag.String("db", "dados.db", "arquivo SQLite")
	semDemo := flag.Bool("sem-demo", false, "não carregar dados de demonstração num banco vazio")
	dev := flag.Bool("dev", false, "servir web/ direto do disco (edite e recarregue o navegador, sem recompilar)")
	flag.Parse()

	db, err := banco.Abrir(*dbPath, modulo.Todos)
	if err != nil {
		slog.Error("abrindo banco", "err", err)
		os.Exit(1)
	}
	defer db.Fechar()
	if !*semDemo {
		if err := semear(context.Background(), db); err != nil {
			slog.Error("dados de demonstração", "err", err)
		}
	}

	srv := &http.Server{Addr: *addr, Handler: rotas(&app{db}, *dev), ReadHeaderTimeout: 10 * time.Second}
	go func() {
		slog.Info("servidor no ar", "endereço", "http://localhost"+*addr)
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

func rotas(a *app, dev bool) http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("GET /api/modulos", func(w http.ResponseWriter, r *http.Request) { writeJSON(w, 200, modulo.Todos) })
	mux.HandleFunc("GET /api/m/{mod}/linhas", a.comModulo(a.linhas))
	mux.HandleFunc("POST /api/m/{mod}/linhas", a.comModulo(a.criar))
	mux.HandleFunc("PUT /api/m/{mod}/linhas/{id}", a.comModulo(a.atualizar))
	mux.HandleFunc("POST /api/m/{mod}/excluir", a.comModulo(a.excluir))
	mux.HandleFunc("POST /api/m/{mod}/previa", a.comModulo(a.previa))
	mux.HandleFunc("POST /api/m/{mod}/importar", a.comModulo(a.importar))
	mux.HandleFunc("GET /api/m/{mod}/lotes", a.comModulo(a.lotes))
	mux.HandleFunc("DELETE /api/m/{mod}/lotes/{id}", a.comModulo(a.excluirLote))
	mux.HandleFunc("GET /api/m/{mod}/exportar", a.comModulo(a.exportar))
	mux.HandleFunc("GET /api/m/{mod}/modelo", a.comModulo(a.modelo))
	mux.HandleFunc("GET /healthz", func(w http.ResponseWriter, r *http.Request) { w.Write([]byte("ok")) })
	var web fs.FS = os.DirFS("web")
	if !dev {
		web, _ = fs.Sub(webFS, "web")
	}
	arquivos := http.FileServerFS(web)
	mux.Handle("GET /", http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if strings.HasPrefix(r.URL.Path, "/vendor/") {
			w.Header().Set("Cache-Control", "public, max-age=604800")
		} else {
			w.Header().Set("Cache-Control", "no-cache")
		}
		arquivos.ServeHTTP(w, r)
	}))
	return logar(comprimir(mux))
}

// semear carrega a demonstração nos módulos que estiverem vazios.
func semear(ctx context.Context, db *banco.Banco) error {
	for id, regs := range demo.Gerar(time.Now()) {
		m := modulo.PorID(id)
		if n, err := db.Contar(ctx, m); err != nil || n > 0 {
			continue
		}
		conv := make([]map[string]any, 0, len(regs))
		for _, r := range regs {
			c, err := m.ConverterRegistro(r)
			if err != nil {
				return fmt.Errorf("%s: %w", id, err)
			}
			conv = append(conv, c)
		}
		if _, err := db.SalvarLote(ctx, m, "demonstração", banco.Acrescentar, conv, 0); err != nil {
			return err
		}
		slog.Info("demonstração carregada", "módulo", id, "registros", len(conv))
	}
	return nil
}

type handlerModulo func(http.ResponseWriter, *http.Request, *modulo.Modulo)

func (a *app) comModulo(h handlerModulo) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		m := modulo.PorID(r.PathValue("mod"))
		if m == nil {
			erro(w, 404, "módulo inexistente")
			return
		}
		h(w, r, m)
	}
}

func (a *app) linhas(w http.ResponseWriter, r *http.Request, m *modulo.Modulo) {
	cab, linhas, err := a.db.Linhas(r.Context(), m)
	responder(w, r, map[string]any{"colunas": cab, "linhas": linhas}, err)
}

func lerRegistro(w http.ResponseWriter, r *http.Request, m *modulo.Modulo) (map[string]any, bool) {
	var in map[string]any
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 1<<20)).Decode(&in); err != nil {
		erro(w, 400, "JSON inválido")
		return nil, false
	}
	reg, err := m.ConverterRegistro(in)
	if err != nil {
		erro(w, 422, err.Error())
		return nil, false
	}
	return reg, true
}

func (a *app) criar(w http.ResponseWriter, r *http.Request, m *modulo.Modulo) {
	reg, ok := lerRegistro(w, r, m)
	if !ok {
		return
	}
	id, err := a.db.Inserir(r.Context(), m, reg)
	if err != nil {
		responder(w, r, nil, err)
		return
	}
	writeJSON(w, 201, map[string]any{"id": id})
}

func (a *app) atualizar(w http.ResponseWriter, r *http.Request, m *modulo.Modulo) {
	id, err := strconv.ParseInt(r.PathValue("id"), 10, 64)
	if err != nil {
		erro(w, 400, "id inválido")
		return
	}
	reg, ok := lerRegistro(w, r, m)
	if !ok {
		return
	}
	responder(w, r, map[string]bool{"ok": true}, a.db.Atualizar(r.Context(), m, id, reg))
}

func (a *app) excluir(w http.ResponseWriter, r *http.Request, m *modulo.Modulo) {
	var in struct{ IDs []int64 }
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 1<<20)).Decode(&in); err != nil {
		erro(w, 400, "JSON inválido")
		return
	}
	n, err := a.db.Excluir(r.Context(), m, in.IDs)
	if err != nil && !strings.Contains(err.Error(), "informe") {
		responder(w, r, nil, err)
		return
	} else if err != nil {
		erro(w, 400, err.Error())
		return
	}
	writeJSON(w, 200, map[string]int64{"excluidos": n})
}

// lerArquivo extrai a planilha do formulário multipart.
func lerArquivo(w http.ResponseWriter, r *http.Request) (*planilha.Tabela, string, bool) {
	r.Body = http.MaxBytesReader(w, r.Body, maxUpload)
	if err := r.ParseMultipartForm(16 << 20); err != nil {
		erro(w, 400, "arquivo grande demais ou envio inválido (máx. 50 MB)")
		return nil, "", false
	}
	f, h, err := r.FormFile("arquivo")
	if err != nil {
		erro(w, 400, "envie o arquivo no campo 'arquivo'")
		return nil, "", false
	}
	defer f.Close()
	t, err := planilha.Ler(h.Filename, f)
	if err != nil {
		erro(w, 422, err.Error())
		return nil, "", false
	}
	return t, filepath.Base(h.Filename), true
}

// mapaDoForm usa o mapeamento escolhido pelo usuário (JSON {campo: índice}) ou o automático.
func mapaDoForm(r *http.Request, m *modulo.Modulo, cab []string) (map[string]int, error) {
	mapa := m.Mapear(cab)
	if s := r.FormValue("mapa"); s != "" {
		var escolhido map[string]int
		if err := json.Unmarshal([]byte(s), &escolhido); err != nil {
			return nil, errors.New("mapeamento de colunas inválido")
		}
		for _, c := range m.Campos {
			if i, ok := escolhido[c.Chave]; ok {
				if i < -1 || i >= len(cab) {
					return nil, fmt.Errorf("coluna inexistente para %s", c.Rotulo)
				}
				mapa[c.Chave] = i
			}
		}
	}
	return mapa, nil
}

func (a *app) previa(w http.ResponseWriter, r *http.Request, m *modulo.Modulo) {
	t, _, ok := lerArquivo(w, r)
	if !ok {
		return
	}
	mapa, err := mapaDoForm(r, m, t.Cabecalho)
	if err != nil {
		erro(w, 400, err.Error())
		return
	}
	resp := map[string]any{"cabecalho": t.Cabecalho, "mapa": mapa, "total": len(t.Linhas), "amostra": t.Linhas[:min(len(t.Linhas), 5)]}
	if res, err := m.ConverterLinhas(t.Linhas, t.Numeros, mapa); err != nil {
		resp["problema"] = err.Error()
	} else {
		resp["validas"], resp["rejeitadas"], resp["erros"] = len(res.Registros), res.Rejeitadas, primeiros(res.Erros, 20)
	}
	writeJSON(w, 200, resp)
}

func (a *app) importar(w http.ResponseWriter, r *http.Request, m *modulo.Modulo) {
	t, nome, ok := lerArquivo(w, r)
	if !ok {
		return
	}
	mapa, err := mapaDoForm(r, m, t.Cabecalho)
	if err != nil {
		erro(w, 400, err.Error())
		return
	}
	modo := r.FormValue("modo")
	if modo != banco.Substituir {
		modo = banco.Acrescentar
	}
	res, err := m.ConverterLinhas(t.Linhas, t.Numeros, mapa)
	if err != nil {
		erro(w, 422, err.Error())
		return
	}
	if len(res.Registros) == 0 {
		writeJSON(w, 422, map[string]any{"erro": "nenhuma linha válida", "erros": primeiros(res.Erros, 20)})
		return
	}
	lote, err := a.db.SalvarLote(r.Context(), m, nome, modo, res.Registros, res.Rejeitadas)
	if err != nil {
		responder(w, r, nil, err)
		return
	}
	slog.Info("importação", "módulo", m.ID, "arquivo", nome, "modo", modo, "ok", len(res.Registros), "rejeitadas", res.Rejeitadas)
	writeJSON(w, 201, map[string]any{"lote": lote, "importadas": len(res.Registros), "rejeitadas": res.Rejeitadas, "erros": primeiros(res.Erros, 20)})
}

func (a *app) lotes(w http.ResponseWriter, r *http.Request, m *modulo.Modulo) {
	l, err := a.db.Lotes(r.Context(), m)
	responder(w, r, l, err)
}

func (a *app) excluirLote(w http.ResponseWriter, r *http.Request, m *modulo.Modulo) {
	id, err := strconv.ParseInt(r.PathValue("id"), 10, 64)
	if err != nil {
		erro(w, 400, "id inválido")
		return
	}
	responder(w, r, map[string]bool{"ok": true}, a.db.ExcluirLote(r.Context(), m, id))
}

// exportar gera CSV no padrão do Excel brasileiro (; e vírgula decimal).
func (a *app) exportar(w http.ResponseWriter, r *http.Request, m *modulo.Modulo) {
	cab, linhas, err := a.db.Linhas(r.Context(), m)
	if err != nil {
		responder(w, r, nil, err)
		return
	}
	cw := iniciarCSV(w, m.ID+".csv")
	rot := []string{}
	for _, c := range m.Campos {
		rot = append(rot, c.Rotulo)
	}
	cw.Write(rot)
	for _, l := range linhas {
		reg := make([]string, 0, len(m.Campos))
		for i, v := range l[len(cab)-len(m.Campos):] {
			reg = append(reg, formatar(m.Campos[i], v))
		}
		cw.Write(reg)
	}
	cw.Flush()
}

func (a *app) modelo(w http.ResponseWriter, r *http.Request, m *modulo.Modulo) {
	cw := iniciarCSV(w, "modelo-"+m.ID+".csv")
	rot := []string{}
	for _, c := range m.Campos {
		rot = append(rot, c.Rotulo)
	}
	cw.Write(rot)
	cw.Flush()
}

func iniciarCSV(w http.ResponseWriter, nome string) *csv.Writer {
	w.Header().Set("Content-Type", "text/csv; charset=utf-8")
	w.Header().Set("Content-Disposition", `attachment; filename="`+nome+`"`)
	w.Write([]byte{0xEF, 0xBB, 0xBF})
	cw := csv.NewWriter(w)
	cw.Comma = ';'
	return cw
}

func formatar(c modulo.Campo, v any) string {
	switch x := v.(type) {
	case nil:
		return ""
	case float64:
		return strings.Replace(strconv.FormatFloat(x, 'f', -1, 64), ".", ",", 1)
	case int64:
		return strconv.FormatInt(x, 10)
	case string:
		if c.Tipo == modulo.Data && len(x) == 10 {
			return x[8:10] + "/" + x[5:7] + "/" + x[:4]
		}
		return x
	}
	return fmt.Sprint(v)
}

func primeiros(xs []string, n int) []string {
	if xs == nil {
		return []string{}
	}
	return xs[:min(len(xs), n)]
}

func responder(w http.ResponseWriter, r *http.Request, v any, err error) {
	switch {
	case errors.Is(err, banco.ErrNaoEncontrado):
		erro(w, 404, "registro não encontrado")
	case err != nil:
		slog.Error("requisição", "método", r.Method, "path", r.URL.Path, "err", err)
		erro(w, 500, "erro interno")
	default:
		writeJSON(w, 200, v)
	}
}

func erro(w http.ResponseWriter, code int, msg string) {
	writeJSON(w, code, map[string]string{"erro": msg})
}

func writeJSON(w http.ResponseWriter, code int, v any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(code)
	json.NewEncoder(w).Encode(v)
}

// ---- middlewares ----

type statusWriter struct {
	http.ResponseWriter
	status int
}

func (s *statusWriter) WriteHeader(c int) { s.status = c; s.ResponseWriter.WriteHeader(c) }

func logar(h http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		t, sw := time.Now(), &statusWriter{w, 200}
		h.ServeHTTP(sw, r)
		if strings.HasPrefix(r.URL.Path, "/api/") {
			slog.Info("http", "método", r.Method, "path", r.URL.Path, "status", sw.status, "ms", time.Since(t).Milliseconds())
		}
	})
}

var gzPool = sync.Pool{New: func() any { w, _ := gzip.NewWriterLevel(io.Discard, gzip.BestSpeed); return w }}

type gzWriter struct {
	http.ResponseWriter
	gz *gzip.Writer
}

func (g *gzWriter) Write(b []byte) (int, error) { return g.gz.Write(b) }
func (g *gzWriter) WriteHeader(c int) {
	g.Header().Del("Content-Length")
	g.ResponseWriter.WriteHeader(c)
}

// comprimir aplica gzip em JSON, JS e CSS (os dados do BI caem para ~15% do tamanho).
func comprimir(h http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if !strings.Contains(r.Header.Get("Accept-Encoding"), "gzip") || strings.HasSuffix(r.URL.Path, "/exportar") || strings.HasSuffix(r.URL.Path, "/modelo") {
			h.ServeHTTP(w, r)
			return
		}
		gz := gzPool.Get().(*gzip.Writer)
		defer gzPool.Put(gz)
		gz.Reset(w)
		defer gz.Close()
		w.Header().Set("Content-Encoding", "gzip")
		w.Header().Add("Vary", "Accept-Encoding")
		h.ServeHTTP(&gzWriter{w, gz}, r)
	})
}
