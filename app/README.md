# Painel — BI e gestão de dados

Sistema "tudo em um" para um provedor de internet: painéis interativos (BI) e cadastro/importação de dados nas áreas
**B2B, B2C, Estoque, Financeiro, Postes e concessionárias e SWAP**.

- **Backend:** Go (um único executável, front-end embutido) + SQLite (um arquivo, sem servidor de banco).
- **Front-end:** HTML/CSS/JavaScript puro em módulos, sem etapa de build. Gráficos com ECharts e mapa com Leaflet
  (as bibliotecas ficam em `web/vendor/`, então funciona sem internet; só o fundo do mapa vem do OpenStreetMap).

## Rodar

```bash
cd app
go run .                    # http://localhost:8080
```

Na primeira execução o banco (`dados.db`) é criado e preenchido com **dados de demonstração** coerentes entre as abas.
Opções:

| Opção | Para quê |
|---|---|
| `-addr :8080` | endereço HTTP |
| `-db dados.db` | arquivo do banco |
| `-sem-demo` | começar com o banco vazio |
| `-dev` | servir `web/` direto do disco: edite JS/CSS e recarregue o navegador, sem recompilar |

Gerar o executável: `go build -o painel .` (o front-end vai dentro dele).

## O que dá para fazer

**Em todas as abas**
- **Painel:** indicadores clicáveis (abrem a lista dos registros) e gráficos que **filtram a tela inteira** ao clicar.
  Os filtros ativos aparecem como etiquetas removíveis; período (3/6/12 meses, ano, tudo ou datas) onde faz sentido.
- **Dados:** tabela com busca, ordenação, paginação, edição ao clicar, exclusão em massa com **desfazer**.
- **Importar:** planilha `.xlsx`, `.csv` ou `.tsv` → o sistema reconhece as colunas pelo nome (com ou sem acento,
  sinônimos como "Filial" → Regional), mostra a prévia com os erros **linha a linha (número da linha no Excel)**
  e deixa ajustar o mapeamento antes de gravar. Pode **acrescentar** ou **substituir tudo**. Cada importação
  fica no histórico e pode ser **desfeita**.
- **Exportar** em CSV para o Excel (`;` e vírgula decimal) e **baixar planilha modelo**.
- Imprimir/salvar em PDF, tema claro/escuro, funciona no celular.

**Início:** o que precisa de atenção em todas as áreas (projetos atrasados, CTOs lotadas, estoque crítico, contas
vencidas, postes sem licença, SWAPs vencendo…) — cada alerta abre a aba já filtrada.

**Busca global (Ctrl+K ou /):** encontra páginas e registros de qualquer aba e abre para edição.

**Tratamento automático dos dados**
- números: `1.234,50`, `R$ 1.234,50`, `1234.5`, `87%`;
- datas: `16/01/2025`, `2025-01-16`, número de data do Excel;
- opções tolerantes: `concluido` → "Concluída", `div` → "DIV";
- títulos e linhas em branco acima do cabeçalho são ignorados; separador do CSV detectado sozinho.

## Estrutura

```
main.go                       servidor HTTP e API
internal/modulo/definicoes.go  ⇦ os campos de cada aba (fonte única da verdade)
internal/modulo/modulo.go      conversão e validação genéricas, mapeamento de colunas
internal/planilha/             leitura de CSV/XLSX e números/datas brasileiros
internal/banco/                SQLite: tabelas geradas das definições, lotes de importação
internal/demo/                 dados de demonstração
web/index.html, css/app.css    casca e visual
web/js/main.js                 menu, rotas, tema, busca global
web/js/modulo.js               página genérica (Painel / Dados / Importar, filtros cruzados)
web/js/importar.js             assistente de importação
web/js/inicio.js               visão geral e alertas
web/js/paineis/*.js            ⇦ um arquivo por aba: campos calculados, indicadores e gráficos
```

### Como acrescentar um campo
1. Acrescente o `Campo` no módulo em `internal/modulo/definicoes.go`.
2. Reinicie: a coluna é criada sozinha no banco; formulário, tabela, importação e exportação já passam a usá-lo.
3. Se quiser vê-lo num gráfico, use-o no arquivo do painel em `web/js/paineis/`.

### Como criar uma aba nova
1. Defina o módulo em `definicoes.go` (lista `Todos`).
2. Crie `web/js/paineis/<id>.js` (use um existente como modelo) e registre-o em `paineis/index.js`.
3. Acrescente-o ao `MENU` em `web/js/main.js` e um ícone em `web/js/icones.js`.

## API

| Método e rota | O que faz |
|---|---|
| `GET /api/modulos` | definição de todas as abas |
| `GET /api/m/{aba}/linhas` | todos os registros (colunar, comprimido) |
| `POST /api/m/{aba}/linhas` · `PUT …/linhas/{id}` | criar · editar (valida e converte) |
| `POST /api/m/{aba}/excluir` | excluir `{ "ids": [...] }` |
| `POST /api/m/{aba}/previa` · `POST …/importar` | prévia · importação (multipart: `arquivo`, `mapa`, `modo`) |
| `GET /api/m/{aba}/lotes` · `DELETE …/lotes/{id}` | histórico · desfazer importação |
| `GET /api/m/{aba}/exportar` · `GET …/modelo` | CSV com os dados · planilha modelo |

## Testes

```bash
go test ./...
```

Cobrem a leitura de planilhas, conversões brasileiras, validação, mapeamento de colunas, banco (inclusive migração
e desfazer importação), dados de demonstração e o fluxo completo da API.

## Antes de colocar na internet
Não há login: qualquer pessoa com acesso ao endereço pode ver, importar e apagar dados. Para uso fora da rede
interna, coloque o sistema atrás de autenticação (proxy com login, VPN) ou peça para acrescentarmos usuários e permissões.
