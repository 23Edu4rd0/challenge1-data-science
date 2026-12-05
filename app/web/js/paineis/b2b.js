import { barras, rosca } from '../graficos.js';
import { fmt, difDias, esc, soma } from '../util.js';
import { selo } from '../ui.js';
import { porCategoria, porMes, media, col, colSelo, colData } from './comum.js';

const STATUS = ['Não iniciada', 'Em andamento', 'Aguardando BP', 'Atrasada', 'Concluída', 'Cancelada'];
const COR_STATUS = { 'Não iniciada': 'azul', 'Em andamento': 'amarelo', 'Aguardando BP': 'lilas', 'Atrasada': 'vermelho', 'Concluída': 'verde', 'Cancelada': '#8b93a3' };
const PRIORIDADES = ['Baixa', 'Média', 'Alta', 'Atividade Crítica'];
const COR_PRIO = { 'Baixa': 'azul', 'Média': 'verde', 'Alta': 'amarelo', 'Atividade Crítica': 'vermelho' };

export default {
  periodo: 'abertura',
  filtros: ['regional', 'status', 'prioridade', 'rede', 'equipe'],
  busca: ['codigo', 'cliente', 'cidade', 'equipe', 'solicitante'],
  dicaBusca: 'Código, cliente, cidade, equipe…',
  rotulos: { mes_abertura: 'Mês de abertura', situacao_prazo: 'Prazo' },
  formatarFiltro: (k, v) => k === 'mes_abertura' ? fmt.mesLongo(v) : v,

  derivar(r, hoje) {
    r.aberto = r.status !== 'Concluída' && r.status !== 'Cancelada';
    r.atrasado = r.aberto && (r.status === 'Atrasada' || (r.prazo && r.prazo < hoje));
    r.urgente = r.aberto && (r.prioridade === 'Alta' || r.prioridade === 'Atividade Crítica');
    r.mes_abertura = r.abertura?.slice(0, 7);
    r.dias_entrega = r.conclusao && r.abertura ? difDias(r.conclusao, r.abertura) : null;
    r.no_prazo = r.status === 'Concluída' ? !r.prazo || (r.conclusao || '') <= r.prazo : null;
    r.dias_prazo = r.prazo ? difDias(r.prazo, hoje) : null;
    r.situacao_prazo = !r.aberto ? (r.status === 'Cancelada' ? 'Cancelada' : r.no_prazo ? 'Entregue no prazo' : 'Entregue com atraso')
      : r.atrasado ? 'Atrasado' : r.dias_prazo != null && r.dias_prazo <= 7 ? 'Vence em 7 dias' : 'No prazo';
  },

  painel(ctx) {
    const { L } = ctx;
    const abertos = L.filter(r => r.aberto), atrasados = abertos.filter(r => r.atrasado), urgentes = abertos.filter(r => r.urgente);
    const concluidos = L.filter(r => r.status === 'Concluída'), noPrazo = concluidos.filter(r => r.no_prazo);
    const aprovados = L.filter(r => r.aprovado === 'Sim' && r.status !== 'Cancelada');
    const mrr = soma(aprovados, 'mensalidade'), naoAprov = soma(L.filter(r => r.aprovado === 'Não' && r.status !== 'Cancelada'), 'mensalidade');
    const prazoMedio = media(concluidos.map(r => r.dias_entrega).filter(v => v != null));
    const pNoPrazo = concluidos.length ? noPrazo.length / concluidos.length : null;
    const lista = (t, ls) => () => ctx.abrirLista(t, ls);
    const meses = ctx.meses();

    const st = porCategoria(ctx.Lsem('status'), 'status', { ordem: STATUS });
    const pr = porCategoria(ctx.Lsem('prioridade').filter(r => r.aberto), 'prioridade', { ordem: PRIORIDADES });
    const eqLs = ctx.Lsem('equipe'), equipes = porCategoria(eqLs, 'equipe').cats;
    const reg = porCategoria(ctx.Lsem('regional').filter(r => r.aprovado === 'Sim' && r.status !== 'Cancelada'), 'regional', { valor: 'mensalidade' });
    const svLs = ctx.Lsem('servico'), sv = porCategoria(svLs, 'servico');

    return {
      kpis: [
        { rotulo: 'Projetos', valor: fmt.n(L.length), detalhe: ` ${fmt.n(abertos.length)} em aberto`, comparar: ctx.comp(ls => ls.length, 'maior', { rotulo: 'abertos vs período anterior' }), aoClicar: lista('Projetos', L) },
        { rotulo: 'Em andamento', valor: fmt.n(abertos.length - atrasados.length), detalhe: 'dentro do prazo', cor: 'azul', aoClicar: lista('Em aberto e no prazo', abertos.filter(r => !r.atrasado)) },
        { rotulo: 'Atrasados', valor: fmt.n(atrasados.length), tom: atrasados.length ? 'critico' : 'bom', cor: 'vermelho', detalhe: `${fmt.pct(atrasados.length / (abertos.length || 1))} dos em aberto`, aoClicar: lista('Projetos atrasados', atrasados) },
        { rotulo: 'Urgentes', valor: fmt.n(urgentes.length), tom: urgentes.length ? 'atencao' : '', cor: 'amarelo', detalhe: 'prioridade alta ou crítica', aoClicar: lista('Projetos urgentes', urgentes) },
        { rotulo: 'Concluídos', valor: fmt.n(concluidos.length), cor: 'verde', detalhe: pNoPrazo == null ? '' : selo(fmt.pct(pNoPrazo) + ' no prazo', pNoPrazo >= .8 ? 'bom' : pNoPrazo >= .6 ? 'atencao' : 'critico'), aoClicar: lista('Projetos concluídos', concluidos) },
        { rotulo: 'Valor aprovado', valor: fmt.brlc(mrr), cor: 'verde', detalhe: `por mês · ${fmt.brlc(naoAprov)} não aprovado`, aoClicar: lista('Projetos com valor aprovado', aprovados) },
        { rotulo: 'Prazo médio', valor: prazoMedio == null ? '—' : fmt.n(prazoMedio) + ' dias', detalhe: 'da abertura à conclusão' },
      ],
      blocos: [
        {
          titulo: 'Projetos por mês', sub: 'Abertos × concluídos · clique num mês para ver só os abertos nele', larg: 8, campo: 'mes_abertura',
          valorClique: p => meses[p.indice],
          grafico: barras({
            cats: meses.map(fmt.mes), selecionado: ctx.sel('mes_abertura') ? fmt.mes(ctx.sel('mes_abertura')) : null,
            series: [
              { nome: 'Abertos', dados: porMes(L, 'abertura', meses), cor: 'azul' },
              { nome: 'Concluídos', dados: porMes(L, 'conclusao', meses), cor: 'verde' },
              { nome: 'Atrasados (abertos)', dados: porMes(atrasados, 'abertura', meses), cor: 'vermelho', tipo: 'line' },
            ],
          }),
        },
        {
          titulo: 'Por status', larg: 4, campo: 'status',
          grafico: rosca({ dados: st.cats.map((k, i) => ({ nome: k, valor: st.vals[i], cor: COR_STATUS[k] })), selecionado: ctx.sel('status'), centro: { rotulo: 'projetos' } }),
        },
        {
          titulo: 'Prioridade', sub: 'Só projetos em aberto', larg: 4, campo: 'prioridade',
          grafico: barras({ cats: pr.cats, horizontal: true, selecionado: ctx.sel('prioridade'), series: [{ nome: 'Projetos', dados: pr.vals, cores: pr.cats.map(k => COR_PRIO[k]) }] }),
        },
        {
          titulo: 'Status por equipe', sub: 'Clique numa barra para filtrar pela equipe', larg: 8, campo: 'equipe',
          grafico: barras({
            cats: equipes, horizontal: true, selecionado: ctx.sel('equipe'),
            series: STATUS.filter(s => eqLs.some(r => r.status === s)).map(s => ({ nome: s, pilha: 't', cor: COR_STATUS[s], dados: equipes.map(e => eqLs.filter(r => r.equipe === e && r.status === s).length) })),
          }),
        },
        {
          titulo: 'Valor aprovado por regional', sub: 'Mensalidade dos contratos aprovados', larg: 6, campo: 'regional',
          grafico: barras({ cats: reg.cats, formato: fmt.brlc, selecionado: ctx.sel('regional'), rotulos: true, series: [{ nome: 'Mensalidade', dados: reg.vals, cor: 'verde' }] }),
        },
        {
          titulo: 'Serviços', sub: 'Fibra × wireless', larg: 6, campo: 'servico',
          grafico: barras({
            cats: sv.cats, horizontal: true, selecionado: ctx.sel('servico'),
            series: ['Fibra', 'Wireless'].map((rd, i) => ({ nome: rd, pilha: 's', cor: i ? 'lilas' : 'azul', dados: sv.cats.map(c => svLs.filter(r => r.servico === c && r.rede === rd).length) })),
          }),
        },
        {
          titulo: 'Prazos em aberto', sub: 'Do mais atrasado para o mais folgado · clique para editar', larg: 12,
          tabela: {
            linhas: abertos, ordem: { chave: 'dias_prazo', desc: false }, porPagina: 8,
            colunas: [
              col('codigo', 'Código', r => `<b>${esc(r.codigo)}</b>`), col('cliente', 'Cliente'), col('cidade', 'Cidade'),
              colSelo('status', 'Status'), colSelo('prioridade', 'Prioridade'), col('equipe', 'Equipe'), colData('prazo', 'Prazo'),
              col('dias_prazo', 'Situação', r => r.dias_prazo == null ? '—' : r.atrasado ? selo(`${-r.dias_prazo} dias de atraso`, 'critico') : r.dias_prazo <= 7 ? selo(`vence em ${r.dias_prazo} dias`, 'atencao') : selo(`${r.dias_prazo} dias`, 'bom'), { valor: r => r.dias_prazo }),
              col('mensalidade', 'Mensalidade', r => fmt.brl(r.mensalidade), { dir: true, valor: r => r.mensalidade }),
            ],
          },
        },
      ],
    };
  },
};
