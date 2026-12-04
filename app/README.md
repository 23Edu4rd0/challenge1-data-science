# Painel Alura Store

Painel de vendas com gestão de dados. Backend em **Go** (um único executável) e banco **SQLite** (um arquivo, sem instalar servidor).

## Rodar

```bash
cd app
go run .                 # abre em http://localhost:8080
```

Na primeira execução, os arquivos `../base-de-dados-challenge-1/loja_*.csv` são carregados automaticamente.

Opções: `-addr :8080`, `-db dados.db`, `-seed <pasta>`.
Para gerar o executável: `go build -o alurastore .`. O front-end vai embutido no binário.

## Gestão

Na aba **Gestão** você pode:
- importar `.csv`, `.tsv` ou `.xlsx` e escolher a loja. O separador `,` `;` ou tab é detectado sozinho;
- ver o histórico de importações e excluir uma importação inteira;
- buscar, filtrar e excluir vendas.

Tratamento aplicado na importação:
- os nomes das colunas são reconhecidos com ou sem acento e em maiúsculas ou minúsculas (`Preço`, `valor`, `PRECO`…);
- obrigatórias: produto, preço e data;
- números em `1.234,50`, `R$ 1.234,50` ou `1234.5`;
- datas em `dd/mm/aaaa`, `aaaa-mm-dd` ou número de data do Excel;
- UF em maiúsculas, categoria em minúsculas, pagamento normalizado (`Cartão Crédito` → `cartao_credito`), nota limitada a 0–5;
- linhas inválidas são rejeitadas e listadas com o número da linha. As válidas são salvas numa única transação.

## Estrutura

```
main.go                  servidor HTTP e rotas da API
internal/importer/       leitura e limpeza de planilhas (+ testes)
internal/store/          SQLite: schema, gravação, consultas do painel
web/index.html           interface (painel + gestão)
```

API: `GET /api/painel`, `GET|POST /api/importacoes`, `DELETE /api/importacoes/{id}`, `GET /api/vendas?loja=&busca=&pagina=`, `DELETE /api/vendas/{id}`.

Testes: `go test ./...`
