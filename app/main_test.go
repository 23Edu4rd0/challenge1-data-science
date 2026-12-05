package main

import (
	"bytes"
	"encoding/json"
	"io"
	"mime/multipart"
	"net/http"
	"net/http/httptest"
	"net/url"
	"path/filepath"
	"strings"
	"testing"

	"painel/internal/banco"
	"painel/internal/modulo"

	"github.com/xuri/excelize/v2"
)

func servidor(t *testing.T) *httptest.Server {
	t.Helper()
	db, err := banco.Abrir(filepath.Join(t.TempDir(), "t.db"), modulo.Todos)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { db.Fechar() })
	s := httptest.NewServer(rotas(&app{db: db, backups: filepath.Join(t.TempDir(), "bk"), manter: 2}, false))
	t.Cleanup(s.Close)
	return s
}

func chamar(t *testing.T, metodo, url string, corpo io.Reader, tipo string) (int, map[string]any) {
	t.Helper()
	req, _ := http.NewRequest(metodo, url, corpo)
	if tipo != "" {
		req.Header.Set("Content-Type", tipo)
	}
	r, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer r.Body.Close()
	var out map[string]any
	json.NewDecoder(r.Body).Decode(&out)
	return r.StatusCode, out
}

func enviarArquivo(t *testing.T, url, nome, conteudo string, campos map[string]string) (int, map[string]any) {
	var b bytes.Buffer
	w := multipart.NewWriter(&b)
	f, _ := w.CreateFormFile("arquivo", nome)
	f.Write([]byte(conteudo))
	for k, v := range campos {
		w.WriteField(k, v)
	}
	w.Close()
	return chamar(t, "POST", url, &b, w.FormDataContentType())
}

func TestFluxoCompletoDaAPI(t *testing.T) {
	s := servidor(t)
	u := s.URL + "/api/m/estoque"

	// criar valida campos obrigatórios e opções
	if c, r := chamar(t, "POST", u+"/linhas", strings.NewReader(`{"item":"ONU","regional":"XYZ","saldo":"1","minimo":"2"}`), "application/json"); c != 422 || !strings.Contains(r["erro"].(string), "Regional") {
		t.Fatalf("esperava 422 por regional inválida, veio %d %v", c, r)
	}
	if c, _ := chamar(t, "POST", u+"/linhas", strings.NewReader(`{"item":"ONU","regional":"div","saldo":"1.200,5","minimo":20}`), "application/json"); c != 201 {
		t.Fatalf("criar: %d", c)
	}

	// prévia: detecta colunas e conta linhas válidas sem gravar nada
	csv := "Material;Filial;Qtd;Mínimo\nCabo drop;LAV;100;50\nSplitter;??;1;1\n"
	c, p := enviarArquivo(t, u+"/previa", "e.csv", csv, nil)
	if c != 200 || p["validas"].(float64) != 1 || p["rejeitadas"].(float64) != 1 {
		t.Fatalf("prévia: %d %v", c, p)
	}

	// importar grava o lote; desfazer apaga só ele
	c, imp := enviarArquivo(t, u+"/importar", "e.csv", csv, nil)
	if c != 201 || imp["importadas"].(float64) != 1 {
		t.Fatalf("importar: %d %v", c, imp)
	}
	if c, _ := chamar(t, "DELETE", u+"/lotes/"+jsonNum(imp["lote"]), nil, ""); c != 200 {
		t.Fatalf("desfazer: %d", c)
	}
	req, _ := http.NewRequest("GET", u+"/linhas", nil)
	req.Header.Set("Accept-Encoding", "gzip")
	r, _ := http.DefaultTransport.RoundTrip(req)
	if r.Header.Get("Content-Encoding") != "gzip" {
		t.Error("dados do BI deveriam sair comprimidos")
	}
	r.Body.Close()

	// exportação em CSV no padrão do Excel brasileiro
	r, _ = http.Get(u + "/exportar")
	b, _ := io.ReadAll(r.Body)
	r.Body.Close()
	if !strings.Contains(string(b), ";ONU;;DIV;1200,5;20;;") {
		t.Errorf("exportação inesperada: %q", b)
	}

	if c, _ := chamar(t, "GET", s.URL+"/api/m/naoexiste/linhas", nil, ""); c != 404 {
		t.Errorf("módulo inexistente deveria dar 404, deu %d", c)
	}
}

func TestGestaoDeDados(t *testing.T) {
	s := servidor(t)
	u := s.URL + "/api/m/b2b"
	criar := func(cod string) string {
		req, _ := http.NewRequest("POST", u+"/linhas", strings.NewReader(`{"codigo":"`+cod+`","cliente":"Acme","cidade":"Divinópolis","regional":"DIV","rede":"Fibra","servico":"Link dedicado","status":"Em andamento","prioridade":"Alta","abertura":"01/12/2026"}`))
		req.Header.Set("X-Usuario", url.QueryEscape("João Silva"))
		r, err := http.DefaultClient.Do(req)
		if err != nil || r.StatusCode != 201 {
			t.Fatalf("criar: %v %v", r, err)
		}
		var out map[string]any
		json.NewDecoder(r.Body).Decode(&out)
		r.Body.Close()
		return jsonNum(out["id"])
	}
	id1, id2 := criar("P1"), criar("P2")

	// edição em massa converte o valor como o formulário ("concluida" → "Concluída")
	c, r := chamar(t, "POST", u+"/editar-massa", strings.NewReader(`{"ids":[`+id1+`,`+id2+`],"campo":"status","valor":"concluida"}`), "application/json")
	if c != 200 || r["alterados"].(float64) != 2 {
		t.Fatalf("editar em massa: %d %v", c, r)
	}
	if c, _ := chamar(t, "POST", u+"/editar-massa", strings.NewReader(`{"ids":[`+id1+`],"campo":"status","valor":"xyz"}`), "application/json"); c != 422 {
		t.Errorf("valor inválido deveria dar 422, deu %d", c)
	}
	if c, _ := chamar(t, "POST", u+"/excluir", strings.NewReader(`{"ids":[]}`), "application/json"); c != 400 {
		t.Errorf("excluir sem ids deveria dar 400, deu %d", c)
	}

	// histórico registra quem fez
	r2, _ := http.Get(s.URL + "/api/atividade?modulo=b2b&registro=" + id1)
	var ev []map[string]any
	json.NewDecoder(r2.Body).Decode(&ev)
	r2.Body.Close()
	if len(ev) != 2 || ev[0]["acao"] != "editou em massa" || ev[1]["usuario"] != "João Silva" {
		t.Fatalf("atividade: %v", ev)
	}
	if _, v := chamar(t, "GET", s.URL+"/api/versao", nil, ""); v["versao"].(float64) < 4 {
		t.Errorf("versão: %v", v)
	}

	// exportação filtrada em Excel
	req, _ := http.NewRequest("POST", u+"/exportar", strings.NewReader(`{"ids":[`+id2+`],"formato":"xlsx"}`))
	r3, _ := http.DefaultClient.Do(req)
	f, err := excelize.OpenReader(r3.Body)
	r3.Body.Close()
	if err != nil {
		t.Fatal(err)
	}
	rows, _ := f.GetRows("Dados")
	if len(rows) != 2 || rows[1][0] != "P2" {
		t.Errorf("xlsx filtrado: %v", rows)
	}

	// cópias de segurança: cria, lista e baixa
	if c, _ := chamar(t, "POST", s.URL+"/api/backups", nil, ""); c != 200 {
		t.Fatalf("criar backup: %d", c)
	}
	_, l := chamar(t, "GET", s.URL+"/api/backups", nil, "")
	cs := l["copias"].([]any)
	if len(cs) != 1 {
		t.Fatalf("backups: %v", l)
	}
	nome := cs[0].(map[string]any)["nome"].(string)
	if r, _ := http.Get(s.URL + "/api/backups/" + nome); r.StatusCode != 200 || r.Header.Get("Content-Type") != "application/vnd.sqlite3" {
		t.Errorf("baixar backup: %d", r.StatusCode)
	}
	if r, _ := http.Get(s.URL + "/api/backups/..%2Fmain.go"); r.StatusCode != 404 {
		t.Errorf("nome fora do padrão deveria dar 404, deu %d", r.StatusCode)
	}
	if r, _ := http.Get(s.URL + "/api/backup"); r.StatusCode != 200 {
		t.Errorf("backup na hora: %d", r.StatusCode)
	}
}

func jsonNum(v any) string { b, _ := json.Marshal(v); return string(b) }
