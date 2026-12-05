// Atendimento: fila, SLA, tempo de solução, satisfação (CSAT), reincidência e quando os clientes mais chamam.
import { barras, rosca, calor } from '../graficos.js';
import { fmt, esc, msDe, meses as listaMeses, somaDias, difDias } from '../util.js';
import { selo } from '../ui.js';
import { porCategoria, media, col, colSelo } from './comum.js';

export const ABERTOS = ['Aberto', 'Em atendimento', 'Aguardando cliente'];
const DIAS = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];
const HORAS = Array.from({ length: 24 }, (_, h) => String(h).padStart(2, '0') + 'h');
const COR_STATUS = { 'Aberto': 'amarelo', 'Em atendimento': 'azul', 'Aguardando cliente': 'lilas', 'Resolvido': 'verde', 'Cancelado': '#8b93a3' };

/** Indicadores de atendimento de um conjunto de chamados. */
export function resumoAtendimento(ls) {
  const resolvidos = ls.filter(r => r.status === 'Resolvido' && r.horas != null);
  const notas = ls.filter(r => r.nota != null);
  return {
    total: ls.length, resolvidos: resolvidos.length,
    sla: resolvidos.length ? resolvidos.filter(r => r.no_sla).length / resolvidos.length : null,
    tma: media(resolvidos.map(r => r.horas)),
    csat: notas.length ? notas.filter(r => r.nota >= 4).length / notas.length : null,
    reincidencia: ls.length ? ls.filter(r => r.reincidente === 'Sim').length / ls.length : null,
  };
}

export default {
  periodo: 'abertura',
  periodoInicial: '30d',
  filtros: ['regional', 'tipo', 'canal', 'atendente', 'status'],
  busca: ['protocolo', 'cliente', 'cidade', 'atendente'],
  dicaBusca: 'Protocolo, cliente, cidade, atendente…',
  rotulos: { tipo: 'Motivo', situacao_sla: 'SLA', dia: 'Dia' },
  formatarFiltro: (k, v) => k === 'dia' ? fmt.data(v) : v,

  derivar(r) {
    const ini = msDe(r.abertura), fim = r.fechamento ? msDe(r.fechamento) : Date.now();
    r.dia = r.abertura?.slice(0, 10);
    r.aberto = ABERTOS.includes(r.status);
    r.horas = Number.isFinite(ini) && Number.isFinite(fim) ? Math.max(0, (fim - ini) / 36e5) : null;
    r.sla_h = r.sla || 24;
    r.no_sla = r.horas != null && r.horas <= r.sla_h;
    r.restante = r.aberto ? r.sla_h - r.horas : null;
    r.situacao_sla = r.status === 'Cancelado' ? 'Cancelado' : r.aberto ? (r.no_sla ? 'Em aberto no prazo' : 'SLA estourado') : r.no_sla ? 'Dentro do SLA' : 'Fora do prazo';
    const d = new Date(ini);
    r.dia_semana = Number.isFinite(ini) ? d.getDay() : null;
    r.hora = Number.isFinite(ini) ? d.getHours() : null;
  },

  painel(ctx) {
    const { L } = ctx;
    const a = resumoAtendimento(L);
    const fila = ctx.Lper().filter(r => r.aberto), estourados = fila.filter(r => !r.no_sla);
    const lista = (t, ls) => () => ctx.abrirLista(t, ls);
    const cmp = (f, bom, pontos) => ctx.comp(ls => f(resumoAtendimento(ls)), bom, { pontos });

    // série diária (ou mensal, para períodos longos)
    const { de, ate } = ctx.periodo, dias = difDias(ate, de) + 1;
    let cats, abertos, resolvidos, chave;
    if (dias <= 120) {
      cats = Array.from({ length: dias }, (_, i) => somaDias(de, i)); chave = 'dia';
      const cont = (campo, ls) => { const m = new Map(); ls.forEach(r => { const k = r[campo]?.slice(0, 10); if (k) m.set(k, (m.get(k) || 0) + 1); }); return cats.map(k => m.get(k) || 0); };
      abertos = cont('abertura', L); resolvidos = cont('fechamento', L.filter(r => r.status === 'Resolvido'));
    } else {
      cats = listaMeses(de, ate); chave = null;
      const cont = (campo, ls) => cats.map(m => ls.filter(r => r[campo]?.slice(0, 7) === m).length);
      abertos = cont('abertura', L); resolvidos = cont('fechamento', L.filter(r => r.status === 'Resolvido'));
    }
    const rotCat = chave ? cats.map(d => d.slice(8, 10) + '/' + d.slice(5, 7)) : cats.map(fmt.mes);

    const mot = porCategoria(ctx.Lsem('tipo'), 'tipo');
    const can = porCategoria(ctx.Lsem('canal'), 'canal');
    const LS = ctx.Lsem('tipo').filter(r => r.status === 'Resolvido');
    const slaMot = mot.cats.map(t => { const ls = LS.filter(r => r.tipo === t); return ls.length ? ls.filter(r => r.no_sla).length / ls.length : 0; });

    // mapa de calor dia da semana × hora
    const grade = new Map();
    for (const r of L) if (r.dia_semana != null) { const k = r.dia_semana * 24 + r.hora; grade.set(k, (grade.get(k) || 0) + 1); }
    const pontos = []; for (let d = 0; d < 7; d++) for (let h = 0; h < 24; h++) pontos.push([h, d, grade.get(d * 24 + h) || 0]);

    // ranking de atendentes
    const atend = [...new Set(L.map(r => r.atendente).filter(Boolean))].map(n => ({ id: n, atendente: n, ...resumoAtendimento(L.filter(r => r.atendente === n)) }));

    return {
      kpis: [
        { rotulo: 'Chamados', valor: fmt.n(a.total), detalhe: ' no período', comparar: ctx.comp(ls => ls.length, 'menor'), aoClicar: lista('Chamados do período', L) },
        { rotulo: 'Fila agora', valor: fmt.n(fila.length), cor: 'azul', detalhe: ' chamados em aberto', aoClicar: lista('Fila de atendimento', fila) },
        { rotulo: 'SLA estourado', valor: fmt.n(estourados.length), tom: estourados.length ? 'critico' : 'bom', cor: 'vermelho', detalhe: ' em aberto fora do prazo', aoClicar: lista('Em aberto com SLA estourado', estourados) },
        { rotulo: 'Dentro do SLA', valor: fmt.pct(a.sla, 1), tom: a.sla >= .9 ? 'bom' : a.sla >= .8 ? 'atencao' : 'critico', detalhe: ' dos resolvidos', comparar: cmp(x => x.sla, 'maior', true) },
        { rotulo: 'Tempo médio de solução', valor: fmt.horas(a.tma), cor: 'lilas', detalhe: ' da abertura ao fechamento', comparar: cmp(x => x.tma, 'menor') },
        { rotulo: 'Satisfação', valor: fmt.pct(a.csat), tom: a.csat >= .85 ? 'bom' : a.csat >= .7 ? 'atencao' : 'critico', detalhe: ' notas 4 e 5 (CSAT)', comparar: cmp(x => x.csat, 'maior', true) },
        { rotulo: 'Reincidência', valor: fmt.pct(a.reincidencia, 1), tom: a.reincidencia > .15 ? 'atencao' : '', detalhe: ' voltaram pelo mesmo motivo', comparar: cmp(x => x.reincidencia, 'menor', true), aoClicar: lista('Chamados reincidentes', L.filter(r => r.reincidente === 'Sim')) },
      ],
      blocos: [
        {
          titulo: chave ? 'Chamados por dia' : 'Chamados por mês', sub: chave ? 'Abertos × resolvidos · clique num dia para filtrar' : 'Abertos × resolvidos', larg: 8,
          ...(chave ? { campo: 'dia', valorClique: x => cats[x.indice] } : {}),
          grafico: barras({ cats: rotCat, selecionado: ctx.sel('dia') ? ctx.sel('dia').slice(8, 10) + '/' + ctx.sel('dia').slice(5, 7) : null, series: [{ nome: 'Abertos', dados: abertos, cor: 'azul' }, { nome: 'Resolvidos', dados: resolvidos, cor: 'verde', tipo: 'line' }] }),
        },
        { titulo: 'Motivos', sub: 'Clique para filtrar', larg: 4, campo: 'tipo', grafico: barras({ cats: mot.cats, horizontal: true, selecionado: ctx.sel('tipo'), series: [{ nome: 'Chamados', dados: mot.vals, cor: 'azul' }] }) },
        { titulo: 'Quando os clientes chamam', sub: 'Dia da semana × hora de abertura · ajuda a escalar a equipe', larg: 8, altura: 'alto', grafico: calor({ x: HORAS, y: DIAS, dados: pontos, rotulo: 'chamados' }) },
        { titulo: 'Canais', larg: 4, campo: 'canal', grafico: rosca({ dados: can.cats.map((k, i) => ({ nome: k, valor: can.vals[i] })), selecionado: ctx.sel('canal'), centro: { rotulo: 'chamados' } }) },
        {
          titulo: 'SLA cumprido por motivo', sub: 'Resolvidos dentro do prazo', larg: 6, campo: 'tipo',
          grafico: barras({ cats: mot.cats, horizontal: true, formato: v => fmt.pct(v), max: 1, selecionado: ctx.sel('tipo'), series: [{ nome: 'No SLA', dados: slaMot, cores: slaMot.map(v => v >= .9 ? 'verde' : v >= .8 ? 'amarelo' : 'vermelho') }] }),
        },
        {
          titulo: 'Atendentes', sub: 'Clique para filtrar pelo atendente', larg: 6,
          tabela: {
            linhas: atend, ordem: { chave: 'total', desc: true }, porPagina: 9, aoClicar: r => ctx.filtrar('atendente', r.atendente),
            colunas: [
              col('atendente', 'Atendente', r => `<b>${esc(r.atendente)}</b>`), col('total', 'Chamados', r => fmt.n(r.total), { dir: true }),
              col('tma', 'Tempo médio', r => fmt.horas(r.tma), { dir: true }),
              col('sla', 'SLA', r => selo(fmt.pct(r.sla), r.sla >= .9 ? 'bom' : r.sla >= .8 ? 'atencao' : 'critico'), { dir: true, valor: r => r.sla }),
              col('csat', 'Satisfação', r => fmt.pct(r.csat), { dir: true, valor: r => r.csat }),
            ],
          },
        },
        {
          titulo: 'Fila de atendimento', sub: 'Em aberto, do mais urgente para o menos · não depende do período', larg: 12,
          tabela: {
            linhas: fila, ordem: { chave: 'restante', desc: false }, porPagina: 8, vazio: 'Nenhum chamado em aberto.',
            colunas: [
              col('protocolo', 'Protocolo', r => `<b>${esc(r.protocolo)}</b>`), col('cliente', 'Cliente'), col('cidade', 'Cidade'), colSelo('tipo', 'Motivo'),
              colSelo('status', 'Status'), col('atendente', 'Atendente'), col('abertura', 'Aberto em', r => fmt.dataHora(r.abertura)),
              col('restante', 'Prazo do SLA', r => r.restante < 0 ? selo(`estourado há ${fmt.horas(-r.restante)}`, 'critico') : r.restante < 4 ? selo(`resta ${fmt.horas(r.restante)}`, 'atencao') : selo(`resta ${fmt.horas(r.restante)}`, 'bom'), { valor: r => r.restante }),
            ],
          },
        },
      ],
    };
  },
};
export { COR_STATUS };
