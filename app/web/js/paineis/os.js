// Ordens de serviço: agenda de campo, produtividade das equipes, improdutivas e pontualidade.
import { barras, rosca } from '../graficos.js';
import { fmt, esc, somaDias, difDias } from '../util.js';
import { selo } from '../ui.js';
import { porCategoria, media, col, colSelo, colData, diasTexto } from './comum.js';

const TIPOS = ['Instalação', 'Reparo', 'Mudança de endereço', 'Retirada de equipamento', 'Manutenção preventiva'];
const COR_TIPO = { 'Instalação': 'verde', 'Reparo': 'vermelho', 'Mudança de endereço': 'azul', 'Retirada de equipamento': 'amarelo', 'Manutenção preventiva': 'lilas' };
const STATUS = ['Agendada', 'Em execução', 'Concluída', 'Improdutiva', 'Reagendada', 'Cancelada'];
const COR_STATUS = { 'Agendada': 'azul', 'Em execução': 'amarelo', 'Concluída': 'verde', 'Improdutiva': 'vermelho', 'Reagendada': 'lilas', 'Cancelada': '#8b93a3' };
const DSEM = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb'];

/** Indicadores de campo de um conjunto de OS. */
export function resumoOS(ls) {
  const conc = ls.filter(r => r.status === 'Concluída'), imp = ls.filter(r => r.status === 'Improdutiva');
  const visitas = conc.length + imp.length;
  return {
    total: ls.length, concluidas: conc.length, improdutivas: imp.length,
    improdutividade: visitas ? imp.length / visitas : null,
    pontualidade: conc.length ? conc.filter(r => r.pontual).length / conc.length : null,
    duracao: media(conc.map(r => r.duracao).filter(v => v != null)),
  };
}

export default {
  periodo: 'agendada',
  periodoInicial: '30d',
  filtros: ['regional', 'tipo', 'tecnico', 'status', 'motivo'],
  busca: ['numero', 'cliente', 'cidade', 'tecnico', 'protocolo'],
  dicaBusca: 'OS, cliente, cidade, equipe…',
  rotulos: { tecnico: 'Equipe', motivo: 'Motivo da improdutiva', atrasada: 'Atrasada' },
  formatarFiltro: (k, v) => k === 'atrasada' ? (String(v) === 'true' ? 'sim' : 'não') : v,

  derivar(r, hoje) {
    r.aberta = ['Agendada', 'Reagendada', 'Em execução'].includes(r.status);
    r.dias = r.agendada ? difDias(r.agendada, hoje) : null;
    r.pontual = r.status === 'Concluída' && !!r.executada && r.executada <= r.agendada;
    r.atrasada = r.aberta && r.dias != null && r.dias < 0;
  },

  painel(ctx) {
    const { L, hoje } = ctx;
    const o = resumoOS(L);
    const T = ctx.Lper(); // agenda não depende do período
    const hojeLs = T.filter(r => r.agendada === hoje && r.status !== 'Cancelada');
    const prox7 = T.filter(r => r.aberta && r.dias > 0 && r.dias <= 7), atrasadas = T.filter(r => r.atrasada);
    const lista = (t, ls) => () => ctx.abrirLista(t, ls);
    const cmp = (f, bom, pontos) => ctx.comp(ls => f(resumoOS(ls)), bom, { pontos });

    const dias14 = Array.from({ length: 15 }, (_, i) => somaDias(hoje, i));
    const agenda = TIPOS.map(t => ({ nome: t, pilha: 'a', cor: COR_TIPO[t], dados: dias14.map(d => T.filter(r => r.agendada === d && r.tipo === t && r.status !== 'Cancelada').length) }));
    const rotDia = dias14.map((d, i) => i === 0 ? 'hoje' : `${DSEM[new Date(d + 'T12:00').getDay()]} ${d.slice(8, 10)}`);

    const Le = ctx.Lsem('tecnico'), eqs = porCategoria(Le.filter(r => r.status === 'Concluída' || r.status === 'Improdutiva'), 'tecnico').cats;
    const st = porCategoria(ctx.Lsem('status'), 'status', { ordem: STATUS });
    const mot = porCategoria(ctx.Lsem('motivo').filter(r => r.status === 'Improdutiva'), 'motivo');
    const tp = porCategoria(L.filter(r => r.status === 'Concluída'), 'tipo', { ordem: TIPOS });
    const durTipo = tp.cats.map(t => media(L.filter(r => r.tipo === t && r.duracao != null).map(r => r.duracao)) || 0);

    const equipes = [...new Set(L.map(r => r.tecnico).filter(Boolean))].map(n => {
      const ls = L.filter(r => r.tecnico === n), x = resumoOS(ls);
      const diasTrab = new Set(ls.filter(r => r.status === 'Concluída').map(r => r.executada)).size;
      return { id: n, tecnico: n, regional: ls[0]?.regional, ...x, porDia: diasTrab ? x.concluidas / diasTrab : null };
    });

    return {
      kpis: [
        { rotulo: 'OS no período', valor: fmt.n(o.total), detalhe: ` ${fmt.n(o.concluidas)} concluídas`, comparar: ctx.comp(ls => ls.length), aoClicar: lista('OS do período', L) },
        { rotulo: 'Hoje', valor: fmt.n(hojeLs.length), cor: 'azul', detalhe: ` ${fmt.n(hojeLs.filter(r => r.status === 'Concluída').length)} já concluídas`, aoClicar: lista('Agenda de hoje', hojeLs) },
        { rotulo: 'Próximos 7 dias', valor: fmt.n(prox7.length), cor: 'lilas', detalhe: ' OS agendadas', aoClicar: lista('Agenda dos próximos 7 dias', prox7) },
        { rotulo: 'Atrasadas', valor: fmt.n(atrasadas.length), tom: atrasadas.length ? 'critico' : 'bom', cor: 'vermelho', detalhe: ' agendadas para dias que já passaram', aoClicar: lista('OS atrasadas', atrasadas) },
        { rotulo: 'Improdutividade', valor: fmt.pct(o.improdutividade, 1), tom: o.improdutividade > .1 ? 'critico' : o.improdutividade > .07 ? 'atencao' : 'bom', detalhe: ' visitas sem execução', comparar: cmp(x => x.improdutividade, 'menor', true), aoClicar: lista('OS improdutivas', L.filter(r => r.status === 'Improdutiva')) },
        { rotulo: 'Pontualidade', valor: fmt.pct(o.pontualidade), tom: o.pontualidade >= .9 ? 'bom' : 'atencao', detalhe: ' concluídas no dia agendado', comparar: cmp(x => x.pontualidade, 'maior', true) },
        { rotulo: 'Duração média', valor: o.duracao == null ? '—' : fmt.n(o.duracao) + ' min', detalhe: ' por OS concluída', comparar: cmp(x => x.duracao, 'menor') },
      ],
      blocos: [
        { titulo: 'Agenda dos próximos 14 dias', sub: 'OS agendadas por tipo · não depende do período', larg: 8, grafico: barras({ cats: rotDia, series: agenda }) },
        { titulo: 'Status', larg: 4, campo: 'status', grafico: rosca({ dados: st.cats.map((k, i) => ({ nome: k, valor: st.vals[i], cor: COR_STATUS[k] })), selecionado: ctx.sel('status'), centro: { rotulo: 'OS' } }) },
        {
          titulo: 'Produção por equipe', sub: 'Concluídas × improdutivas · clique para filtrar', larg: 6, campo: 'tecnico',
          grafico: barras({ cats: eqs, horizontal: true, selecionado: ctx.sel('tecnico'), series: [
            { nome: 'Concluídas', pilha: 'p', cor: 'verde', dados: eqs.map(e => Le.filter(r => r.tecnico === e && r.status === 'Concluída').length) },
            { nome: 'Improdutivas', pilha: 'p', cor: 'vermelho', dados: eqs.map(e => Le.filter(r => r.tecnico === e && r.status === 'Improdutiva').length) },
          ] }),
        },
        { titulo: 'Motivos de improdutiva', sub: 'O que impediu a execução', larg: 6, campo: 'motivo', grafico: barras({ cats: mot.cats, horizontal: true, selecionado: ctx.sel('motivo'), series: [{ nome: 'OS', dados: mot.vals, cor: 'vermelho' }] }) },
        { titulo: 'Duração média por tipo', sub: 'Minutos por OS concluída', larg: 5, campo: 'tipo', grafico: barras({ cats: tp.cats, horizontal: true, formato: v => fmt.n(v) + ' min', rotulos: true, selecionado: ctx.sel('tipo'), series: [{ nome: 'Duração', dados: durTipo, cores: tp.cats.map(t => COR_TIPO[t]) }] }) },
        {
          titulo: 'Equipes', sub: 'Desempenho no período', larg: 7,
          tabela: {
            linhas: equipes, ordem: { chave: 'concluidas', desc: true }, porPagina: 8, aoClicar: r => ctx.filtrar('tecnico', r.tecnico),
            colunas: [
              col('tecnico', 'Equipe', r => `<b>${esc(r.tecnico)}</b>`), col('regional', 'Regional'),
              col('concluidas', 'Concluídas', r => fmt.n(r.concluidas), { dir: true }), col('porDia', 'Por dia', r => fmt.n1(r.porDia), { dir: true }),
              col('improdutividade', 'Improdutivas', r => selo(fmt.pct(r.improdutividade, 1), r.improdutividade > .1 ? 'critico' : r.improdutividade > .07 ? 'atencao' : 'bom'), { dir: true, valor: r => r.improdutividade }),
              col('pontualidade', 'Pontualidade', r => fmt.pct(r.pontualidade), { dir: true, valor: r => r.pontualidade }),
            ],
          },
        },
        {
          titulo: 'Agenda de hoje e atrasadas', sub: 'O que a operação precisa resolver agora', larg: 12,
          tabela: {
            linhas: [...atrasadas, ...hojeLs.filter(r => r.aberta)], ordem: { chave: 'agendada', desc: false }, porPagina: 8, vazio: 'Nada pendente para hoje.',
            colunas: [
              col('numero', 'OS', r => `<b>${esc(r.numero)}</b>`), colSelo('tipo', 'Tipo'), col('cliente', 'Cliente'), col('cidade', 'Cidade'), col('tecnico', 'Equipe'),
              colData('agendada', 'Agendada'), colSelo('status', 'Status'), col('dias', 'Situação', r => r.atrasada ? selo(`atrasada ${diasTexto(r.dias).replace('há ', '')}`, 'critico') : selo('hoje', 'azul'), { valor: r => r.dias }),
            ],
          },
        },
      ],
    };
  },
};
