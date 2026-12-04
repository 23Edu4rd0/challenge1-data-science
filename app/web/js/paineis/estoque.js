import { barras, rosca } from '../graficos.js';
import { fmt, esc, soma, difDias } from '../util.js';
import { selo } from '../ui.js';
import { porCategoria, col, colN, colSelo, colData, diasTexto } from './comum.js';

const NIVEIS = ['Crítico', 'Alerta', 'Normal'];
const GRAVIDADE = { 'Crítico': 0, 'Alerta': 1, 'Normal': 2 };
const tomNivel = n => n === 'Crítico' ? 'critico' : n === 'Alerta' ? 'atencao' : 'bom';

export default {
  filtros: ['regional', 'item', 'nivel'],
  busca: ['item', 'codigo'],
  dicaBusca: 'Item ou código…',
  rotulos: { nivel: 'Nível' },

  derivar(r) {
    r.saldo ??= 0; r.minimo ??= 0;
    r.nivel = r.saldo < r.minimo * .5 ? 'Crítico' : r.saldo < r.minimo ? 'Alerta' : 'Normal';
    r.valor = r.saldo * (r.custo || 0);
    r.falta = Math.max(r.minimo - r.saldo, 0);
    r.custo_repor = r.falta * (r.custo || 0);
    r.cobertura = r.minimo ? r.saldo / r.minimo : null;
  },

  painel(ctx) {
    const { L } = ctx;
    const n = k => L.filter(r => r.nivel === k);
    const crit = n('Crítico'), alerta = n('Alerta'), normal = n('Normal');
    const itens = new Set(L.map(r => r.item));
    const lista = (t, ls) => () => ctx.abrirLista(t, ls, colunas);

    const Lr = ctx.Lsem('regional'), regs = porCategoria(Lr, 'regional').cats.sort();
    const valReg = porCategoria(Lr, 'regional', { valor: 'valor' });

    return {
      kpis: [
        { rotulo: 'Itens', valor: fmt.n(itens.size), detalhe: `${fmt.n(L.length)} saldos por regional`, aoClicar: lista('Todos os saldos', L) },
        { rotulo: 'Críticos', valor: fmt.n(crit.length), tom: crit.length ? 'critico' : 'bom', cor: 'vermelho', detalhe: 'abaixo de 50% do mínimo', aoClicar: lista('Saldos críticos', crit) },
        { rotulo: 'Em alerta', valor: fmt.n(alerta.length), tom: alerta.length ? 'atencao' : '', cor: 'amarelo', detalhe: 'abaixo do mínimo', aoClicar: lista('Saldos em alerta', alerta) },
        { rotulo: 'Normais', valor: fmt.n(normal.length), cor: 'verde', detalhe: fmt.pct(normal.length / (L.length || 1)) + ' do total', aoClicar: lista('Saldos normais', normal) },
        { rotulo: 'Valor em estoque', valor: fmt.brlc(soma(L, 'valor')), cor: 'azul', detalhe: 'saldo × custo unitário' },
        { rotulo: 'Para repor ao mínimo', valor: fmt.brlc(soma(L, 'custo_repor')), cor: 'laranja', detalhe: `${fmt.n(crit.length + alerta.length)} saldos abaixo do mínimo`, aoClicar: lista('Abaixo do mínimo', [...crit, ...alerta]) },
      ],
      blocos: [
        { titulo: 'Saldo por item e regional', sub: 'Mais graves primeiro · número de cima = saldo, de baixo = mínimo · clique numa célula para editar', larg: 8, render: el => matriz(el, L, ctx) },
        {
          titulo: 'Situação por regional', larg: 4, campo: 'regional',
          grafico: barras({
            cats: regs, horizontal: true, selecionado: ctx.sel('regional'), rotulos: true,
            series: NIVEIS.map((k, i) => ({ nome: k === 'Crítico' ? 'Críticos' : k === 'Alerta' ? 'Em alerta' : 'Normais', pilha: 'n', cor: ['vermelho', 'amarelo', 'verde'][i], dados: regs.map(rg => Lr.filter(r => r.regional === rg && r.nivel === k).length) })),
          }),
        },
        { titulo: 'Próximas reposições', sub: 'Calendário por regional', larg: 4, render: el => reposicoes(el, L, ctx) },
        {
          titulo: 'Valor em estoque por regional', larg: 4, campo: 'regional',
          grafico: rosca({ dados: valReg.cats.map((k, i) => ({ nome: k, valor: valReg.vals[i] })), formato: fmt.brlc, selecionado: ctx.sel('regional'), centro: { valor: fmt.brlc(soma(Lr, 'valor')), rotulo: 'em estoque' } }),
        },
        {
          titulo: 'Menor cobertura', sub: 'Saldo total ÷ mínimo total, por item', larg: 4, campo: 'item',
          grafico: (() => {
            const Li = ctx.Lsem('item');
            const cob = [...new Set(Li.map(r => r.item))].map(it => { const ls = Li.filter(r => r.item === it); return [it, soma(ls, 'saldo') / (soma(ls, 'minimo') || 1)]; }).sort((a, b) => a[1] - b[1]).slice(0, 8);
            return barras({ cats: cob.map(e => e[0]), horizontal: true, formato: v => fmt.pct(v), selecionado: ctx.sel('item'), series: [{ nome: 'Cobertura', dados: cob.map(e => e[1]), cores: cob.map(e => e[1] < .5 ? 'vermelho' : e[1] < 1 ? 'amarelo' : 'verde') }] });
          })(),
        },
        {
          titulo: 'Lista de compras', sub: 'O que está abaixo do mínimo e quanto custa repor', larg: 12,
          tabela: { linhas: [...crit, ...alerta], ordem: { chave: 'cobertura', desc: false }, colunas, vazio: 'Nada abaixo do mínimo. 🎉' },
        },
      ],
    };
  },
};

const colunas = [
  col('item', 'Item', r => `<b>${esc(r.item)}</b> <span class="sub">${esc(r.codigo || '')}</span>`), col('regional', 'Regional'),
  col('saldo', 'Saldo', r => `${fmt.n(r.saldo)} <span class="sub">${esc(r.unidade || '')}</span>`, { dir: true }), colN('minimo', 'Mínimo'),
  col('cobertura', 'Cobertura', r => r.cobertura == null ? '—' : selo(fmt.pct(r.cobertura), tomNivel(r.nivel)), { dir: true, valor: r => r.cobertura }),
  colN('falta', 'Falta'), colN('custo_repor', 'Custo p/ repor', fmt.brl), colData('reposicao', 'Próx. reposição'), colSelo('nivel', 'Nível'),
];

function matriz(el, L, ctx) {
  const regs = [...new Set(L.map(r => r.regional))].sort();
  const itens = [...new Set(L.map(r => r.item))].map(it => {
    const ls = L.filter(r => r.item === it);
    return { it, ls, pior: Math.min(...ls.map(r => GRAVIDADE[r.nivel])), n: ls.filter(r => r.nivel !== 'Normal').length, un: ls[0].unidade };
  }).sort((a, b) => a.pior - b.pior || b.n - a.n || a.it.localeCompare(b.it));
  el.innerHTML = `<div class="tabela-envolta" style="--altura-max:430px"><table class="tabela matriz"><thead><tr><th>Item</th>${regs.map(r => `<th style="text-align:center">${r}</th>`).join('')}</tr></thead><tbody>
    ${itens.map(({ it, ls, un }) => `<tr><td><a href="#" data-item="${esc(it)}" style="color:inherit;text-decoration:none"><b>${esc(it)}</b></a> <span class="sub">${esc(un || '')}</span></td>${regs.map(rg => {
      const r = ls.find(x => x.regional === rg);
      return r ? `<td class="celula ${tomNivel(r.nivel)}" data-id="${r.id}" title="${esc(r.nivel)} · cobertura ${fmt.pct(r.cobertura)}">${fmt.nc(r.saldo)}<small>mín. ${fmt.nc(r.minimo)}</small></td>` : '<td class="celula" style="color:var(--t3)">—</td>';
    }).join('')}</tr>`).join('')}</tbody></table></div>`;
  el.onclick = e => {
    const a = e.target.closest('[data-item]'); if (a) { e.preventDefault(); ctx.filtrar('item', a.dataset.item); return; }
    const td = e.target.closest('[data-id]'); if (td) ctx.editar(L.find(r => r.id === +td.dataset.id));
  };
}

function reposicoes(el, L, ctx) {
  const regs = [...new Set(L.map(r => r.regional))].map(rg => {
    const ls = L.filter(r => r.regional === rg && r.reposicao && r.reposicao >= ctx.hoje).sort((a, b) => a.reposicao.localeCompare(b.reposicao));
    const prox = ls[0]?.reposicao;
    return { rg, prox, itens: ls.filter(r => r.reposicao === prox), abaixo: L.filter(r => r.regional === rg && r.nivel !== 'Normal').length };
  }).sort((a, b) => (a.prox || '9999').localeCompare(b.prox || '9999'));
  const MES = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];
  el.innerHTML = `<div class="lista">${regs.map(x => `<div class="item" data-reg="${x.rg}">
    ${x.prox ? `<div class="data-cal"><b>${x.prox.slice(8)}</b><small>${MES[+x.prox.slice(5, 7) - 1]}</small></div>` : '<div class="data-cal"><b>?</b><small>a definir</small></div>'}
    <div class="meio"><b>${x.rg}</b><small>${x.prox ? diasTexto(difDias(x.prox, ctx.hoje)) + ' · ' + x.itens.length + ' item(ns)' : 'sem data cadastrada'}</small></div>
    ${x.abaixo ? selo(x.abaixo + ' abaixo do mín.', 'atencao') : selo('ok', 'bom')}</div>`).join('')}</div>`;
  el.onclick = e => { const i = e.target.closest('[data-reg]'); if (i) ctx.filtrar('regional', i.dataset.reg); };
}
