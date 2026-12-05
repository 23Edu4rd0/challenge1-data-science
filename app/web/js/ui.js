// Componentes de interface: modal, aviso (toast), confirmação, cartões de KPI, tabela e formulário.
import { esc, fmt, html, normalizar, $, $$ } from './util.js';
import { icone } from './icones.js';

// ---------- tons por valor (selos coloridos) ----------
const TONS = {
  'Concluída': 'bom', 'Atrasada': 'critico', 'Em andamento': 'azul', 'Aguardando BP': 'lilas', 'Não iniciada': 'neutro', 'Cancelada': 'neutro',
  'Atividade Crítica': 'critico', 'Alta': 'atencao', 'Média': 'azul', 'Baixa': 'neutro',
  'Pago': 'bom', 'Pendente': 'atencao', 'Conferido': 'bom', 'Divergente': 'critico',
  'Ativo': 'bom', 'Em implantação': 'azul', 'Encerrado': 'neutro', 'Aprovado': 'bom', 'Em análise': 'azul', 'Reprovado': 'critico',
  'Receita': 'bom', 'Despesa': 'critico', 'Crítico': 'critico', 'Alerta': 'atencao', 'Normal': 'bom', 'Crítica': 'critico', 'Atenção': 'atencao',
  'Vencido': 'critico', 'A vencer': 'atencao', 'Vence em 90 dias': 'atencao', 'Em dia': 'bom',
  'Sim': 'bom', 'Não': 'neutro', 'Cedemos': 'lilas', 'Recebemos': 'azul', 'Ambas as partes': 'neutro',
  'Aberto': 'atencao', 'Em atendimento': 'azul', 'Aguardando cliente': 'lilas', 'Resolvido': 'bom', 'Cancelado': 'neutro',
  'Agendada': 'azul', 'Em execução': 'atencao', 'Improdutiva': 'critico', 'Reagendada': 'lilas',
  'No prazo': 'bom', 'Fora do prazo': 'critico', 'SLA estourado': 'critico', 'Dentro do SLA': 'bom',
  'Atingida': 'bom', 'Em risco': 'atencao', 'Não atingida': 'critico', 'Sem dados': 'neutro',
  'criou': 'bom', 'editou': 'azul', 'editou em massa': 'lilas', 'excluiu': 'critico', 'importou': 'bom', 'substituiu tudo': 'atencao', 'desfez importação': 'atencao',
};
export const selo = (v, tom) => v == null || v === '' ? '<span class="sub">—</span>' : `<span class="selo ${tom || TONS[v] || 'neutro'}">${esc(v)}</span>`;

/** Formata o valor de um campo do esquema para exibição em tabela. */
export function formatarCampo(campo, v) {
  if (v == null || v === '') return '<span class="sub">—</span>';
  switch (campo.tipo) {
    case 'moeda': return fmt.brl2(v);
    case 'data': return fmt.data(v);
    case 'datahora': return fmt.dataHora(v);
    case 'numero': return fmt.n1(v);
    case 'inteiro': return fmt.n(v);
    case 'opcao': return selo(v);
  }
  return esc(v);
}

// ---------- toast ----------
export function avisar(msg, { erro = false, acao, rotuloAcao = 'Desfazer', ms = 4500 } = {}) {
  let raiz = $('.toasts') || document.body.appendChild(html('<div class="toasts" role="status" aria-live="polite"></div>'));
  const t = html(`<div class="toast ${erro ? 'erro' : ''}">${icone(erro ? 'alerta' : 'ok')}<span>${esc(msg)}</span></div>`);
  if (acao) { const b = html(`<button>${esc(rotuloAcao)}</button>`); b.onclick = () => { acao(); t.remove(); }; t.append(b); }
  raiz.append(t);
  setTimeout(() => t.remove(), ms);
}

// ---------- modal ----------
export function modal({ titulo, corpo = '', rodape = '', classe = '', aoFechar }) {
  const anterior = document.activeElement;
  const f = html(`<div class="fundo-modal"><div class="modal ${classe}" role="dialog" aria-modal="true" aria-label="${esc(titulo)}">
    <header><h2>${esc(titulo)}</h2><button class="btn fantasma icone fechar" title="Fechar (Esc)">${icone('x')}</button></header>
    <div class="corpo"></div>${rodape !== null ? '<footer></footer>' : ''}</div></div>`);
  const m = $('.modal', f), c = $('.corpo', m);
  typeof corpo === 'string' ? c.innerHTML = corpo : c.append(corpo);
  if (rodape) typeof rodape === 'string' ? $('footer', m).innerHTML = rodape : $('footer', m).append(rodape);
  else $('footer', m)?.remove();
  const fechar = () => { f.remove(); document.removeEventListener('keydown', tecla); anterior?.focus?.(); aoFechar?.(); };
  const tecla = e => { if (e.key === 'Escape' && f === $$('.fundo-modal').at(-1)) fechar(); };
  document.addEventListener('keydown', tecla);
  f.addEventListener('mousedown', e => { if (e.target === f) fechar(); });
  $('.fechar', m).onclick = fechar;
  document.body.append(f);
  setTimeout(() => ($('[autofocus]', m) || $('input,select,textarea,button:not(.fechar)', c))?.focus(), 30);
  return { el: m, corpo: c, fechar };
}

export function confirmar(titulo, texto, { rotulo = 'Excluir', perigo = true } = {}) {
  return new Promise(res => {
    const rod = html(`<div style="display:contents"><button class="btn" data-n>Cancelar</button><button class="btn ${perigo ? 'perigo cheio' : 'primario'}" data-s>${esc(rotulo)}</button></div>`);
    const m = modal({ titulo, corpo: `<p style="margin:0;color:var(--t2)">${texto}</p>`, rodape: rod, classe: 'estreito', aoFechar: () => res(false) });
    $('[data-n]', rod).onclick = () => m.fechar();
    $('[data-s]', rod).onclick = () => { res(true); m.fechar(); };
    setTimeout(() => $('[data-s]', rod).focus(), 40);
  });
}

// ---------- KPIs ----------
/**
 * kpis: [{rotulo, valor, detalhe, tom, cor, aoClicar, dica, comparar}]
 * comparar: {atual, anterior, bom: 'maior'|'menor', rotulo, pontos} → selo "▲ 12%" contra o período anterior
 */
export function variacao({ atual, anterior, bom = 'maior', rotulo = 'vs período anterior', pontos = false }) {
  if (atual == null || anterior == null || !Number.isFinite(atual) || !Number.isFinite(anterior) || (!pontos && anterior === 0)) return '';
  const d = pontos ? (atual - anterior) * 100 : (atual - anterior) / Math.abs(anterior);
  if (Math.abs(d) < (pontos ? 0.05 : 0.0005)) return `<span class="var neutra" title="${esc(rotulo)}">= estável</span>`;
  const sobe = d > 0, positivo = sobe === (bom === 'maior');
  const txt = pontos ? `${Math.abs(d).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} p.p.` : fmt.pct(Math.abs(d), Math.abs(d) < 0.1 ? 1 : 0);
  return `<span class="var ${bom === 'neutro' ? 'neutra' : positivo ? 'boa' : 'ruim'}" title="${esc(rotulo)}">${sobe ? '▲' : '▼'} ${txt}</span>`;
}
export function renderKpis(el, kpis) {
  el.innerHTML = '';
  for (const k of kpis) {
    const v = k.comparar ? variacao(k.comparar) : '';
    const b = html(`<button class="kpi ${k.tom || ''}" style="--cor:${k.cor ? `var(--${k.cor})` : 'transparent'}" ${k.aoClicar ? 'data-clicavel' : 'tabindex="-1"'} title="${esc(k.dica || (k.aoClicar ? 'Clique para ver a lista' : ''))}">
      <span class="rot">${esc(k.rotulo)}</span><span class="val">${k.valor}</span><span class="det">${v}${k.detalhe || (v ? '' : '&nbsp;')}</span></button>`);
    if (k.aoClicar) b.onclick = k.aoClicar;
    el.append(b);
  }
}

// ---------- Tabela ----------
/**
 * Tabela ordenável e paginada.
 * colunas: [{chave, rotulo, html:(r)=>string, valor:(r)=>any (para ordenar), dir:boolean}]
 */
export function criarTabela(el, { colunas, linhas = [], porPagina = 50, selecionavel = false, aoClicar, aoSelecionar, ordem, vazio = 'Nenhum registro encontrado.', alturaMax }) {
  let dados = linhas, pagina = 1, ord = ordem || null;
  const sel = new Set();
  el.innerHTML = `<div class="tabela-envolta" ${alturaMax ? `style="--altura-max:${alturaMax}"` : ''}><table class="tabela"><thead></thead><tbody></tbody></table></div><div class="rodape-tabela"></div>`;
  const thead = $('thead', el), tbody = $('tbody', el), rod = $('.rodape-tabela', el);
  const valorDe = (col, r) => col.valor ? col.valor(r) : r[col.chave];

  function ordenados() {
    if (!ord) return dados;
    const col = colunas.find(c => c.chave === ord.chave); if (!col) return dados;
    const m = ord.desc ? -1 : 1;
    return [...dados].sort((a, b) => {
      const x = valorDe(col, a), y = valorDe(col, b);
      if (x == null || x === '') return 1; if (y == null || y === '') return -1;
      return (typeof x === 'number' ? x - y : String(x).localeCompare(String(y), 'pt-BR', { numeric: true })) * m;
    });
  }
  function desenhar() {
    const tudo = ordenados(), paginas = Math.max(1, Math.ceil(tudo.length / porPagina));
    pagina = Math.min(pagina, paginas);
    const fatia = tudo.slice((pagina - 1) * porPagina, pagina * porPagina);
    thead.innerHTML = `<tr>${selecionavel ? '<th style="width:36px"><input type="checkbox" data-todos aria-label="Selecionar página"></th>' : ''}${colunas.map(c =>
      `<th data-ord="${c.chave}" class="${c.dir ? 'dir' : ''}">${esc(c.rotulo)}${ord?.chave === c.chave ? `<span class="seta">${ord.desc ? '↓' : '↑'}</span>` : ''}</th>`).join('')}</tr>`;
    tbody.innerHTML = fatia.length ? fatia.map(r => `<tr data-id="${r.id ?? ''}" class="${sel.has(r.id) ? 'selecionada' : ''}">${selecionavel ? `<td><input type="checkbox" data-sel="${r.id}" ${sel.has(r.id) ? 'checked' : ''} aria-label="Selecionar"></td>` : ''}${colunas.map(c =>
      `<td class="${c.dir ? 'n' : ''}">${c.html ? c.html(r) : esc(r[c.chave] ?? '')}</td>`).join('')}</tr>`).join('')
      : `<tr><td colspan="${colunas.length + (selecionavel ? 1 : 0)}"><div class="vazio">${icone('tabela')}${esc(vazio)}</div></td></tr>`;
    const todos = $('[data-todos]', thead);
    if (todos) todos.checked = fatia.length > 0 && fatia.every(r => sel.has(r.id));
    rod.innerHTML = `<span>${fmt.n(tudo.length)} ${tudo.length === 1 ? 'registro' : 'registros'}${sel.size ? ` · <b>${sel.size} selecionado(s)</b>` : ''}</span>
      ${paginas > 1 ? `<span class="pag"><button class="btn icone" data-p="-1" ${pagina <= 1 ? 'disabled' : ''} aria-label="Página anterior">‹</button>
      <span>Página ${pagina} de ${paginas}</span><button class="btn icone" data-p="1" ${pagina >= paginas ? 'disabled' : ''} aria-label="Próxima página">›</button></span>` : ''}`;
    $$('[data-p]', rod).forEach(b => b.onclick = () => { pagina += +b.dataset.p; desenhar(); el.scrollIntoView({ block: 'nearest' }); });
    thead.onclick = e => {
      if (e.target.matches('[data-todos]')) { fatia.forEach(r => e.target.checked ? sel.add(r.id) : sel.delete(r.id)); desenhar(); aoSelecionar?.([...sel]); return; }
      const th = e.target.closest('[data-ord]'); if (!th) return;
      ord = ord?.chave === th.dataset.ord ? (ord.desc ? null : { chave: th.dataset.ord, desc: true }) : { chave: th.dataset.ord, desc: false };
      if (ord && !ord.desc && colunas.find(c => c.chave === ord.chave)?.dir) ord.desc = true; // números: maior primeiro
      desenhar();
    };
  }
  tbody.onclick = e => {
    const cb = e.target.closest('[data-sel]');
    if (cb) { const id = +cb.dataset.sel; cb.checked ? sel.add(id) : sel.delete(id); cb.closest('tr').classList.toggle('selecionada', cb.checked); aoSelecionar?.([...sel]); desenhar(); return; }
    if (e.target.closest('a,button')) return;
    const tr = e.target.closest('tr[data-id]');
    if (tr && aoClicar) aoClicar(dados.find(r => String(r.id) === tr.dataset.id));
  };
  desenhar();
  return {
    atualizar(novas) { dados = novas; const ids = new Set(novas.map(r => r.id)); [...sel].forEach(i => ids.has(i) || sel.delete(i)); desenhar(); },
    selecionados: () => [...sel],
    limparSelecao() { sel.clear(); desenhar(); aoSelecionar?.([]); },
  };
}

// ---------- Formulário gerado pelo esquema ----------
const paraEntrada = (campo, v) => {
  if (v == null) return '';
  if (campo.tipo === 'datahora') return String(v).replace(' ', 'T');
  if (campo.tipo === 'moeda' || campo.tipo === 'numero') return String(v).replace('.', ',');
  return String(v);
};

/**
 * Abre o formulário de um registro (novo ou existente).
 * salvar(reg) e excluir() devem devolver promessas; sugestoes: {campo: [valores existentes]}
 */
export function abrirFormulario({ modulo, registro, sugestoes = {}, salvar, excluir, historico, duplicar }) {
  const novo = !registro?.id;
  const corpo = html(`<form novalidate><div class="erro-form" hidden></div><div class="form-grade"></div></form>`);
  const grade = $('.form-grade', corpo);
  for (const c of modulo.campos) {
    const v = paraEntrada(c, registro?.[c.chave]);
    let entrada;
    if (c.tipo === 'opcao') {
      entrada = `<select class="campo" name="${c.chave}">${c.obrigatorio ? '' : '<option value="">—</option>'}${!v && c.obrigatorio ? '<option value="" selected disabled>Selecione…</option>' : ''}${c.opcoes.map(o => `<option ${o === v ? 'selected' : ''}>${esc(o)}</option>`).join('')}</select>`;
    } else if (c.tipo === 'data') {
      entrada = `<input class="campo" type="date" name="${c.chave}" value="${esc(v)}">`;
    } else if (c.tipo === 'datahora') {
      entrada = `<input class="campo" type="datetime-local" name="${c.chave}" value="${esc(v)}">`;
    } else {
      const numerico = ['moeda', 'numero', 'inteiro'].includes(c.tipo);
      const lista = sugestoes[c.chave]?.length ? `list="sug-${c.chave}"` : '';
      entrada = `<input class="campo ${numerico ? 'num' : ''}" name="${c.chave}" value="${esc(v)}" ${numerico ? 'inputmode="decimal"' : ''} ${lista} autocomplete="off"
        placeholder="${c.tipo === 'moeda' ? '0,00' : ''}">${lista ? `<datalist id="sug-${c.chave}">${sugestoes[c.chave].slice(0, 300).map(s => `<option value="${esc(s)}">`).join('')}</datalist>` : ''}`;
    }
    grade.append(html(`<label class="rotulo">${esc(c.rotulo)}${c.obrigatorio ? ' <span class="obrig" title="Obrigatório">*</span>' : ''}${entrada}${c.ajuda ? `<span class="ajuda">${esc(c.ajuda)}</span>` : ''}</label>`));
  }
  const rod = html(`<div style="display:contents">${!novo && excluir ? `<button type="button" class="btn perigo esq" data-excluir>${icone('lixo')}Excluir</button>` : ''}
    ${!novo && historico ? `<button type="button" class="btn ${excluir ? '' : 'esq'}" data-historico title="Quem alterou e o que mudou">${icone('historico')}Histórico</button>` : ''}
    ${!novo && duplicar ? `<button type="button" class="btn" data-duplicar title="Abrir um novo registro com estes dados">${icone('copiar')}Duplicar</button>` : ''}
    <button type="button" class="btn" data-cancelar>Cancelar</button><button type="button" class="btn primario" data-salvar>${novo ? 'Adicionar' : 'Salvar alterações'}</button></div>`);
  const m = modal({ titulo: novo ? `Novo registro · ${modulo.nome}` : `Editar · ${modulo.nome}`, corpo, rodape: rod });
  const caixaErro = $('.erro-form', corpo);
  $('[data-cancelar]', rod).onclick = m.fechar;
  const enviar = async () => {
    const reg = {}, faltam = [];
    $$('[name]', corpo).forEach(i => { reg[i.name] = i.value; i.classList.remove('invalido'); });
    for (const c of modulo.campos) if (c.obrigatorio && !String(reg[c.chave] ?? '').trim()) { faltam.push(c.rotulo); $(`[name="${c.chave}"]`, corpo).classList.add('invalido'); }
    if (faltam.length) { caixaErro.hidden = false; caixaErro.textContent = 'Preencha: ' + faltam.join(', '); return; }
    const b = $('[data-salvar]', rod); b.classList.add('carregando');
    try { await salvar(reg); m.fechar(); }
    catch (e) { caixaErro.hidden = false; caixaErro.textContent = e.message; }
    finally { b.classList.remove('carregando'); }
  };
  $('[data-salvar]', rod).onclick = enviar;
  corpo.onsubmit = e => { e.preventDefault(); enviar(); };
  corpo.addEventListener('keydown', e => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) enviar(); });
  const bh = $('[data-historico]', rod);
  if (bh) bh.onclick = historico;
  const bd = $('[data-duplicar]', rod);
  if (bd) bd.onclick = () => { m.fechar(); duplicar(); };
  const bx = $('[data-excluir]', rod);
  if (bx) bx.onclick = async () => { if (await confirmar('Excluir registro?', 'Esta ação remove o registro do banco.')) { await excluir(); m.fechar(); } };
  return m;
}

// ---------- menu suspenso ----------
/** itens: [{rotulo, icone, acao, dica}] ou '-' para separador */
export function menuSuspenso(botao, itens) {
  botao.setAttribute('aria-haspopup', 'menu');
  botao.onclick = e => {
    e.stopPropagation();
    if ($('.menu-suspenso')) { $('.menu-suspenso').remove(); return; }
    const m = html(`<div class="menu-suspenso" role="menu">${itens.map((it, i) => it === '-' ? '<hr>' : `<button role="menuitem" data-i="${i}" title="${esc(it.dica || '')}">${it.icone ? icone(it.icone) : ''}<span>${esc(it.rotulo)}${it.sub ? `<small>${esc(it.sub)}</small>` : ''}</span></button>`).join('')}</div>`);
    document.body.append(m);
    const r = botao.getBoundingClientRect();
    m.style.top = `${r.bottom + window.scrollY + 6}px`;
    m.style.left = `${Math.max(8, Math.min(r.right + window.scrollX - m.offsetWidth, window.innerWidth - m.offsetWidth - 8))}px`;
    const fechar = () => { m.remove(); document.removeEventListener('click', fora); document.removeEventListener('keydown', esc_); };
    const fora = ev => { if (!m.contains(ev.target)) fechar(); };
    const esc_ = ev => { if (ev.key === 'Escape') fechar(); };
    setTimeout(() => { document.addEventListener('click', fora); document.addEventListener('keydown', esc_); });
    m.onclick = ev => { const b = ev.target.closest('[data-i]'); if (b) { fechar(); itens[+b.dataset.i].acao(); } };
    m.querySelector('button')?.focus();
  };
}

export function vazio(texto, ic = 'info') { return `<div class="vazio">${icone(ic)}${esc(texto)}</div>`; }
export { normalizar };
