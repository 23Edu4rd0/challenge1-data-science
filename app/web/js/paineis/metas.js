// Metas: cada meta é comparada com o valor atual do indicador, calculado a partir das outras abas.
import { rosca } from '../graficos.js';
import { fmt, esc } from '../util.js';
import { selo } from '../ui.js';
import { INDICADORES, MODULOS_INDICADORES, avaliar } from '../indicadores.js';
import { editarRegistro } from '../registro.js';
import { filtrarPara } from '../modulo.js';
import { porCategoria, col } from './comum.js';
import { icone } from '../icones.js';

const SITUACOES = ['Atingida', 'Em risco', 'Não atingida', 'Sem dados'];
const COR_SIT = { 'Atingida': 'verde', 'Em risco': 'amarelo', 'Não atingida': 'vermelho', 'Sem dados': '#8b93a3' };

export default {
  filtros: ['regional', 'indicador'],
  busca: ['indicador', 'responsavel', 'observacao'],
  dicaBusca: 'Indicador, responsável…',
  usa: MODULOS_INDICADORES,
  rotulos: { situacao: 'Situação' },

  painel(ctx) {
    // a situação depende das outras abas, então é calculada aqui (e não em derivar)
    for (const m of ctx.todos) Object.assign(m, (({ atual, situacao, progresso }) => ({ atual, situacao, progresso }))(avaliar(m, ctx.D)));
    const L = ctx.Lsem('situacao').filter(m => !ctx.sel('situacao') || m.situacao === ctx.sel('situacao'));
    const conta = s => L.filter(m => m.situacao === s);
    const lista = (t, ls) => () => ctx.abrirLista(t, ls, colunas);
    const sit = porCategoria(ctx.Lsem('situacao'), 'situacao', { ordem: SITUACOES });
    const semMeta = INDICADORES.filter(i => !ctx.todos.some(m => m.indicador === i.nome && !m.regional));
    const ordem = { 'Não atingida': 0, 'Em risco': 1, 'Atingida': 2, 'Sem dados': 3 };

    return {
      kpis: [
        { rotulo: 'Metas', valor: fmt.n(L.length), detalhe: ` ${fmt.n(new Set(L.map(m => m.indicador)).size)} indicadores`, aoClicar: lista('Metas', L) },
        { rotulo: 'Atingidas', valor: fmt.n(conta('Atingida').length), cor: 'verde', tom: 'bom', detalhe: ` ${fmt.pct(conta('Atingida').length / (L.length || 1))} das metas`, aoClicar: lista('Metas atingidas', conta('Atingida')) },
        { rotulo: 'Em risco', valor: fmt.n(conta('Em risco').length), cor: 'amarelo', tom: conta('Em risco').length ? 'atencao' : '', detalhe: ' a menos de 10% do alvo', aoClicar: lista('Metas em risco', conta('Em risco')) },
        { rotulo: 'Não atingidas', valor: fmt.n(conta('Não atingida').length), cor: 'vermelho', tom: conta('Não atingida').length ? 'critico' : 'bom', detalhe: ' precisam de plano de ação', aoClicar: lista('Metas não atingidas', conta('Não atingida')) },
        { rotulo: 'Sem meta definida', valor: fmt.n(semMeta.length), detalhe: ' indicadores do catálogo' },
      ],
      blocos: [
        {
          titulo: 'Placar de metas', sub: 'Valor atual calculado das outras abas · clique num cartão para editar a meta', larg: 12,
          render: el => {
            const ls = [...L].sort((a, b) => ordem[a.situacao] - ordem[b.situacao] || a.indicador.localeCompare(b.indicador) || String(a.regional || '').localeCompare(String(b.regional || '')));
            if (!ls.length) { el.innerHTML = '<div class="vazio">Nenhuma meta com estes filtros.</div>'; return; }
            el.innerHTML = `<div class="placar">${ls.map(m => {
              const a = avaliar(m, ctx.D), f = a.ind?.formato || fmt.n1;
              return `<button class="meta-cartao ${COR_SIT[m.situacao]?.startsWith('#') ? 'neutro' : COR_SIT[m.situacao]}" data-id="${m.id}">
                <div class="topo-m"><span class="nome">${esc(m.indicador)}</span>${selo(m.regional || 'Empresa', m.regional ? 'azul' : 'lilas')}</div>
                <div class="valores"><b class="num">${f(a.atual)}</b><span>meta ${a.ind?.bom === 'menor' ? '≤' : '≥'} ${f(m.valor)}</span></div>
                <div class="barra-meta"><i style="width:${(a.progresso * 100).toFixed(1)}%"></i></div>
                <div class="rodape-m">${selo(m.situacao)}<span class="sub">${esc(a.ind?.base || '')}${m.responsavel ? ' · ' + esc(m.responsavel) : ''}</span>
                ${a.ind ? `<span class="ir" data-ir="${a.ind.modulo}" data-reg="${esc(m.regional || '')}" title="Abrir a aba de origem">${icone('seta')}</span>` : ''}</div></button>`;
            }).join('')}</div>`;
            el.onclick = e => {
              const ir = e.target.closest('[data-ir]');
              if (ir) { if (ir.dataset.reg) filtrarPara(ir.dataset.ir, 'regional', ir.dataset.reg); location.hash = '#/' + ir.dataset.ir; return; }
              const b = e.target.closest('[data-id]'); if (b) ctx.editar(ctx.todos.find(m => String(m.id) === b.dataset.id));
            };
          },
        },
        { titulo: 'Situação', larg: 4, campo: 'situacao', grafico: rosca({ dados: sit.cats.map((k, i) => ({ nome: k, valor: sit.vals[i], cor: COR_SIT[k] })), selecionado: ctx.sel('situacao'), centro: { rotulo: 'metas' } }) },
        {
          titulo: 'Indicadores sem meta para a empresa', sub: 'Clique para definir uma meta', larg: 8,
          tabela: {
            linhas: semMeta.map(i => ({ id: i.nome, ...i, atual: i.calc(ctx.D, null) })), porPagina: 6, vazio: 'Todos os indicadores têm meta. 👏',
            aoClicar: r => editarRegistro('metas', { indicador: r.nome }),
            colunas: [col('nome', 'Indicador', r => `<b>${esc(r.nome)}</b>`), col('atual', 'Valor atual', r => r.formato(r.atual), { dir: true }), col('base', 'Medido em'), col('bom', 'Melhor quando', r => r.bom === 'maior' ? 'maior' : 'menor')],
          },
        },
      ],
    };
  },
};

const colunas = [
  col('indicador', 'Indicador', r => `<b>${esc(r.indicador)}</b>`), col('regional', 'Regional', r => esc(r.regional || 'Empresa')),
  col('atual', 'Atual', r => { const a = INDICADORES.find(i => i.nome === r.indicador); return a ? a.formato(r.atual) : '—'; }, { dir: true }),
  col('valor', 'Meta', r => { const a = INDICADORES.find(i => i.nome === r.indicador); return a ? a.formato(r.valor) : fmt.n1(r.valor); }, { dir: true }),
  col('situacao', 'Situação', r => selo(r.situacao)), col('responsavel', 'Responsável'),
];
