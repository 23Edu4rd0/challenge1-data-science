package main

import (
	"bytes"
	"encoding/json"
	"io"
	"mime/multipart"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"testing"

	"painel/internal/banco"
	"painel/internal/modulo"
)

func servidor(t *testing.T) *httptest.Server {
	t.Helper()
	db, err := banco.Abrir(filepath.Join(t.TempDir(), "t.db"), modulo.Todos)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { db.Fechar() })
	s := httptest.NewServer(rotas(&app{db}, false))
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

func jsonNum(v any) string { b, _ := json.Marshal(v); return string(b) }
