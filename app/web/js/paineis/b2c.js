import { barras } from '../graficos.js';
import { fmt, esc, soma, agrupar } from '../util.js';
import { selo } from '../ui.js';
import { criarTabela } from '../ui.js';
import { porCategoria, col, colN } from './comum.js';

const FAIXAS = ['até 50%', '50–75%', '75–90%', '90–99%', 'lotada'];
const COR_FAIXA = ['verde', 'azul', 'amarelo', 'laranja', 'vermelho'];
const corOcup = o => o >= .9 ? 'vermelho' : o >= .75 ? 'amarelo' : 'verde';
const barraOcup = o => `<div style="display:flex;gap:8px;align-items:center"><div class="barra-prog" style="flex:1;--cor:var(--${corOcup(o)})"><i style="width:${Math.min(100, o * 100)}%"></i></div><span class="num" style="width:42px;text-align:right">${fmt.pct(o)}</span></div>`;

export default {
  filtros: ['regional', 'cidade', 'tecnologia', 'nivel'],
  busca: ['cto', 'cidade', 'bairro'],
  dicaBusca: 'CTO, cidade ou bairro…',
  rotulos: { nivel: 'Nível', faixa: 'Faixa de ocupação' },

  derivar(r) {
    r.portas ??= 0; r.ocupadas ??= 0;
    r.livres = Math.max(r.portas - r.ocupadas, 0);
    r.ocupacao = r.portas ? r.ocupadas / r.portas : 0;
    r.nivel = r.ocupacao >= .9 ? 'Crítica' : r.ocupacao >= .75 ? 'Atenção' : 'Normal';
    r.faixa = r.ocupacao >= 1 ? 'lotada' : r.ocupacao >= .9 ? '90–99%' : r.ocupacao >= .75 ? '75–90%' : r.ocupacao >= .5 ? '50–75%' : 'até 50%';
  },

  painel(ctx) {
    const { L } = ctx;
    const portas = soma(L, 'portas'), ocup = soma(L, 'ocupadas'), livres = soma(L, 'livres');
    const criticas = L.filter(r => r.nivel === 'Crítica'), lotadas = L.filter(r => r.livres === 0);
    const cidades = new Set(L.map(r => r.cidade));
    const lista = (t, ls) => () => ctx.abrirLista(t, ls, colunas);

    const Lr = ctx.Lsem('regional'), regs = porCategoria(Lr, 'regional').cats;
    const ocupReg = regs.map(k => { const ls = Lr.filter(r => r.regional === k); return soma(ls, 'ocupadas') / (soma(ls, 'portas') || 1); });
    const ordemReg = regs.map((k, i) => [k, ocupReg[i]]).sort((a, b) => b[1] - a[1]);
    const Lc = ctx.Lsem('cidade'), cid = porCategoria(Lc, 'cidade', { valor: 'livres', limite: 12 });
    const fx = porCategoria(ctx.Lsem('faixa'), 'faixa', { ordem: FAIXAS });

    // detalhamento por cidade
    const porCidade = [...agrupar(L, 'cidade').keys()].map(c => {
      const ls = L.filter(r => r.cidade === c), p = soma(ls, 'portas'), o = soma(ls, 'ocupadas');
      return { id: c, cidade: c, regional: ls[0].regional, ctos: ls.length, portas: p, ocupadas: o, livres: p - o > 0 ? p - o : 0, ocupacao: p ? o / p : 0, criticas: ls.filter(r => r.nivel === 'Crítica').length };
    });

    return {
      kpis: [
        { rotulo: 'CTOs', valor: fmt.n(L.length), detalhe: `em ${fmt.n(cidades.size)} cidades`, aoClicar: lista('CTOs', L) },
        { rotulo: 'Portas totais', valor: fmt.n(portas), detalhe: 'capacidade instalada' },
        { rotulo: 'Em atendimento', valor: fmt.n(ocup), cor: 'azul', detalhe: 'clientes conectados' },
        { rotulo: 'Portas livres', valor: fmt.n(livres), cor: 'verde', tom: 'bom', detalhe: `${fmt.n(lotadas.length)} CTOs lotadas`, aoClicar: lista('CTOs com portas livres', L.filter(r => r.livres > 0)) },
        { rotulo: 'Ocupação', valor: fmt.pct(ocup / (portas || 1), 1), cor: corOcup(ocup / (portas || 1)), tom: ocup / portas >= .9 ? 'critico' : ocup / portas >= .75 ? 'atencao' : '', detalhe: 'portas em uso ÷ total' },
        { rotulo: 'CTOs críticas', valor: fmt.n(criticas.length), tom: criticas.length ? 'critico' : 'bom', cor: 'vermelho', detalhe: 'ocupação ≥ 90%', aoClicar: lista('CTOs críticas (≥ 90%)', criticas) },
      ],
      blocos: [
        { titulo: 'Mapa das CTOs', sub: 'Cor = ocupação · passe o mouse para detalhes, clique para editar', larg: 8, render: (el) => mapa(el, L, ctx) },
        {
          titulo: 'Ocupação por regional', sub: 'Vermelho ≥ 90% · amarelo ≥ 75%', larg: 4, campo: 'regional',
          grafico: barras({ cats: ordemReg.map(e => e[0]), horizontal: true, formato: v => fmt.pct(v), max: 1, selecionado: ctx.sel('regional'), series: [{ nome: 'Ocupação', dados: ordemReg.map(e => e[1]), cores: ordemReg.map(e => corOcup(e[1])) }] }),
        },
        {
          titulo: 'Cidades com mais portas livres', sub: 'Onde há espaço para vender', larg: 6, campo: 'cidade',
          grafico: barras({ cats: cid.cats, horizontal: true, selecionado: ctx.sel('cidade'), series: [{ nome: 'Portas livres', dados: cid.vals, cor: 'verde' }] }),
        },
        {
          titulo: 'CTOs por faixa de ocupação', sub: 'Clique numa faixa para ver só essas CTOs', larg: 6, campo: 'faixa',
          grafico: barras({ cats: fx.cats, rotulos: true, selecionado: ctx.sel('faixa'), series: [{ nome: 'CTOs', dados: fx.vals, cores: fx.cats.map(k => COR_FAIXA[FAIXAS.indexOf(k)]) }] }),
        },
        {
          titulo: 'Detalhamento por cidade', sub: 'Clique numa cidade para filtrar a tela', larg: 12,
          render: el => criarTabela(el, {
            linhas: porCidade, porPagina: 10, ordem: { chave: 'ocupacao', desc: true }, aoClicar: r => ctx.filtrar('cidade', r.cidade),
            colunas: [col('cidade', 'Cidade', r => `<b>${esc(r.cidade)}</b>`), col('regional', 'Regional'), colN('ctos', 'CTOs'), colN('portas', 'Portas'), colN('ocupadas', 'Em uso'), colN('livres', 'Livres'),
              col('criticas', 'Críticas', r => r.criticas ? selo(fmt.n(r.criticas), 'critico') : '0', { dir: true }), col('ocupacao', 'Ocupação', r => barraOcup(r.ocupacao), { dir: true })],
          }),
        },
      ],
    };
  },
};

const colunas = [
  col('cto', 'CTO', r => `<b>${esc(r.cto)}</b>`), col('cidade', 'Cidade'), col('bairro', 'Bairro'), col('regional', 'Regional'), col('tecnologia', 'Tecnologia'),
  colN('portas', 'Portas'), colN('ocupadas', 'Em uso'), colN('livres', 'Livres'), col('ocupacao', 'Ocupação', r => barraOcup(r.ocupacao), { dir: true }),
];

function mapa(el, linhas, ctx) {
  const Leaflet = window.L;
  el.innerHTML = '<div class="mapa"></div><div class="legenda-mapa"><span><i style="background:var(--verde)"></i>abaixo de 75%</span><span><i style="background:var(--amarelo)"></i>75–90%</span><span><i style="background:var(--vermelho)"></i>90% ou mais</span><span class="sub" style="margin-left:auto">Mapa © OpenStreetMap</span></div>';
  const pts = linhas.filter(r => r.lat && r.lon);
  if (!Leaflet || !pts.length) { el.firstChild.outerHTML = '<div class="vazio">Sem coordenadas (latitude/longitude) para mostrar no mapa.</div>'; return; }
  const m = Leaflet.map(el.firstChild, { scrollWheelZoom: false, preferCanvas: true });
  Leaflet.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 18, attribution: '' }).addTo(m);
  const css = getComputedStyle(document.documentElement), cor = n => css.getPropertyValue('--' + n).trim();
  const grupo = Leaflet.featureGroup().addTo(m);
  for (const r of pts) {
    Leaflet.circleMarker([r.lat, r.lon], { radius: 4 + r.portas / 4, color: '#fff', weight: 1, fillColor: cor(corOcup(r.ocupacao)), fillOpacity: .85 })
      .bindTooltip(`<b>${esc(r.cto)}</b><br>${esc(r.bairro || '')} · ${esc(r.cidade)}<br>${r.ocupadas}/${r.portas} portas · <b>${fmt.pct(r.ocupacao)}</b>`)
      .on('click', () => ctx.editar(r)).addTo(grupo);
  }
  m.fitBounds(grupo.getBounds(), { padding: [20, 20], maxZoom: 14 });
  new ResizeObserver(() => m.invalidateSize()).observe(el.firstChild);
}
