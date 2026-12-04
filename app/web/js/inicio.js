// Início: o que precisa de atenção em todas as áreas, e um resumo de cada uma.
import * as dados from './dados.js';
import { filtrarPara } from './modulo.js';
import { montar, descartar, barras } from './graficos.js';
import { fmt, esc, soma, hojeISO, somaMeses, meses as listaMeses, $, html } from './util.js';
import { icone } from './icones.js';
import { vazio } from './ui.js';
import { porMes } from './paineis/comum.js';

const IDS = ['b2b', 'b2c', 'estoque', 'financeiro', 'postes', 'swap'];
export const CORES_MOD = { b2b: 'azul', b2c: 'verde', estoque: 'amarelo', financeiro: 'lilas', postes: 'laranja', swap: 'ciano' };

/** Contadores de alerta por módulo (também usados nos selos do menu). */
export function alertas(D) {
  const h = hojeISO();
  return [
    { mod: 'b2b', n: D.b2b.filter(r => r.atrasado).length, tom: 'critico', ic: 'relogio', texto: 'projetos B2B atrasados', filtro: ['situacao_prazo', 'Atrasado'] },
    { mod: 'b2b', n: D.b2b.filter(r => r.situacao_prazo === 'Vence em 7 dias').length, tom: 'atencao', ic: 'relogio', texto: 'projetos vencem nos próximos 7 dias', filtro: ['situacao_prazo', 'Vence em 7 dias'] },
    { mod: 'b2c', n: D.b2c.filter(r => r.nivel === 'Crítica').length, tom: 'critico', ic: 'b2c', texto: 'CTOs com ocupação ≥ 90%', filtro: ['nivel', 'Crítica'] },
    { mod: 'estoque', n: D.estoque.filter(r => r.nivel === 'Crítico').length, tom: 'critico', ic: 'estoque', texto: 'saldos de estoque críticos', filtro: ['nivel', 'Crítico'] },
    { mod: 'financeiro', n: D.financeiro.filter(r => r.vencido).length, tom: 'critico', ic: 'financeiro', texto: 'contas vencidas sem baixa', valor: fmt.brlc(soma(D.financeiro.filter(r => r.vencido), 'valor')), filtro: ['pagamento', 'Vencido'] },
    { mod: 'postes', n: soma(D.postes, 'irregulares'), tom: 'atencao', ic: 'postes', texto: 'postes ocupados sem licença', filtro: null },
    { mod: 'swap', n: D.swap.filter(r => r.vence90 || r.expirado).length, tom: 'atencao', ic: 'swap', texto: 'SWAPs vencendo em 90 dias ou vencidos', filtro: null, filtros: { vencimento: 'Vence em 90 dias' } },
    { mod: 'swap', n: D.swap.filter(r => r.vigente && r.conferencia === 'Divergente').length, tom: 'critico', ic: 'swap', texto: 'SWAPs com documentação divergente', filtro: ['conferencia', 'Divergente'] },
  ];
}

export async function paginaInicio(raiz, definirTitulo, navegar) {
  definirTitulo('Início', 'Visão geral de todas as áreas');
  raiz.innerHTML = `<div class="alertas">${'<div class="esqueleto" style="height:78px"></div>'.repeat(4)}</div>`;
  let D;
  try { D = Object.fromEntries(await Promise.all(IDS.map(async id => [id, await dados.linhas(id)]))); }
  catch (e) { raiz.innerHTML = `<div class="cartao">${vazio('Não foi possível carregar: ' + e.message, 'alerta')}</div>`; return; }
  const hora = new Date().getHours();
  const hoje = new Date().toLocaleDateString('pt-BR', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
  const al = alertas(D);
  const pendentes = al.filter(a => a.n > 0);

  raiz.innerHTML = `
    <div class="boas-vindas"><div><h2>${hora < 12 ? 'Bom dia' : hora < 18 ? 'Boa tarde' : 'Boa noite'} 👋</h2><p>${hoje.charAt(0).toUpperCase() + hoje.slice(1)} · ${pendentes.length ? `${pendentes.length} pontos pedem atenção` : 'tudo em dia'}</p></div></div>
    <h3 style="margin:0 0 10px;font-size:14px;color:var(--t2)">O que precisa de atenção</h3>
    <div class="alertas">${(pendentes.length ? pendentes : al.slice(0, 1)).map((a, i) => `<button class="alerta ${a.n ? a.tom : 'bom'}" data-i="${al.indexOf(a)}">
      <span class="ic">${icone(a.n ? a.ic : 'ok')}</span><span><b>${fmt.n(a.n)}${a.valor ? ` <small style="font-size:13px;font-weight:600">· ${a.valor}</small>` : ''}</b><span>${esc(a.texto)}</span></span></button>`).join('')}</div>
    <div class="grade" data-resumos></div>
    <div class="grade" style="margin-top:14px">
      <section class="cartao l8"><header><div><h3>Financeiro · últimos 12 meses</h3><span class="sub">Receita, despesa e resultado</span></div></header><div class="grafico" data-g1></div></section>
      <section class="cartao l4"><header><div><h3>B2B · projetos abertos por mês</h3><span class="sub">Últimos 12 meses</span></div></header><div class="grafico" data-g2></div></section>
    </div>`;
  raiz.querySelectorAll('[data-i]').forEach(b => b.onclick = () => {
    const a = al[+b.dataset.i];
    if (a.filtro) filtrarPara(a.mod, ...a.filtro);
    if (a.filtros) Object.entries(a.filtros).forEach(([k, v]) => filtrarPara(a.mod, k, v));
    navegar(a.mod, 'tudo'); // o alerta conta tudo, então a tela abre sem recorte de período
  });

  // resumo por módulo
  const R = resumos(D);
  const grade = $('[data-resumos]', raiz);
  for (const id of IDS) {
    const m = dados.esquemaDe(id), r = R[id];
    const c = html(`<section class="cartao l4 resumo-mod" tabindex="0" role="link">
      <div class="topo-r"><span class="ic" style="background:var(--${CORES_MOD[id]})">${icone(id)}</span><div><b>${esc(m.nome)}</b><br><span class="sub">${esc(r.legenda)}</span></div>${icone('seta', 'sub')}</div>
      <div class="grande num">${r.grande}</div>
      <div class="mini">${r.mini.map(([k, v]) => `<span>${esc(k)}</span><b>${v}</b>`).join('')}</div></section>`);
    c.onclick = () => navegar(id);
    c.onkeydown = e => { if (e.key === 'Enter') navegar(id); };
    grade.append(c);
  }

  const h = hojeISO(), ms = listaMeses(somaMeses(h, -11), h);
  montar($('[data-g1]', raiz), barras({
    cats: ms.map(fmt.mes), formato: fmt.brlc,
    series: [{ nome: 'Receita', cor: 'verde', dados: porMes(D.financeiro, 'data', ms, 'receita') }, { nome: 'Despesa', cor: 'vermelho', dados: porMes(D.financeiro, 'data', ms, 'despesa') },
      { nome: 'Resultado', cor: 'azul', tipo: 'line', dados: ms.map(m => soma(D.financeiro.filter(r => r.mes === m), r => r.receita - r.despesa)) }],
  }));
  montar($('[data-g2]', raiz), barras({ cats: ms.map(fmt.mes), legenda: false, series: [{ nome: 'Projetos', dados: porMes(D.b2b, 'abertura', ms), cor: 'azul', tipo: 'line', area: true }] }));
  return () => descartar(raiz);
}

function resumos(D) {
  const h = hojeISO(), ini12 = somaMeses(h, -11).slice(0, 7);
  const ab = D.b2b.filter(r => r.aberto), p = soma(D.b2c, 'portas'), o = soma(D.b2c, 'ocupadas');
  const f12 = D.financeiro.filter(r => r.mes >= ini12), rec = soma(f12, 'receita'), desp = soma(f12, 'despesa');
  const oc = soma(D.postes, 'ocupados'), lic = soma(D.postes, 'licenciados');
  const sw = D.swap.filter(r => r.status === 'Ativo');
  return {
    b2b: { legenda: 'Projetos em aberto', grande: fmt.n(ab.length), mini: [['Atrasados', fmt.n(ab.filter(r => r.atrasado).length)], ['Urgentes', fmt.n(ab.filter(r => r.urgente).length)], ['Concluídos', fmt.n(D.b2b.filter(r => r.status === 'Concluída').length)], ['Aprovado/mês', fmt.brlc(soma(D.b2b.filter(r => r.aprovado === 'Sim' && r.status !== 'Cancelada'), 'mensalidade'))]] },
    b2c: { legenda: 'Ocupação da rede', grande: fmt.pct(o / (p || 1), 1), mini: [['CTOs', fmt.n(D.b2c.length)], ['Portas livres', fmt.n(p - o)], ['Críticas', fmt.n(D.b2c.filter(r => r.nivel === 'Crítica').length)], ['Cidades', fmt.n(new Set(D.b2c.map(r => r.cidade)).size)]] },
    estoque: { legenda: 'Valor em estoque', grande: fmt.brlc(soma(D.estoque, 'valor')), mini: [['Críticos', fmt.n(D.estoque.filter(r => r.nivel === 'Crítico').length)], ['Em alerta', fmt.n(D.estoque.filter(r => r.nivel === 'Alerta').length)], ['Itens', fmt.n(new Set(D.estoque.map(r => r.item)).size)], ['Para repor', fmt.brlc(soma(D.estoque, 'custo_repor'))]] },
    financeiro: { legenda: 'Resultado em 12 meses', grande: fmt.brlc(rec - desp), mini: [['Receita', fmt.brlc(rec)], ['Despesa', fmt.brlc(desp)], ['Margem', fmt.pct(rec ? (rec - desp) / rec : null, 1)], ['Vencidos', fmt.n(D.financeiro.filter(r => r.vencido).length)]] },
    postes: { legenda: 'Postes regularizados', grande: fmt.pct(lic / (oc || 1)), mini: [['Ocupados', fmt.n(oc)], ['Sem licença', fmt.n(oc - lic)], ['Pago/mês', fmt.brlc(soma(D.postes, 'pago'))], ['Se tudo/mês', fmt.brlc(soma(D.postes, 'se_tudo'))]] },
    swap: { legenda: 'SWAPs ativos', grande: fmt.n(sw.length), mini: [['Km de fibra', fmt.n(soma(sw, 'km'))], ['Gbps', fmt.n(soma(sw, 'capacidade'))], ['Vencem 90d', fmt.n(D.swap.filter(r => r.vence90).length)], ['A conferir', fmt.n(D.swap.filter(r => r.vigente && r.conferencia !== 'Conferido').length)]] },
  };
}
