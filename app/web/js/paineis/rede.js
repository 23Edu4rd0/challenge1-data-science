// Rede (NOC): incidentes, clientes afetados, tempo de reparo (MTTR) e disponibilidade percebida pelo cliente.
import { barras, rosca } from '../graficos.js';
import { fmt, esc, msDe, soma, difDias } from '../util.js';
import { selo } from '../ui.js';
import { porCategoria, porMes, media, col, colSelo } from './comum.js';

const TIPOS = ['Rompimento de fibra', 'Queda de energia', 'Falha de equipamento', 'Falha de link / trânsito', 'Manutenção programada', 'Ataque DDoS', 'Outros'];
const COR_TIPO = { 'Rompimento de fibra': 'vermelho', 'Queda de energia': 'amarelo', 'Falha de equipamento': 'laranja', 'Falha de link / trânsito': 'lilas', 'Manutenção programada': 'azul', 'Ataque DDoS': 'rosa', 'Outros': '#8b93a3' };

/** Base de clientes mais recente por regional (vem da aba Clientes). */
export function basePorRegional(clientes = []) {
  const ult = clientes.reduce((m, r) => (r.mes_ref > m ? r.mes_ref : m), '');
  const out = {};
  for (const r of clientes) if (r.mes_ref === ult) out[r.regional] = (out[r.regional] || 0) + (r.base || 0);
  return out;
}

/** Disponibilidade = 1 − clientes·hora sem serviço ÷ clientes·hora possíveis no período. */
export function disponibilidade(incidentes, base, horas) {
  if (!base || !horas) return null;
  return Math.max(0, 1 - soma(incidentes, 'clientes_hora') / (base * horas));
}

export const mttr = ls => media(ls.filter(r => !r.programada && r.status === 'Resolvido').map(r => r.duracao_h));

export default {
  periodo: 'inicio',
  filtros: ['regional', 'tipo', 'cidade', 'status'],
  busca: ['codigo', 'cidade', 'equipamento', 'descricao'],
  dicaBusca: 'Código, cidade, equipamento, descrição…',
  usa: ['clientes'],
  rotulos: { mes: 'Mês' },
  formatarFiltro: (k, v) => k === 'mes' ? fmt.mesLongo(v) : v,

  derivar(r) {
    const ini = msDe(r.inicio), fim = r.fim ? msDe(r.fim) : Date.now();
    r.mes = r.inicio?.slice(0, 7);
    r.ativo = r.status === 'Em andamento';
    r.programada = r.tipo === 'Manutenção programada';
    r.duracao_h = Number.isFinite(ini) && Number.isFinite(fim) ? Math.max(0, (fim - ini) / 36e5) : null;
    r.clientes_hora = (r.clientes || 0) * (r.duracao_h || 0);
  },

  painel(ctx) {
    const { L } = ctx;
    const ativos = ctx.Lper().filter(r => r.ativo);
    const bases = basePorRegional(ctx.D.clientes);
    const regSel = ctx.sel('regional');
    const base = regSel ? bases[regSel] || 0 : Object.values(bases).reduce((a, b) => a + b, 0);
    const horas = (difDias(ctx.periodo.ate, ctx.periodo.de) + 1) * 24;
    const disp = disponibilidade(L, base, horas);
    const m = mttr(L), lista = (t, ls) => () => ctx.abrirLista(t, ls);
    const naoProg = L.filter(r => !r.programada);
    const maior = [...L].sort((a, b) => b.clientes_hora - a.clientes_hora)[0];
    const meses = ctx.meses();

    const tp = porCategoria(ctx.Lsem('tipo'), 'tipo', { ordem: TIPOS });
    const porTipoMes = TIPOS.filter(t => L.some(r => r.tipo === t)).map(t => ({ nome: t, pilha: 'i', cor: COR_TIPO[t], dados: porMes(L.filter(r => r.tipo === t), 'inicio', meses) }));
    const mttrMes = meses.map(mm => mttr(L.filter(r => r.mes === mm)) ?? null);

    const LR = ctx.Lsem('regional'), regs = Object.keys(bases).sort();
    const minReg = regs.map(g => bases[g] ? soma(LR.filter(r => r.regional === g), 'clientes_hora') / bases[g] * 60 : 0);
    const limite = horas * 60 * 0.001; // minutos que cabem em 99,9% de disponibilidade
    const cid = porCategoria(ctx.Lsem('cidade'), 'cidade', { valor: 'clientes_hora', limite: 12 });

    return {
      kpis: [
        { rotulo: 'Incidentes', valor: fmt.n(L.length), detalhe: ` ${fmt.n(L.length - naoProg.length)} programados`, comparar: ctx.comp(ls => ls.length, 'menor'), aoClicar: lista('Incidentes do período', L) },
        { rotulo: 'Em andamento', valor: fmt.n(ativos.length), tom: ativos.length ? 'critico' : 'bom', cor: 'vermelho', detalhe: ativos.length ? ` ${fmt.n(soma(ativos, 'clientes'))} clientes sem serviço agora` : ' rede normalizada', aoClicar: lista('Incidentes em andamento', ativos) },
        { rotulo: 'Disponibilidade', valor: disp == null ? '—' : fmt.pct(disp, 2), tom: disp >= .999 ? 'bom' : disp >= .995 ? 'atencao' : 'critico', detalhe: base ? ` para ${fmt.n(base)} clientes` : ' cadastre a base na aba Clientes', dica: 'Tempo em que o cliente médio teve serviço no período' },
        { rotulo: 'MTTR', valor: fmt.horas(m), cor: 'lilas', detalhe: ' tempo médio de reparo', comparar: ctx.comp(mttr, 'menor'), dica: 'Não conta manutenções programadas' },
        { rotulo: 'Clientes afetados', valor: fmt.nc(soma(L, 'clientes')), cor: 'amarelo', detalhe: ' somando os incidentes', comparar: ctx.comp(ls => soma(ls, 'clientes'), 'menor') },
        { rotulo: 'Clientes·hora parados', valor: fmt.nc(soma(L, 'clientes_hora')), cor: 'laranja', detalhe: ' impacto total', comparar: ctx.comp(ls => soma(ls, 'clientes_hora'), 'menor') },
        { rotulo: 'Maior incidente', valor: maior ? fmt.nc(maior.clientes_hora) : '—', detalhe: maior ? ` ${esc(maior.tipo)} · ${esc(maior.cidade)}` : '', aoClicar: maior ? () => ctx.editar(maior) : null },
      ],
      blocos: [
        {
          titulo: 'Incidentes por mês', sub: 'Por causa · linha = MTTR em horas (eixo da direita)', larg: 8, campo: 'mes', valorClique: x => meses[x.indice],
          grafico: barras({ cats: meses.map(fmt.mes), eixoDir: { formato: v => fmt.n1(v) + ' h' }, series: [...porTipoMes, { nome: 'MTTR', tipo: 'line', eixo: 1, cor: 't1', dados: mttrMes }] }),
        },
        { titulo: 'Causas', sub: 'Clique para filtrar', larg: 4, campo: 'tipo', grafico: rosca({ dados: tp.cats.map((k, i) => ({ nome: k, valor: tp.vals[i], cor: COR_TIPO[k] })), selecionado: ctx.sel('tipo'), centro: { rotulo: 'incidentes' } }) },
        {
          titulo: 'Minutos sem serviço por cliente', sub: `Por regional no período · até ${fmt.n(limite)} min = 99,9% de disponibilidade`, larg: 6, campo: 'regional',
          grafico: barras({ cats: regs, formato: v => fmt.n(v) + ' min', rotulos: true, selecionado: regSel, series: [{ nome: 'Minutos por cliente', dados: minReg, cores: minReg.map(v => v <= limite ? 'verde' : v <= limite * 5 ? 'amarelo' : 'vermelho') }] }),
        },
        { titulo: 'Onde dói mais', sub: 'Cidades com mais clientes·hora sem serviço', larg: 6, campo: 'cidade', grafico: barras({ cats: cid.cats, horizontal: true, formato: fmt.nc, selecionado: ctx.sel('cidade'), series: [{ nome: 'Clientes·hora', dados: cid.vals, cor: 'laranja' }] }) },
        {
          titulo: 'Incidentes', sub: 'Em andamento primeiro, depois os de maior impacto', larg: 12,
          tabela: {
            linhas: [...L.filter(r => r.ativo), ...L.filter(r => !r.ativo).sort((a, b) => b.clientes_hora - a.clientes_hora)], porPagina: 8,
            colunas: [
              col('codigo', 'Código', r => `<b>${esc(r.codigo)}</b>`), colSelo('tipo', 'Causa'), col('cidade', 'Cidade'), col('equipamento', 'Equipamento'),
              col('inicio', 'Início', r => fmt.dataHora(r.inicio)), col('duracao_h', 'Duração', r => r.ativo ? selo('há ' + fmt.horas(r.duracao_h), 'critico') : fmt.horas(r.duracao_h), { dir: true, valor: r => r.duracao_h }),
              col('clientes', 'Clientes', r => fmt.n(r.clientes), { dir: true }), col('clientes_hora', 'Clientes·hora', r => fmt.nc(r.clientes_hora), { dir: true, valor: r => r.clientes_hora }),
              col('descricao', 'Descrição', r => `<span class="sub">${esc(r.descricao || '')}</span>`),
            ],
          },
        },
      ],
    };
  },
};
