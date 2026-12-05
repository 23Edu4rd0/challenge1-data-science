import { barras, rosca } from '../graficos.js';
import { fmt, esc, soma, difDias } from '../util.js';
import { selo } from '../ui.js';
import { porCategoria, porMes, col, colSelo, colData, diasTexto } from './comum.js';

export default {
  periodo: 'data',
  filtros: ['regional', 'tipo', 'categoria', 'pagamento'],
  busca: ['descricao', 'categoria'],
  dicaBusca: 'Descrição ou categoria…',
  rotulos: { mes: 'Mês', pagamento: 'Pagamento' },
  formatarFiltro: (k, v) => k === 'mes' ? fmt.mesLongo(v) : v,

  derivar(r, hoje) {
    r.mes = r.data?.slice(0, 7);
    r.receita = r.tipo === 'Receita' ? r.valor || 0 : 0;
    r.despesa = r.tipo === 'Despesa' ? r.valor || 0 : 0;
    r.vencido = r.situacao === 'Pendente' && !!r.vencimento && r.vencimento < hoje;
    r.dias_venc = r.vencimento ? difDias(r.vencimento, hoje) : null;
    r.pagamento = r.situacao === 'Pago' ? 'Pago' : r.vencido ? 'Vencido' : 'A vencer';
  },

  painel(ctx) {
    const { L } = ctx;
    const rec = soma(L, 'receita'), desp = soma(L, 'despesa'), res = rec - desp, margem = rec ? res / rec : null;
    const pend = L.filter(r => r.situacao === 'Pendente');
    const aReceber = pend.filter(r => r.tipo === 'Receita'), aPagar = pend.filter(r => r.tipo === 'Despesa'), vencidos = pend.filter(r => r.vencido);
    const lista = (t, ls) => () => ctx.abrirLista(t, ls, colunas);
    const meses = ctx.meses();
    const rm = porMes(L, 'data', meses, 'receita'), dm = porMes(L, 'data', meses, 'despesa');
    let acc = 0; const acumulado = rm.map((v, i) => (acc += v - dm[i]));

    const Ld = ctx.Lsem('categoria').filter(r => r.tipo === 'Despesa'), dc = porCategoria(Ld, 'categoria', { valor: 'valor' });
    const Lrc = ctx.Lsem('categoria').filter(r => r.tipo === 'Receita'), rc = porCategoria(Lrc, 'categoria', { valor: 'valor' });
    const Lr = ctx.Lsem('regional'), regs = porCategoria(Lr, 'regional').cats.sort();

    return {
      kpis: [
        { rotulo: 'Receita', valor: fmt.brlc(rec), cor: 'verde', detalhe: ' no período', comparar: ctx.comp(ls => soma(ls, 'receita')), aoClicar: lista('Receitas', L.filter(r => r.tipo === 'Receita')) },
        { rotulo: 'Despesa', valor: fmt.brlc(desp), cor: 'vermelho', detalhe: ' no período', comparar: ctx.comp(ls => soma(ls, 'despesa'), 'menor'), aoClicar: lista('Despesas', L.filter(r => r.tipo === 'Despesa')) },
        { rotulo: 'Resultado', valor: fmt.brlc(res), tom: res >= 0 ? 'bom' : 'critico', cor: res >= 0 ? 'verde' : 'vermelho', detalhe: 'receita − despesa' },
        { rotulo: 'Margem', valor: fmt.pct(margem, 1), tom: margem >= .15 ? 'bom' : margem >= 0 ? 'atencao' : 'critico', detalhe: 'resultado ÷ receita' },
        { rotulo: 'A receber', valor: fmt.brlc(soma(aReceber, 'valor')), cor: 'azul', detalhe: `${fmt.n(aReceber.length)} lançamentos pendentes`, aoClicar: lista('A receber', aReceber) },
        { rotulo: 'A pagar', valor: fmt.brlc(soma(aPagar, 'valor')), cor: 'laranja', detalhe: `${fmt.n(aPagar.length)} lançamentos pendentes`, aoClicar: lista('A pagar', aPagar) },
        { rotulo: 'Vencidos', valor: fmt.n(vencidos.length), tom: vencidos.length ? 'critico' : 'bom', cor: 'vermelho', detalhe: fmt.brlc(soma(vencidos, 'valor')) + ' em atraso', aoClicar: lista('Pendentes vencidos', vencidos) },
      ],
      blocos: [
        {
          titulo: 'Receita × despesa por mês', sub: 'Linha = resultado do mês · clique num mês para filtrar', larg: 8, campo: 'mes', valorClique: p => meses[p.indice],
          grafico: barras({
            cats: meses.map(fmt.mes), formato: fmt.brlc, selecionado: ctx.sel('mes') ? fmt.mes(ctx.sel('mes')) : null,
            series: [{ nome: 'Receita', dados: rm, cor: 'verde' }, { nome: 'Despesa', dados: dm, cor: 'vermelho' }, { nome: 'Resultado', dados: rm.map((v, i) => v - dm[i]), cor: 'azul', tipo: 'line' }],
          }),
        },
        {
          titulo: 'Despesas por categoria', larg: 4, campo: 'categoria',
          grafico: rosca({ dados: dc.cats.map((k, i) => ({ nome: k, valor: dc.vals[i] })), formato: fmt.brlc, selecionado: ctx.sel('categoria'), centro: { valor: fmt.brlc(soma(Ld, 'valor')), rotulo: 'despesas' } }),
        },
        {
          titulo: 'Resultado por regional', sub: 'Receita e despesa lado a lado', larg: 6, campo: 'regional',
          grafico: barras({
            cats: regs, formato: fmt.brlc, selecionado: ctx.sel('regional'),
            series: [{ nome: 'Receita', cor: 'verde', dados: regs.map(k => soma(Lr.filter(r => r.regional === k), 'receita')) },
              { nome: 'Despesa', cor: 'vermelho', dados: regs.map(k => soma(Lr.filter(r => r.regional === k), 'despesa')) },
              { nome: 'Resultado', cor: 'azul', tipo: 'line', dados: regs.map(k => { const ls = Lr.filter(r => r.regional === k); return soma(ls, 'receita') - soma(ls, 'despesa'); }) }],
          }),
        },
        {
          titulo: 'Resultado acumulado', sub: 'Quanto o caixa cresceu desde o início do período', larg: 6,
          grafico: barras({ cats: meses.map(fmt.mes), formato: fmt.brlc, legenda: false, series: [{ nome: 'Acumulado', dados: acumulado, cor: 'azul', tipo: 'line', area: true }] }),
        },
        {
          titulo: 'Receitas por categoria', larg: 6, campo: 'categoria',
          grafico: barras({ cats: rc.cats, horizontal: true, formato: fmt.brlc, selecionado: ctx.sel('categoria'), series: [{ nome: 'Receita', dados: rc.vals, cor: 'verde' }] }),
        },
        { titulo: 'Próximos vencimentos', sub: 'Pendentes, dos mais urgentes para os mais distantes', larg: 6, render: el => vencimentos(el, pend, ctx) },
        { titulo: 'Lançamentos pendentes', larg: 12, tabela: { linhas: pend, ordem: { chave: 'vencimento', desc: false }, colunas, vazio: 'Nenhum lançamento pendente.' } },
      ],
    };
  },
};

const colunas = [
  colData('data', 'Competência'), colSelo('tipo', 'Tipo'), col('categoria', 'Categoria'), col('descricao', 'Descrição'), col('regional', 'Regional'),
  col('valor', 'Valor', r => `<b>${fmt.brl2(r.valor)}</b>`, { dir: true }), colData('vencimento', 'Vencimento'),
  col('situacao', 'Situação', r => r.vencido ? selo('Vencido', 'critico') : selo(r.situacao), { valor: r => r.vencido ? 'A' : r.situacao }),
];

function vencimentos(el, pend, ctx) {
  const ls = pend.filter(r => r.vencimento).sort((a, b) => a.vencimento.localeCompare(b.vencimento)).slice(0, 8);
  if (!ls.length) { el.innerHTML = '<div class="vazio">Nada pendente.</div>'; return; }
  const MES = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];
  el.innerHTML = `<div class="lista">${ls.map(r => `<div class="item" data-id="${r.id}"><div class="data-cal"><b>${r.vencimento.slice(8)}</b><small>${MES[+r.vencimento.slice(5, 7) - 1]}</small></div>
    <div class="meio"><b>${esc(r.descricao || r.categoria)}</b><small>${esc(r.categoria)} · ${esc(r.regional)} · ${diasTexto(r.dias_venc)}</small></div>
    <div style="text-align:right"><b class="num" style="color:var(--${r.tipo === 'Receita' ? 'bom' : 't1'})">${r.tipo === 'Receita' ? '+' : '−'} ${fmt.brl(r.valor)}</b><br>${r.vencido ? selo('vencido', 'critico') : ''}</div></div>`).join('')}</div>`;
  el.onclick = e => { const i = e.target.closest('[data-id]'); if (i) ctx.editar(pend.find(r => r.id === +i.dataset.id)); };
}
