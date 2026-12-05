// Clientes: base de assinantes, ativações, cancelamentos (churn), motivos, ARPU e receita recorrente.
import { barras, rosca } from '../graficos.js';
import { fmt, soma, somaMeses } from '../util.js';
import { selo } from '../ui.js';
import { porCategoria, col } from './comum.js';

const PLANOS = ['100 Mega', '300 Mega', '500 Mega', '1 Giga', 'Empresarial'];
const MOTIVOS = [['canc_preco', 'Preço'], ['canc_qualidade', 'Qualidade técnica'], ['canc_mudanca', 'Mudança de endereço'], ['canc_concorrencia', 'Concorrência']];
const COR_MOTIVO = { 'Preço': 'amarelo', 'Qualidade técnica': 'vermelho', 'Mudança de endereço': 'azul', 'Concorrência': 'lilas', 'Não informado': '#8b93a3' };

/** Indicadores de um conjunto de linhas de um mês: base, churn, ARPU… */
export function resumoMes(ls) {
  const base = soma(ls, 'base'), at = soma(ls, 'ativacoes'), canc = soma(ls, 'cancelamentos');
  const inicial = soma(ls, 'base_inicial'), mrr = soma(ls, 'receita');
  return { base, at, canc, liquido: at - canc, churn: inicial ? canc / inicial : null, arpu: base ? mrr / base : null, mrr };
}
export const ultimoMes = ls => ls.reduce((m, r) => (r.mes_ref > m ? r.mes_ref : m), '');

export default {
  periodo: 'mes',
  filtros: ['regional', 'plano'],
  busca: ['regional', 'plano'],
  dicaBusca: 'Regional ou plano…',
  rotulos: { mes_ref: 'Mês' },
  formatarFiltro: (k, v) => k === 'mes_ref' ? fmt.mesLongo(v) : v,

  derivar(r) {
    r.mes_ref = r.mes?.slice(0, 7);
    r.base_inicial = (r.base || 0) - (r.ativacoes || 0) + (r.cancelamentos || 0);
    r.liquido = (r.ativacoes || 0) - (r.cancelamentos || 0);
    r.churn = r.base_inicial ? (r.cancelamentos || 0) / r.base_inicial : null;
    r.receita = (r.base || 0) * (r.preco || 0);
  },

  painel(ctx) {
    const { L } = ctx;
    const ult = ultimoMes(L), ant = ult ? somaMeses(ult + '-01', -1).slice(0, 7) : '';
    const Lu = L.filter(r => r.mes_ref === ult), Lp = ctx.Lper().filter(r => r.mes_ref === ant);
    const u = resumoMes(Lu), p = resumoMes(Lp);
    const meses = [...new Set(L.map(r => r.mes_ref))].sort();
    const porM = meses.map(m => resumoMes(L.filter(r => r.mes_ref === m)));
    const cmp = (a, b, bom = 'maior', pontos = false) => Lp.length ? { atual: a, anterior: b, bom, pontos, rotulo: `vs ${fmt.mes(ant)}` } : null;
    const nomeMes = ult ? fmt.mesLongo(ult) : '';
    const lista = (t, ls) => () => ctx.abrirLista(t, ls);

    // motivos no período
    const motivos = MOTIVOS.map(([k, n]) => ({ nome: n, valor: soma(L, k), cor: COR_MOTIVO[n] }));
    const semMotivo = soma(L, 'cancelamentos') - motivos.reduce((s, m) => s + m.valor, 0);
    if (semMotivo > 0) motivos.push({ nome: 'Não informado', valor: semMotivo, cor: COR_MOTIVO['Não informado'] });

    // por regional (último mês)
    const LuR = ctx.Lsem('regional').filter(r => r.mes_ref === ult);
    const regs = [...new Set(LuR.map(r => r.regional))].sort();
    const porReg = regs.map(g => ({ regional: g, id: g, ...resumoMes(LuR.filter(r => r.regional === g)) }));
    // churn médio do período por regional (mais estável que um mês só)
    const LR = ctx.Lsem('regional');
    const churnPeriodo = regs.map(g => { const ls = LR.filter(r => r.regional === g); const ini = soma(ls, 'base_inicial'); return ini ? soma(ls, 'cancelamentos') / ini : 0; });

    const LuP = ctx.Lsem('plano').filter(r => r.mes_ref === ult);
    const pl = porCategoria(LuP, 'plano', { valor: 'base', ordem: PLANOS });

    return {
      kpis: [
        { rotulo: 'Clientes ativos', valor: fmt.n(u.base), cor: 'azul', detalhe: ` em ${nomeMes}`, comparar: cmp(u.base, p.base), aoClicar: lista(`Base em ${nomeMes}`, Lu) },
        { rotulo: 'Ativações', valor: fmt.n(u.at), cor: 'verde', detalhe: ' no mês', comparar: cmp(u.at, p.at) },
        { rotulo: 'Cancelamentos', valor: fmt.n(u.canc), cor: 'vermelho', detalhe: ' no mês', comparar: cmp(u.canc, p.canc, 'menor') },
        { rotulo: 'Churn', valor: fmt.pct(u.churn, 2), tom: u.churn > .025 ? 'critico' : u.churn > .018 ? 'atencao' : 'bom', detalhe: ' ao mês', comparar: cmp(u.churn, p.churn, 'menor', true), dica: 'Cancelamentos ÷ base no início do mês' },
        { rotulo: 'Crescimento líquido', valor: (u.liquido > 0 ? '+' : '') + fmt.n(u.liquido), tom: u.liquido >= 0 ? 'bom' : 'critico', detalhe: ' ativações − cancelamentos' },
        { rotulo: 'ARPU', valor: fmt.brl2(u.arpu), cor: 'lilas', detalhe: ' receita média por cliente', comparar: cmp(u.arpu, p.arpu) },
        { rotulo: 'Receita recorrente', valor: fmt.brlc(u.mrr), cor: 'verde', detalhe: ' por mês (MRR)', comparar: cmp(u.mrr, p.mrr) },
      ],
      blocos: [
        {
          titulo: 'Evolução da base', sub: 'Clientes ativos no fim de cada mês · clique num mês para filtrar', larg: 6, campo: 'mes_ref', valorClique: x => meses[x.indice],
          grafico: barras({ cats: meses.map(fmt.mes), legenda: false, escala: true, selecionado: ctx.sel('mes_ref') ? fmt.mes(ctx.sel('mes_ref')) : null, series: [{ nome: 'Clientes', dados: porM.map(x => x.base), cor: 'azul', tipo: 'line', area: true }] }),
        },
        {
          titulo: 'Ativações × cancelamentos', sub: 'Linha = churn mensal (eixo da direita)', larg: 6, campo: 'mes_ref', valorClique: x => meses[x.indice],
          grafico: barras({
            cats: meses.map(fmt.mes), eixoDir: { formato: v => fmt.pct(v, 1) },
            series: [{ nome: 'Ativações', dados: porM.map(x => x.at), cor: 'verde' }, { nome: 'Cancelamentos', dados: porM.map(x => x.canc), cor: 'vermelho' },
              { nome: 'Churn', dados: porM.map(x => x.churn), cor: 'amarelo', tipo: 'line', eixo: 1 }],
          }),
        },
        { titulo: 'Por que os clientes saem', sub: 'Motivos de cancelamento no período', larg: 4, grafico: rosca({ dados: motivos.filter(m => m.valor), centro: { rotulo: 'cancelamentos' } }) },
        {
          titulo: 'Base por plano', sub: `Em ${nomeMes} · clique para filtrar`, larg: 4, campo: 'plano',
          grafico: rosca({ dados: pl.cats.map((k, i) => ({ nome: k, valor: pl.vals[i] })), selecionado: ctx.sel('plano'), centro: { rotulo: 'clientes' } }),
        },
        {
          titulo: 'Churn por regional', sub: 'Média do período', larg: 4, campo: 'regional',
          grafico: barras({ cats: regs, formato: v => fmt.pct(v, 1), rotulos: true, selecionado: ctx.sel('regional'), series: [{ nome: 'Churn', dados: churnPeriodo, cores: churnPeriodo.map(v => v > .025 ? 'vermelho' : v > .018 ? 'amarelo' : 'verde') }] }),
        },
        {
          titulo: 'Crescimento líquido por mês', sub: 'Ativações − cancelamentos', larg: 6, campo: 'mes_ref', valorClique: x => meses[x.indice],
          grafico: barras({ cats: meses.map(fmt.mes), legenda: false, series: [{ nome: 'Líquido', dados: porM.map(x => x.liquido), cores: porM.map(x => x.liquido >= 0 ? 'verde' : 'vermelho') }] }),
        },
        {
          titulo: 'ARPU por regional', sub: `Receita média por cliente em ${nomeMes}`, larg: 6, campo: 'regional',
          grafico: barras({ cats: porReg.map(x => x.regional), formato: fmt.brl, rotulos: true, selecionado: ctx.sel('regional'), series: [{ nome: 'ARPU', dados: porReg.map(x => x.arpu), cor: 'lilas' }] }),
        },
        {
          titulo: 'Resumo por regional', sub: `${nomeMes} · comparado ao mês anterior`, larg: 12,
          tabela: {
            linhas: porReg, ordem: { chave: 'base', desc: true }, porPagina: 10, aoClicar: r => ctx.filtrar('regional', r.regional),
            colunas: [
              col('regional', 'Regional', r => `<b>${r.regional}</b>`),
              col('base', 'Clientes', r => fmt.n(r.base), { dir: true }),
              col('at', 'Ativações', r => fmt.n(r.at), { dir: true }), col('canc', 'Cancelamentos', r => fmt.n(r.canc), { dir: true }),
              col('liquido', 'Líquido', r => `<span style="color:var(--${r.liquido >= 0 ? 'verde' : 'vermelho'})">${r.liquido > 0 ? '+' : ''}${fmt.n(r.liquido)}</span>`, { dir: true }),
              col('churn', 'Churn', r => selo(fmt.pct(r.churn, 2), r.churn > .025 ? 'critico' : r.churn > .018 ? 'atencao' : 'bom'), { dir: true }),
              col('arpu', 'ARPU', r => fmt.brl2(r.arpu), { dir: true }), col('mrr', 'Receita/mês', r => fmt.brlc(r.mrr), { dir: true }),
            ],
          },
        },
      ],
    };
  },
};
