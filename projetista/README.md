# projetista

Ferramenta de linha de comando em Rust para o dia a dia do projetista.

```bash
cargo build --release      # binário em target/release/projetista (.exe no Windows)
```

## Interface gráfica

**Dê dois cliques no `projetista`** (ou rode sem argumentos): o navegador abre com a interface —
arrastar e soltar arquivos, mapa de pré-visualização (ruas/satélite) para conferir se o desenho
caiu no lugar certo, construtor visual de regras e botões de download. Tudo roda localmente
(servidor só em `127.0.0.1`); a internet é usada apenas para buscar endereço e carregar o mapa.

Telas: **CAD → KMZ**, **Mapeador de KMZ**, **Apresentações** e **Ferramentas**
(coordenadas, endereço, quantitativo, planilha → KMZ). Todos os comandos abaixo continuam
disponíveis no terminal para quem preferir/automatizar.

## Datums: SIRGAS 2000, SAD69 e Córrego Alegre

Desenhos antigos em **SAD69** ou **Córrego Alegre** ficam ~40–70 m deslocados se tratados como SIRGAS.
Escolha o datum do desenho (interface ou `--datum sad69` / `--datum corrego-alegre`) e o programa
converte para SIRGAS 2000 com os parâmetros oficiais do IBGE (transformação geocêntrica).
O conversor de coordenadas mostra sempre a mesma posição nos três datums, com o código EPSG.

## 1. CAD → KMZ (`cad-kmz`)

```bash
projetista cad-kmz rede.dwg --endereco "Rua Augusta, 1500, São Paulo"
projetista cad-kmz rede.dxf --latlon="-23.56,-46.65" --camadas POSTES,REDE_BT -s saida.kmz
```

- Lê **DXF** direto. O **DWG** é um formato fechado: ele é convertido para DXF usando o
  [LibreDWG](https://www.gnu.org/software/libredwg/) (`dwg2dxf`) ou o **ODA File Converter**
  (gratuito; aponte a variável `ODA_CONVERTER` para o executável). Se nenhum dos dois estiver
  instalado, exporte DXF pelo próprio CAD.
- **Desenho caindo no oceano:** com o endereço (ou `--latlon`) o programa testa as zonas UTM vizinhas,
  os dois hemisférios, X/Y trocados e desenhos em mm/cm, e fica com a hipótese que põe o desenho
  mais perto do endereço. Se nenhuma ficar a menos de `--tolerancia-km` (30 km por padrão), o desenho
  é tratado como **local** e centralizado no endereço (só desloca, não gira). Para forçar:
  `--zona 23 --sul`, ou `--local`. O ajuste usado é mostrado na tela e gravado na descrição do KMZ.
- **Variáveis:** cada objeto vira um placemark com `camada`, `tipo_cad`, `bloco`, `texto`,
  **todos os atributos do bloco**, `extensao_m`, `area_m2` e `utm_e`/`utm_n`. Pastas por camada.
- Entidades: LINE, LWPOLYLINE, POLYLINE, ARC, CIRCLE, POINT, TEXT, MTEXT, INSERT (+ATTRIB) e SPLINE (aproximada).

## 2. Mapeador de KMZ (`mapear`)

```bash
projetista mapear rede.kmz -r exemplos/regras.json
```

Separa em pastas e colore os placemarks conforme regras com `e` / `ou` / `nao`.
Operadores: `igual`, `diferente`, `em` (está no grupo), `fora`, `contem`, `comeca`, `maior`,
`menor`, `maior_igual`, `menor_igual`, `vazio`, `regex`. Texto é comparado sem diferenciar maiúsculas.
Além dos campos do ExtendedData existem `_nome`, `_pasta`, `_descricao` e `_tabela` (o schema/tabela
do KMZ, comum em exportações de GIS). Veja `exemplos/regras.json`.

Opções no JSON: `"primeira_regra": true` (cada item entra só na primeira regra que casar),
`"manter_resto": false` (descarta o que não casou), `"rotulo": "CAMPO"` (nome exibido).

## 3. Apresentações a partir de modelo (`apresentacao`)

Escreva `{{campo}}` no PowerPoint modelo. Dados em CSV (`,` ou `;`) ou JSON.

```bash
# um .pptx por linha
projetista apresentacao -m modelo.pptx -d postes.csv -s pasta --nome "Poste_{{ID}}.pptx"
# um único .pptx, repetindo o slide 2 para cada linha (os outros slides usam a 1ª linha e {{total_itens}})
projetista apresentacao -m modelo.pptx -d postes.csv -s relatorio.pptx --slide-repetido 2
```

## 4. Utilitários

| Comando | Para quê |
|---|---|
| `coord -- -23.55,-46.63` / `coord 333400 7394600 23S` | lat/lon ⇄ UTM (com EPSG SIRGAS 2000 e link do Maps) |
| `geocodificar "Rua X, 10, Cidade"` | endereço → lat/lon + UTM |
| `quantitativo rede.dxf -s quant.csv` | extensão por camada, áreas e contagem de blocos (CSV para Excel) |
| `csv-kmz pontos.csv --nome ID --agrupar TIPO` | planilha de pontos (lat/lon, ou `--colunas E,N --zona 23`) → KMZ |

Observação: SIRGAS 2000 é tratado como igual ao WGS84 (diferença centimétrica, irrelevante no Google Earth).
