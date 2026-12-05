# Painel — BI e gestão de dados

Sistema "tudo em um" para um provedor de internet: painéis interativos (BI), cadastro/importação de dados e gestão do
ciclo de vida das informações. Abas:

| Grupo | Abas |
|---|---|
| Comercial | **Clientes** (base, ativações, churn, motivos de cancelamento, ARPU, receita recorrente) · **B2B** · **B2C** (ocupação das CTOs, mapa) |
| Atendimento e campo | **Atendimento** (fila, SLA, tempo de solução, satisfação, reincidência, horários de pico) · **Ordens de serviço** (agenda, produção por equipe, improdutivas, pontualidade) |
| Rede e infraestrutura | **Rede (NOC)** (incidentes, clientes afetados, MTTR, disponibilidade) · **Postes e concessionárias** · **SWAP** · **Estoque** |
| Gestão | **Financeiro** · **Metas** (placar com o valor atual de cada indicador) · **Gestão de dados** (qualidade, histórico, cópias) |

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
| `-backups backups` | pasta das cópias automáticas do banco (vazio desliga) |
| `-backup-horas 24` | intervalo entre cópias automáticas |
| `-backup-manter 14` | quantas cópias guardar (as mais antigas são apagadas) |

Gerar o executável: `go build -o painel .` (o front-end vai dentro dele).

## O que dá para fazer

**Em todas as abas**
- **Painel:** indicadores clicáveis (abrem a lista dos registros) e gráficos que **filtram a tela inteira** ao clicar.
  Os filtros ativos aparecem como etiquetas removíveis; período (30 dias, 3/6/12 meses, ano, tudo ou datas) onde faz sentido.
  Os indicadores mostram a **variação contra o período anterior** (▲/▼ em verde quando melhora, vermelho quando piora).
- **Dados:** tabela com busca, ordenação, paginação, edição ao clicar, **edição em massa** (mesmo valor num campo de
  vários registros) e exclusão em massa, as duas com **desfazer**. Cada registro tem **histórico** (quem mudou o quê e
  quando) e pode ser **duplicado**.
- **Importar:** planilha `.xlsx`, `.csv` ou `.tsv` → o sistema reconhece as colunas pelo nome (com ou sem acento,
  sinônimos como "Filial" → Regional), mostra a prévia com os erros **linha a linha (número da linha no Excel)**
  e deixa ajustar o mapeamento antes de gravar. Pode **acrescentar** ou **substituir tudo**. Cada importação
  fica no histórico e pode ser **desfeita**.
- **Exportar** em Excel (`.xlsx` com números e datas de verdade, tudo ou **só o que está filtrado**), CSV e planilha modelo.
- Imprimir/salvar em PDF, tema claro/escuro, funciona no celular.

**Início:** o que precisa de atenção em todas as áreas (projetos atrasados, CTOs lotadas, estoque crítico, contas
vencidas, postes sem licença, SWAPs vencendo…) — cada alerta abre a aba já filtrada.

**Início:** faixa com os indicadores-chave comparados às metas (clientes, churn, ARPU, SLA, disponibilidade, margem),
alertas de todas as áreas e um resumo de cada aba.

**Metas:** cadastre metas por indicador (empresa toda ou por regional). O valor atual é calculado sozinho a partir das
outras abas e cada meta aparece como Atingida, Em risco (a menos de 10%) ou Não atingida. O catálogo de indicadores fica
em `internal/modulo/definicoes.go` (`Indicadores`) e o cálculo em `web/js/indicadores.js`.

**Gestão de dados**
- *Visão geral:* registros, última alteração, importações e nota de qualidade de cada aba.
- *Qualidade:* obrigatórios vazios, duplicados, dados velhos e incoerências (concluído sem data, mais licenças que postes,
  fechamento antes da abertura…). Cada problema abre a lista para corrigir. Regras em `web/js/qualidade.js`.
- *Histórico:* tudo o que foi criado, editado, excluído ou importado, por quem e quando (filtro por aba e pessoa).
- *Cópias de segurança:* baixar uma cópia na hora, gravar no servidor e baixar as cópias automáticas.

**Quem fez:** cada pessoa informa o nome no topo da tela (fica salvo no navegador) e ele vai para o histórico.
**Atualização automática:** se outra pessoa alterar os dados, as telas abertas se atualizam em até 30 segundos.

**Busca global (Ctrl+K ou /):** encontra páginas e registros de qualquer aba e abre para edição.

**Tratamento automático dos dados**
- números: `1.234,50`, `R$ 1.234,50`, `1234.5`, `87%`;
- datas: `16/01/2025`, `2025-01-16`, número de data do Excel; data e hora: `16/01/2025 14:30`, `2025-01-16T14:30`;
- opções tolerantes: `concluido` → "Concluída", `div` → "DIV";
- títulos e linhas em branco acima do cabeçalho são ignorados; separador do CSV detectado sozinho.

## Estrutura

```
main.go                       servidor HTTP e API
internal/modulo/definicoes.go  ⇦ os campos de cada aba (fonte única da verdade)
internal/modulo/modulo.go      conversão e validação genéricas, mapeamento de colunas
internal/planilha/             leitura de CSV/XLSX e números/datas brasileiros
internal/banco/                SQLite: tabelas geradas das definições, lotes, histórico (auditoria), cópias
internal/demo/                 dados de demonstração
web/index.html, css/app.css    casca e visual
web/js/main.js                 menu, rotas, tema, busca global
web/js/modulo.js               página genérica (Painel / Dados / Importar, filtros cruzados)
web/js/importar.js             assistente de importação
web/js/inicio.js               visão geral, indicadores-chave e alertas
web/js/gestao.js               gestão de dados (visão geral, qualidade, histórico, cópias)
web/js/indicadores.js          catálogo de indicadores das metas
web/js/qualidade.js            regras de qualidade por aba
web/js/registro.js             editar registro, histórico, listas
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
| `POST /api/m/{aba}/editar-massa` | `{ "ids": [...], "campo": "status", "valor": "Concluída" }` |
| `GET /api/m/{aba}/exportar?formato=xlsx\|csv` · `POST …/exportar` | todos os registros · só os `ids` enviados |
| `GET /api/m/{aba}/modelo` | planilha modelo |
| `GET /api/atividade?modulo=&registro=&usuario=&antes=` | histórico de alterações |
| `GET /api/versao` | muda a cada alteração (usado na atualização automática) |
| `GET /api/backup` · `GET/POST /api/backups` · `GET /api/backups/{nome}` | cópia na hora · listar/gravar · baixar |

Envie o cabeçalho `X-Usuario` (codificado em URL) para registrar quem fez a alteração.

## Testes

```bash
go test ./...
```

Cobrem a leitura de planilhas, conversões brasileiras, validação, mapeamento de colunas, banco (migração, desfazer
importação, histórico, edição em massa, cópia de segurança), dados de demonstração e o fluxo completo da API.

## Antes de colocar na internet
Não há login: qualquer pessoa com acesso ao endereço pode ver, importar e apagar dados, e o nome no histórico é o que
a pessoa digitou (não é verificado). Para uso fora da rede
interna, coloque o sistema atrás de autenticação (proxy com login, VPN) ou peça para acrescentarmos usuários e permissões.
