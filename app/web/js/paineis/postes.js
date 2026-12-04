import { barras, rosca } from '../graficos.js';
import { fmt, esc, soma } from '../util.js';
import { selo } from '../ui.js';
import { porCategoria, col, colN, colSelo, colData } from './comum.js';

const corParte = p => p >= .9 ? 'verde' : p >= .6 ? 'amarelo' : 'vermelho';
const barraParte = p => `<div style="display:flex;gap:8px;align-items:center"><div class="barra-prog" style="flex:1;--cor:var(--${corParte(p)})"><i style="width:${Math.min(100, p * 100)}%"></i></div><span class="num" style="width:42px;text-align:right">${fmt.pct(p)}</span></div>`;
const COR_PROJ = { 'Aprovado': 'verde', 'Em análise': 'azul', 'Pendente': 'amarelo', 'Reprovado': 'vermelho' };

export default {
  filtros: ['regional', 'concessionaria', 'cidade', 'rede', 'projeto'],
  busca: ['cidade'],
  dicaBusca: 'Cidade…',

  derivar(r) {
    r.ocupados ??= 0; r.licenciados ??= 0;
    r.irregulares = Math.max(r.ocupados - r.licenciados, 0);
    r.pago = r.licenciados * (r.valor_poste || 0);
    r.se_tudo = r.ocupados * (r.valor_poste || 0);
    r.diferenca = r.se_tudo - r.pago;
    r.parte = r.ocupados ? Math.min(r.licenciados / r.ocupados, 1) : 1;
  },

  painel(ctx) {
    const { L } = ctx;
    const oc = soma(L, 'ocupados'), lic = soma(L, 'licenciados'), irr = soma(L, 'irregulares');
    const pago = soma(L, 'pago'), seTudo = soma(L, 'se_tudo'), parte = oc ? lic / oc : 1;
    const pendentes = L.filter(r => r.projeto && r.projeto !== 'Aprovado');
    const lista = (t, ls) => () => ctx.abrirLista(t, ls, colunas);

    const Lr = ctx.Lsem('regional'), regs = porCategoria(Lr, 'regional').cats.sort();
    const pj = porCategoria(ctx.Lsem('projeto'), 'projeto', { ordem: Object.keys(COR_PROJ) });
    const Lc = ctx.Lsem('cidade'), irrCid = porCategoria(Lc, 'cidade', { valor: 'irregulares', limite: 10 });

    return {
      kpis: [
        { rotulo: 'Postes ocupados', valor: fmt.n(oc), detalhe: `em ${fmt.n(new Set(L.map(r => r.cidade)).size)} cidades`, aoClicar: lista('Cidades', L) },
        { rotulo: 'Licenciados', valor: fmt.n(lic), cor: 'verde', detalhe: selo(fmt.pct(parte) + ' regularizado', parte >= .9 ? 'bom' : parte >= .6 ? 'atencao' : 'critico') },
        { rotulo: 'Sem licença', valor: fmt.n(irr), tom: irr ? 'critico' : 'bom', cor: 'vermelho', detalhe: 'ocupados − licenciados', aoClicar: lista('Cidades com postes sem licença', L.filter(r => r.irregulares > 0)) },
        { rotulo: 'Pago hoje', valor: fmt.brlc(pago), cor: 'azul', detalhe: 'por mês · licenciados × valor' },
        { rotulo: 'Se todos licenciados', valor: fmt.brlc(seTudo), cor: 'laranja', detalhe: `por mês · + ${fmt.brlc(seTudo - pago)} para regularizar` },
        { rotulo: 'Projetos em aberto', valor: fmt.n(pendentes.length), tom: pendentes.length ? 'atencao' : 'bom', cor: 'amarelo', detalhe: 'na concessionária, sem aprovação', aoClicar: lista('Projetos não aprovados', pendentes) },
      ],
      blocos: [
        { titulo: 'Concessionárias', sub: 'Clique numa concessionária para filtrar a tela só por ela', larg: 12, render: el => concessionarias(el, ctx) },
        {
          titulo: 'Pago hoje × se todos fossem licenciados', sub: 'Por mês, por regional · a diferença é o custo de regularizar', larg: 8, campo: 'regional',
          grafico: barras({
            cats: regs, formato: fmt.brlc, selecionado: ctx.sel('regional'),
            series: [{ nome: 'Pago hoje (por mês)', cor: 'verde', dados: regs.map(k => soma(Lr.filter(r => r.regional === k), 'pago')) },
              { nome: 'Se todos licenciados (por mês)', cor: 'laranja', dados: regs.map(k => soma(Lr.filter(r => r.regional === k), 'se_tudo')) }],
          }),
        },
        {
          titulo: 'Projetos nas concessionárias', larg: 4, campo: 'projeto',
          grafico: rosca({ dados: pj.cats.map((k, i) => ({ nome: k, valor: pj.vals[i], cor: COR_PROJ[k] })), selecionado: ctx.sel('projeto'), centro: { rotulo: 'cidades/redes' } }),
        },
        {
          titulo: 'Regularização por regional', sub: '% dos postes ocupados que estão licenciados', larg: 6, campo: 'regional',
          grafico: (() => {
            const ps = regs.map(k => { const ls = Lr.filter(r => r.regional === k); return soma(ls, 'licenciados') / (soma(ls, 'ocupados') || 1); });
            return barras({ cats: regs, formato: v => fmt.pct(v), max: 1, rotulos: true, selecionado: ctx.sel('regional'), series: [{ nome: 'Licenciados', dados: ps, cores: ps.map(corParte) }] });
          })(),
        },
        {
          titulo: 'Cidades com mais postes sem licença', larg: 6, campo: 'cidade',
          grafico: barras({ cats: irrCid.cats, horizontal: true, selecionado: ctx.sel('cidade'), series: [{ nome: 'Sem licença', dados: irrCid.vals, cor: 'vermelho' }] }),
        },
        { titulo: 'Detalhamento por cidade', sub: 'Clique para editar', larg: 12, tabela: { linhas: L, ordem: { chave: 'diferenca', desc: true }, colunas } },
      ],
    };
  },
};

const colunas = [
  col('cidade', 'Cidade', r => `<b>${esc(r.cidade)}</b>`), col('regional', 'Regional'), col('concessionaria', 'Concessionária'), col('rede', 'Rede'),
  colN('ocupados', 'Ocupados'), colN('licenciados', 'Licenciados'), col('parte', 'Regularizado', r => barraParte(r.parte), { dir: true }),
  colN('valor_poste', 'R$/poste', fmt.brl2), colN('pago', 'Pago/mês', fmt.brl), colN('se_tudo', 'Se tudo/mês', fmt.brl),
  col('diferenca', 'Diferença', r => r.diferenca > 0 ? `<b style="color:var(--critico)">${fmt.brl(r.diferenca)}</b>` : '—', { dir: true }), colSelo('projeto', 'Projeto'), colData('atualizacao', 'Atualizado'),
];

function concessionarias(el, ctx) {
  const Ls = ctx.Lsem('concessionaria'), sel = ctx.sel('concessionaria');
  const cs = porCategoria(Ls, 'concessionaria', { valor: 'ocupados' }).cats.map(c => {
    const ls = Ls.filter(r => r.concessionaria === c), oc = soma(ls, 'ocupados'), lic = soma(ls, 'licenciados');
    return { c, oc, lic, parte: oc ? lic / oc : 1, pago: soma(ls, 'pago'), cidades: new Set(ls.map(r => r.cidade)).size, valor: ls[0].valor_poste };
  });
  el.innerHTML = `<div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(220px,1fr));gap:10px">${cs.map(x => `
    <button class="kpi" data-clicavel data-c="${esc(x.c)}" style="--cor:var(--${corParte(x.parte)});${sel && sel !== x.c ? 'opacity:.45' : ''}${sel === x.c ? ';border-color:var(--azul);box-shadow:0 0 0 2px var(--foco)' : ''}">
      <span class="rot">${esc(x.c)}<span class="sub" style="margin-left:auto;text-transform:none;letter-spacing:0">${x.cidades} cidade${x.cidades > 1 ? 's' : ''}</span></span>
      <span class="val" style="font-size:22px">${fmt.n(x.oc)} <small style="font-size:12px;color:var(--t3);font-weight:500">postes</small></span>
      ${barraParte(x.parte)}
      <span class="det" style="margin-top:6px">${fmt.n(x.lic)} licenciados · ${fmt.brl(x.pago)}/mês · ${fmt.brl2(x.valor)}/poste</span></button>`).join('')}</div>`;
  el.onclick = e => { const b = e.target.closest('[data-c]'); if (b) ctx.filtrar('concessionaria', b.dataset.c); };
}
