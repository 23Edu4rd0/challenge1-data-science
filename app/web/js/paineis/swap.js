import { barras, rosca } from '../graficos.js';
import { fmt, esc, soma, difDias, meses as listaMeses, somaMeses } from '../util.js';
import { selo } from '../ui.js';
import { porCategoria, col, colN, colSelo, colData, diasTexto } from './comum.js';

const COR_CONF = { 'Conferido': 'verde', 'Pendente': 'amarelo', 'Divergente': 'vermelho' };
const COR_STATUS = { 'Ativo': 'verde', 'Em implantação': 'azul', 'Encerrado': '#8b93a3' };
const COR_SENTIDO = { 'Cedemos': 'lilas', 'Recebemos': 'azul', 'Ambas as partes': 'ciano' };

export default {
  filtros: ['parceiro', 'tipo', 'status', 'sentido', 'conferencia'],
  busca: ['codigo', 'parceiro', 'origem', 'destino', 'tipo'],
  dicaBusca: 'Parceiro, código, rota…',
  rotulos: { mes_termino: 'Mês de término', vencimento: 'Vencimento' },
  formatarFiltro: (k, v) => k === 'mes_termino' ? fmt.mesLongo(v) : v,

  derivar(r, hoje) {
    r.dias_termino = r.termino ? difDias(r.termino, hoje) : null;
    r.vigente = r.status !== 'Encerrado';
    r.vence90 = r.vigente && r.dias_termino != null && r.dias_termino >= 0 && r.dias_termino <= 90;
    r.expirado = r.vigente && r.dias_termino != null && r.dias_termino < 0;
    r.mes_termino = r.termino?.slice(0, 7);
    r.vencimento = !r.vigente ? 'Encerrado' : r.expirado ? 'Vencido' : r.vence90 ? 'Vence em 90 dias' : 'Em dia';
    r.rota = [r.origem, r.destino].filter(Boolean).join(' → ');
  },

  painel(ctx) {
    const { L } = ctx;
    const ativos = L.filter(r => r.status === 'Ativo'), impl = L.filter(r => r.status === 'Em implantação');
    const vence = L.filter(r => r.vence90), expirados = L.filter(r => r.expirado);
    const conf = L.filter(r => r.vigente && r.conferencia && r.conferencia !== 'Conferido');
    const cedemos = soma(ativos.filter(r => r.sentido === 'Cedemos'), 'valor'), recebemos = soma(ativos.filter(r => r.sentido === 'Recebemos'), 'valor');
    const lista = (t, ls) => () => ctx.abrirLista(t, ls, colunas);

    const prox = listaMeses(ctx.hoje, somaMeses(ctx.hoje, 23));
    const Lm = ctx.Lsem('mes_termino').filter(r => r.vigente);
    const tp = porCategoria(ctx.Lsem('tipo'), 'tipo');
    const Lp = ctx.Lsem('parceiro'), parc = porCategoria(Lp, 'parceiro').cats;
    const cf = porCategoria(ctx.Lsem('conferencia').filter(r => r.vigente), 'conferencia', { ordem: Object.keys(COR_CONF) });
    const stt = porCategoria(ctx.Lsem('status'), 'status', { ordem: Object.keys(COR_STATUS) });
    const LpA = Lp.filter(r => r.status === 'Ativo');

    return {
      kpis: [
        { rotulo: 'SWAPs', valor: fmt.n(L.length), detalhe: `${fmt.n(new Set(L.map(r => r.parceiro)).size)} parceiros`, aoClicar: lista('SWAPs', L) },
        { rotulo: 'Ativos', valor: fmt.n(ativos.length), cor: 'verde', detalhe: `${fmt.n(impl.length)} em implantação`, aoClicar: lista('SWAPs ativos', ativos) },
        { rotulo: 'Fibra trocada', valor: fmt.n(soma(ativos, 'km')) + ' km', cor: 'azul', detalhe: `${fmt.n(soma(ativos, 'capacidade'))} Gbps de capacidade` },
        { rotulo: 'Vencem em 90 dias', valor: fmt.n(vence.length), tom: vence.length ? 'atencao' : 'bom', cor: 'amarelo', detalhe: expirados.length ? selo(`${expirados.length} já venceram e seguem ativos`, 'critico') : 'renovar ou encerrar', aoClicar: lista('Vencendo em até 90 dias', [...expirados, ...vence]) },
        { rotulo: 'Conferência pendente', valor: fmt.n(conf.length), tom: conf.length ? 'atencao' : 'bom', cor: 'laranja', detalhe: `${fmt.n(conf.filter(r => r.conferencia === 'Divergente').length)} com divergência`, aoClicar: lista('Documentação a conferir', conf) },
        { rotulo: 'Balanço mensal', valor: fmt.brlc(cedemos - recebemos), tom: cedemos >= recebemos ? 'bom' : 'atencao', detalhe: `cedemos ${fmt.brlc(cedemos)} · recebemos ${fmt.brlc(recebemos)}`, dica: 'Valor equivalente do que cedemos menos o que recebemos (SWAPs ativos)' },
      ],
      blocos: [
        {
          titulo: 'Vencimentos nos próximos 24 meses', sub: 'Contratos vigentes por mês de término · clique para filtrar', larg: 8, campo: 'mes_termino', valorClique: p => prox[p.indice],
          grafico: barras({
            cats: prox.map(fmt.mes), selecionado: ctx.sel('mes_termino') ? fmt.mes(ctx.sel('mes_termino')) : null,
            series: [{ nome: 'Contratos', dados: prox.map(m => Lm.filter(r => r.mes_termino === m).length), cores: prox.map((m, i) => i < 3 ? 'vermelho' : i < 6 ? 'amarelo' : 'azul') }],
          }),
        },
        { titulo: 'Conferência da documentação', sub: 'Contratos vigentes', larg: 4, campo: 'conferencia', grafico: rosca({ dados: cf.cats.map((k, i) => ({ nome: k, valor: cf.vals[i], cor: COR_CONF[k] })), selecionado: ctx.sel('conferencia'), centro: { rotulo: 'vigentes' } }) },
        { titulo: 'Por tipo', larg: 6, campo: 'tipo', grafico: barras({ cats: tp.cats, horizontal: true, selecionado: ctx.sel('tipo'), series: [{ nome: 'SWAPs', dados: tp.vals, cor: 'lilas' }] }) },
        {
          titulo: 'Por parceiro', sub: 'Quem cede para quem', larg: 6, campo: 'parceiro',
          grafico: barras({ cats: parc, horizontal: true, selecionado: ctx.sel('parceiro'), series: Object.keys(COR_SENTIDO).map(s => ({ nome: s, pilha: 'p', cor: COR_SENTIDO[s], dados: parc.map(p => Lp.filter(r => r.parceiro === p && r.sentido === s).length) })) }),
        },
        {
          titulo: 'Balanço por parceiro', sub: 'Valor equivalente mensal dos SWAPs ativos', larg: 8, campo: 'parceiro',
          grafico: barras({ cats: parc, formato: fmt.brlc, selecionado: ctx.sel('parceiro'), series: [{ nome: 'Cedemos', cor: 'lilas', dados: parc.map(p => soma(LpA.filter(r => r.parceiro === p && r.sentido === 'Cedemos'), 'valor')) }, { nome: 'Recebemos', cor: 'azul', dados: parc.map(p => soma(LpA.filter(r => r.parceiro === p && r.sentido === 'Recebemos'), 'valor')) }] }),
        },
        { titulo: 'Status', larg: 4, campo: 'status', grafico: rosca({ dados: stt.cats.map((k, i) => ({ nome: k, valor: stt.vals[i], cor: COR_STATUS[k] })), selecionado: ctx.sel('status'), centro: { rotulo: 'SWAPs' } }) },
        {
          titulo: 'Precisam de atenção', sub: 'Vencendo, vencidos ou com documentação a conferir', larg: 12,
          tabela: { linhas: [...new Set([...expirados, ...vence, ...conf])], ordem: { chave: 'dias_termino', desc: false }, colunas, vazio: 'Tudo em dia. 🎉' },
        },
      ],
    };
  },
};

const colunas = [
  col('codigo', 'Código', r => `<b>${esc(r.codigo)}</b>`), col('parceiro', 'Parceiro'), colSelo('tipo', 'Tipo'), colSelo('sentido', 'Cessão'), col('rota', 'Rota'),
  colN('km', 'Km'), colN('capacidade', 'Gbps'), colSelo('status', 'Status'), colSelo('conferencia', 'Conferência'), colData('termino', 'Término'),
  col('dias_termino', 'Vence', r => r.dias_termino == null ? '—' : selo(diasTexto(r.dias_termino), r.dias_termino < 0 ? 'critico' : r.dias_termino <= 90 ? 'atencao' : 'neutro'), { valor: r => r.dias_termino }),
  colN('valor', 'Valor/mês', fmt.brl),
];
