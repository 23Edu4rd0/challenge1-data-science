// Painel: BI e gestão de dados de um provedor de internet num só executável.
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
	"net/url"
	"os"
	"os/signal"
	"path/filepath"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"sync"
	"syscall"
	"time"

	"painel/internal/banco"
	"painel/internal/demo"
	"painel/internal/modulo"
	"painel/internal/planilha"

	"github.com/xuri/excelize/v2"
)

//go:embed web
var webFS embed.FS

const maxUpload = 50 << 20

type app struct {
	db      *banco.Banco
	backups string // pasta das cópias automáticas ("" = desligado)
	manter  int
}

func main() {
	addr := flag.String("addr", ":8080", "endereço HTTP")
	dbPath := flag.String("db", "dados.db", "arquivo SQLite")
	semDemo := flag.Bool("sem-demo", false, "não carregar dados de demonstração num banco vazio")
	dev := flag.Bool("dev", false, "servir web/ direto do disco (edite e recarregue o navegador, sem recompilar)")
	pastaBackups := flag.String("backups", "backups", "pasta das cópias automáticas do banco (vazio desliga)")
	horas := flag.Int("backup-horas", 24, "intervalo entre cópias automáticas, em horas")
	manter := flag.Int("backup-manter", 14, "quantas cópias automáticas manter")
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

	a := &app{db: db, backups: *pastaBackups, manter: *manter}
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	if a.backups != "" && *horas > 0 {
		go a.agendarBackups(ctx, time.Duration(*horas)*time.Hour)
	}
	srv := &http.Server{Addr: *addr, Handler: rotas(a, *dev), ReadHeaderTimeout: 10 * time.Second}
	go func() {
		slog.Info("servidor no ar", "endereço", "http://localhost"+*addr)
		if err := srv.ListenAndServe(); !errors.Is(err, http.ErrServerClosed) {
			slog.Error("servidor", "err", err)
			os.Exit(1)
		}
	}()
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
	mux.HandleFunc("POST /api/m/{mod}/editar-massa", a.comModulo(a.editarMassa))
	mux.HandleFunc("GET /api/m/{mod}/exportar", a.comModulo(a.exportar))
	mux.HandleFunc("POST /api/m/{mod}/exportar", a.comModulo(a.exportar))
	mux.HandleFunc("GET /api/atividade", a.atividade)
	mux.HandleFunc("GET /api/versao", a.versao)
	mux.HandleFunc("GET /api/backup", a.baixarBackup)
	mux.HandleFunc("GET /api/backups", a.listarBackups)
	mux.HandleFunc("POST /api/backups", a.criarBackup)
	mux.HandleFunc("GET /api/backups/{nome}", a.baixarBackupSalvo)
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
		if _, err := db.SalvarLote(ctx, m, "sistema", "demonstração", banco.Acrescentar, conv, 0); err != nil {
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
	id, err := a.db.Inserir(r.Context(), m, quem(r), reg)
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
	responder(w, r, map[string]bool{"ok": true}, a.db.Atualizar(r.Context(), m, quem(r), id, reg))
}

func (a *app) excluir(w http.ResponseWriter, r *http.Request, m *modulo.Modulo) {
	var in struct{ IDs []int64 }
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 1<<20)).Decode(&in); err != nil {
		erro(w, 400, "JSON inválido")
		return
	}
	n, err := a.db.Excluir(r.Context(), m, quem(r), in.IDs)
	responder(w, r, map[string]int64{"excluidos": n}, err)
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
	lote, err := a.db.SalvarLote(r.Context(), m, quem(r), nome, modo, res.Registros, res.Rejeitadas)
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
	responder(w, r, map[string]bool{"ok": true}, a.db.ExcluirLote(r.Context(), m, quem(r), id))
}

// exportar devolve os registros em CSV (padrão do Excel brasileiro: ; e vírgula decimal) ou em .xlsx.
// GET exporta tudo; POST com {"ids": [...], "formato": "xlsx"} exporta só o que está filtrado na tela.
func (a *app) exportar(w http.ResponseWriter, r *http.Request, m *modulo.Modulo) {
	formato := r.URL.Query().Get("formato")
	var so map[int64]bool
	if r.Method == http.MethodPost {
		var in struct {
			IDs     []int64
			Formato string
		}
		if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 8<<20)).Decode(&in); err != nil {
			erro(w, 400, "JSON inválido")
			return
		}
		formato, so = in.Formato, make(map[int64]bool, len(in.IDs))
		for _, id := range in.IDs {
			so[id] = true
		}
	}
	cab, linhas, err := a.db.Linhas(r.Context(), m)
	if err != nil {
		responder(w, r, nil, err)
		return
	}
	ini := len(cab) - len(m.Campos)
	var regs [][]any
	for _, l := range linhas {
		if so == nil || so[l[0].(int64)] {
			regs = append(regs, l[ini:])
		}
	}
	rot := make([]string, len(m.Campos))
	for i, c := range m.Campos {
		rot[i] = c.Rotulo
	}
	nome := m.ID + "-" + time.Now().Format("2006-01-02")
	if formato == "xlsx" {
		if err := escreverXLSX(w, nome+".xlsx", m, rot, regs); err != nil {
			slog.Error("exportando xlsx", "err", err)
		}
		return
	}
	cw := iniciarCSV(w, nome+".csv")
	cw.Write(rot)
	for _, l := range regs {
		reg := make([]string, len(m.Campos))
		for i, v := range l {
			reg[i] = formatar(m.Campos[i], v)
		}
		cw.Write(reg)
	}
	cw.Flush()
}

// escreverXLSX gera a planilha com tipos de verdade (números somáveis, datas de Excel) e cabeçalho congelado.
func escreverXLSX(w http.ResponseWriter, nome string, m *modulo.Modulo, rot []string, regs [][]any) error {
	f := excelize.NewFile()
	defer f.Close()
	aba := "Dados"
	f.SetSheetName("Sheet1", aba)
	sw, err := f.NewStreamWriter(aba)
	if err != nil {
		return err
	}
	cabStyle, _ := f.NewStyle(&excelize.Style{Font: &excelize.Font{Bold: true, Color: "FFFFFF"}, Fill: excelize.Fill{Type: "pattern", Pattern: 1, Color: []string{"2A78D6"}}})
	dataFmt, horaFmt, moedaFmt := "dd/mm/yyyy", "dd/mm/yyyy hh:mm", `"R$" #,##0.00`
	sData, _ := f.NewStyle(&excelize.Style{CustomNumFmt: &dataFmt})
	sHora, _ := f.NewStyle(&excelize.Style{CustomNumFmt: &horaFmt})
	sMoeda, _ := f.NewStyle(&excelize.Style{CustomNumFmt: &moedaFmt})
	for i, c := range m.Campos {
		larg := float64(max(12, min(40, len(c.Rotulo)+4)))
		sw.SetColWidth(i+1, i+1, larg)
	}
	sw.SetPanes(&excelize.Panes{Freeze: true, YSplit: 1, TopLeftCell: "A2", ActivePane: "bottomLeft"})
	celulas := make([]any, len(rot))
	for i, t := range rot {
		celulas[i] = excelize.Cell{StyleID: cabStyle, Value: t}
	}
	sw.SetRow("A1", celulas)
	for n, l := range regs {
		celulas := make([]any, len(l))
		for i, v := range l {
			c := m.Campos[i]
			s, _ := v.(string)
			switch {
			case v == nil:
				celulas[i] = nil
			case c.Tipo == modulo.Data && len(s) == 10:
				t, _ := time.Parse("2006-01-02", s)
				celulas[i] = excelize.Cell{StyleID: sData, Value: t}
			case c.Tipo == modulo.DataHora && len(s) == 16:
				t, _ := time.Parse("2006-01-02 15:04", s)
				celulas[i] = excelize.Cell{StyleID: sHora, Value: t}
			case c.Tipo == modulo.Moeda:
				celulas[i] = excelize.Cell{StyleID: sMoeda, Value: v}
			default:
				celulas[i] = v
			}
		}
		cel, _ := excelize.CoordinatesToCellName(1, n+2)
		if err := sw.SetRow(cel, celulas); err != nil {
			return err
		}
	}
	if len(regs) > 0 {
		fim, _ := excelize.CoordinatesToCellName(len(rot), len(regs)+1)
		sw.AddTable(&excelize.Table{Range: "A1:" + fim, Name: "Dados", StyleName: "TableStyleLight9", ShowRowStripes: boolPtr(true)})
	}
	if err := sw.Flush(); err != nil {
		return err
	}
	w.Header().Set("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")
	w.Header().Set("Content-Disposition", `attachment; filename="`+nome+`"`)
	_, err = f.WriteTo(w)
	return err
}

func boolPtr(b bool) *bool { return &b }

// editarMassa aplica o mesmo valor num campo de vários registros: {"ids": [...], "campo": "status", "valor": "Concluída"}.
func (a *app) editarMassa(w http.ResponseWriter, r *http.Request, m *modulo.Modulo) {
	var in struct {
		IDs   []int64
		Campo string
		Valor any
	}
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 1<<20)).Decode(&in); err != nil {
		erro(w, 400, "JSON inválido")
		return
	}
	c, ok := m.Campo(in.Campo)
	if !ok {
		erro(w, 400, "campo inexistente")
		return
	}
	s := ""
	if in.Valor != nil {
		s = fmt.Sprint(in.Valor)
	}
	v, err := c.Converter(s)
	if err != nil {
		erro(w, 422, err.Error())
		return
	}
	n, err := a.db.EditarMassa(r.Context(), m, quem(r), in.IDs, c.Chave, v)
	responder(w, r, map[string]int64{"alterados": n}, err)
}

// ---- histórico, versão e cópias de segurança ----

func (a *app) atividade(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()
	f := banco.FiltroAtividade{Modulo: q.Get("modulo"), Usuario: q.Get("usuario")}
	f.RegistroID, _ = strconv.ParseInt(q.Get("registro"), 10, 64)
	f.Antes, _ = strconv.ParseInt(q.Get("antes"), 10, 64)
	f.Limite, _ = strconv.Atoi(q.Get("limite"))
	ev, err := a.db.Atividade(r.Context(), f)
	responder(w, r, ev, err)
}

func (a *app) versao(w http.ResponseWriter, r *http.Request) {
	v, err := a.db.Versao(r.Context())
	responder(w, r, map[string]int64{"versao": v}, err)
}

// baixarBackup gera uma cópia do banco na hora e a entrega para download.
func (a *app) baixarBackup(w http.ResponseWriter, r *http.Request) {
	tmp, err := os.MkdirTemp("", "painel-backup")
	if err != nil {
		responder(w, r, nil, err)
		return
	}
	defer os.RemoveAll(tmp)
	nome := "painel-" + time.Now().Format("2006-01-02_1504") + ".db"
	if err := a.db.Backup(r.Context(), filepath.Join(tmp, nome)); err != nil {
		responder(w, r, nil, err)
		return
	}
	enviarArquivoBanco(w, r, filepath.Join(tmp, nome), nome)
}

func enviarArquivoBanco(w http.ResponseWriter, r *http.Request, caminho, nome string) {
	w.Header().Set("Content-Type", "application/vnd.sqlite3")
	w.Header().Set("Content-Disposition", `attachment; filename="`+nome+`"`)
	http.ServeFile(w, r, caminho)
}

var nomeBackup = regexp.MustCompile(`^painel-[0-9]{4}-[0-9]{2}-[0-9]{2}_[0-9]{4,6}\.db$`)

type copia struct {
	Nome    string `json:"nome"`
	Tamanho int64  `json:"tamanho"`
	Criado  string `json:"criado"`
}

func (a *app) copias() ([]copia, error) {
	out := []copia{}
	if a.backups == "" {
		return out, nil
	}
	es, err := os.ReadDir(a.backups)
	if errors.Is(err, fs.ErrNotExist) {
		return out, nil
	} else if err != nil {
		return nil, err
	}
	for _, e := range es {
		if info, err := e.Info(); err == nil && nomeBackup.MatchString(e.Name()) {
			out = append(out, copia{e.Name(), info.Size(), info.ModTime().UTC().Format(time.RFC3339)})
		}
	}
	sort.Slice(out, func(i, j int) bool { return out[i].Nome > out[j].Nome })
	return out, nil
}

func (a *app) listarBackups(w http.ResponseWriter, r *http.Request) {
	cs, err := a.copias()
	responder(w, r, map[string]any{"pasta": a.backups, "ativo": a.backups != "", "manter": a.manter, "copias": cs}, err)
}

func (a *app) criarBackup(w http.ResponseWriter, r *http.Request) {
	if a.backups == "" {
		erro(w, 400, "cópias automáticas desligadas (opção -backups)")
		return
	}
	c, err := a.fazerBackup(r.Context())
	responder(w, r, c, err)
}

func (a *app) baixarBackupSalvo(w http.ResponseWriter, r *http.Request) {
	nome := r.PathValue("nome")
	if a.backups == "" || !nomeBackup.MatchString(nome) {
		erro(w, 404, "cópia não encontrada")
		return
	}
	caminho := filepath.Join(a.backups, nome)
	if _, err := os.Stat(caminho); err != nil {
		erro(w, 404, "cópia não encontrada")
		return
	}
	enviarArquivoBanco(w, r, caminho, nome)
}

// fazerBackup grava uma cópia na pasta e apaga as mais antigas além de "manter".
func (a *app) fazerBackup(ctx context.Context) (copia, error) {
	if err := os.MkdirAll(a.backups, 0o755); err != nil {
		return copia{}, err
	}
	nome := "painel-" + time.Now().Format("2006-01-02_150405") + ".db"
	caminho := filepath.Join(a.backups, nome)
	if err := a.db.Backup(ctx, caminho); err != nil {
		return copia{}, err
	}
	cs, err := a.copias()
	if err != nil {
		return copia{}, err
	}
	for _, c := range cs[min(len(cs), max(a.manter, 1)):] {
		os.Remove(filepath.Join(a.backups, c.Nome))
	}
	info, _ := os.Stat(caminho)
	slog.Info("backup gravado", "arquivo", caminho)
	return copia{nome, info.Size(), info.ModTime().UTC().Format(time.RFC3339)}, nil
}

func (a *app) agendarBackups(ctx context.Context, intervalo time.Duration) {
	// faz uma cópia ao iniciar se a última for mais velha que o intervalo
	if cs, err := a.copias(); err == nil && (len(cs) == 0 || velha(cs[0], intervalo)) {
		if _, err := a.fazerBackup(ctx); err != nil {
			slog.Error("backup", "err", err)
		}
	}
	t := time.NewTicker(intervalo)
	defer t.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-t.C:
			if _, err := a.fazerBackup(ctx); err != nil {
				slog.Error("backup", "err", err)
			}
		}
	}
}

func velha(c copia, intervalo time.Duration) bool {
	t, err := time.Parse(time.RFC3339, c.Criado)
	return err != nil || time.Since(t) > intervalo
}

// quem fez a alteração: nome informado na tela (cabeçalho X-Usuario, codificado em URL).
func quem(r *http.Request) string {
	s, err := url.QueryUnescape(r.Header.Get("X-Usuario"))
	if err != nil {
		s = ""
	}
	s = strings.TrimSpace(s)
	if s == "" {
		return "anônimo"
	}
	if rs := []rune(s); len(rs) > 60 {
		s = string(rs[:60])
	}
	return s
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
		if c.Tipo == modulo.DataHora && len(x) == 16 {
			return x[8:10] + "/" + x[5:7] + "/" + x[:4] + " " + x[11:]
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
	case errors.As(err, new(banco.ErrEntrada)):
		erro(w, 400, err.Error())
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
		if !strings.Contains(r.Header.Get("Accept-Encoding"), "gzip") || strings.HasSuffix(r.URL.Path, "/exportar") || strings.HasSuffix(r.URL.Path, "/modelo") || strings.HasPrefix(r.URL.Path, "/api/backup") {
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
