// Casca do aplicativo: menu, rotas (#/b2b…), tema, busca global (Ctrl+K) e selos de alerta.
import * as dados from './dados.js';
import { PAINEIS } from './paineis/index.js';
import { paginaModulo, definirPeriodo } from './modulo.js';
import { paginaInicio, alertas } from './inicio.js';
import { paginaGestao } from './gestao.js';
import { editarRegistro } from './registro.js';
import { avisar, modal } from './ui.js';
import { usuario } from './api.js';
import { esc, html, normalizar, $, $$ } from './util.js';
import { icone } from './icones.js';

const MENU = [
  { id: 'inicio', nome: 'Início' },
  { grupo: 'Comercial' }, { id: 'clientes', nome: 'Clientes' }, { id: 'b2b', nome: 'B2B' }, { id: 'b2c', nome: 'B2C · ocupação' },
  { grupo: 'Atendimento e campo' }, { id: 'chamados', nome: 'Atendimento' }, { id: 'os', nome: 'Ordens de serviço' },
  { grupo: 'Rede e infraestrutura' }, { id: 'rede', nome: 'Rede (NOC)' }, { id: 'postes', nome: 'Postes e concessionárias' }, { id: 'swap', nome: 'SWAP' }, { id: 'estoque', nome: 'Estoque' },
  { grupo: 'Gestão' }, { id: 'financeiro', nome: 'Financeiro' }, { id: 'metas', nome: 'Metas' }, { id: 'gestao', nome: 'Gestão de dados' },
];
const PAGINAS = { inicio: paginaInicio, gestao: paginaGestao };

const raizApp = $('#app'), main = $('main'), titulo = $('#titulo'), subtitulo = $('#subtitulo');
let limparPagina = null, paginaAtual = null;

function definirTitulo(t, s) { titulo.textContent = t; subtitulo.textContent = s || ''; document.title = `${t} · Painel`; }

function desenharMenu() {
  $('.menu').innerHTML = MENU.map(m => m.grupo ? `<div class="menu-titulo">${m.grupo}</div>`
    : `<a href="#/${m.id}" data-id="${m.id}">${icone(m.id)}<span>${esc(m.nome)}</span><span class="contador" hidden></span></a>`).join('');
}

async function rota() {
  const id = location.hash.replace(/^#\/?/, '') || 'inicio';
  if (!PAGINAS[id] && !PAINEIS[id]) { location.hash = '#/inicio'; return; }
  $$('.menu a').forEach(a => a.classList.toggle('ativo', a.dataset.id === id));
  raizApp.classList.remove('menu-aberto');
  if (limparPagina) limparPagina();
  limparPagina = null;
  window.scrollTo(0, 0);
  paginaAtual = id;
  limparPagina = PAGINAS[id] ? await PAGINAS[id](main, definirTitulo, navegar) : await paginaModulo(main, id, definirTitulo);
}

function navegar(id, periodo) {
  if (periodo) definirPeriodo(id, periodo);
  if (location.hash === '#/' + id) rota(); else location.hash = '#/' + id;
}

// selos vermelhos no menu (atualizam quando os dados mudam)
async function atualizarSelos() {
  try {
    const D = Object.fromEntries(await Promise.all(Object.keys(PAINEIS).map(async id => [id, await dados.linhas(id)])));
    const por = {};
    for (const a of alertas(D)) if (a.tom === 'critico') por[a.mod] = (por[a.mod] || 0) + a.n;
    $$('.menu a').forEach(a => {
      const n = por[a.dataset.id], c = $('.contador', a);
      c.hidden = !n; c.textContent = n > 99 ? '99+' : n; c.title = n ? `${n} itens críticos` : '';
    });
  } catch { /* o menu continua funcionando sem os selos */ }
}

// ---------- tema ----------
function aplicarTema(t) {
  document.documentElement.dataset.tema = t;
  $('#tema').innerHTML = icone(t === 'escuro' ? 'sol' : 'lua');
  $('#tema').title = t === 'escuro' ? 'Usar tema claro' : 'Usar tema escuro';
}
$('#tema').onclick = () => {
  const t = document.documentElement.dataset.tema === 'escuro' ? 'claro' : 'escuro';
  localStorage.setItem('tema', t); aplicarTema(t); rota(); // gráficos são redesenhados com as cores novas
};

// ---------- busca global ----------
async function abrirBusca() {
  if ($('.paleta')) return;
  const corpo = html(`<div><input placeholder="Buscar páginas, projetos, CTOs, itens, parceiros…" aria-label="Buscar" autofocus><div class="resultados"></div></div>`);
  const m = modal({ titulo: 'Buscar', corpo, rodape: null, classe: 'paleta' });
  m.el.querySelector('header').remove(); m.corpo.style.padding = '0';
  const inp = $('input', corpo), res = $('.resultados', corpo);
  const D = Object.fromEntries(await Promise.all(Object.keys(PAINEIS).map(async id => [id, await dados.linhas(id).catch(() => [])])));
  let itens = [], ativo = 0;
  const desenhar = () => {
    const q = normalizar(inp.value).trim();
    const paginas = MENU.filter(x => x.id && (!q || normalizar(x.nome).includes(q))).map(x => ({ tipo: 'pagina', id: x.id, nome: x.nome }));
    const regs = [];
    if (q.length >= 2) for (const [id, ls] of Object.entries(D)) {
      const chaves = PAINEIS[id].busca;
      for (const r of ls) {
        if (chaves.some(k => normalizar(r[k]).includes(q))) regs.push({ tipo: 'reg', mod: id, r, nome: r[chaves[0]], det: chaves.slice(1).map(k => r[k]).filter(Boolean).slice(0, 3).join(' · ') });
        if (regs.length > 40) break;
      }
    }
    itens = [...paginas, ...regs.slice(0, 40)];
    ativo = Math.min(ativo, Math.max(itens.length - 1, 0));
    res.innerHTML = (paginas.length ? '<div class="grupo">Páginas</div>' : '')
      + paginas.map((p, i) => `<div class="res ${i === ativo ? 'ativo' : ''}" data-k="${i}">${icone(p.id)}${esc(p.nome)}<small>abrir</small></div>`).join('')
      + (regs.length ? '<div class="grupo">Registros</div>' : '')
      + regs.slice(0, 40).map((x, j) => {
        const i = paginas.length + j;
        return `<div class="res ${i === ativo ? 'ativo' : ''}" data-k="${i}">${icone(x.mod)}<span><b>${esc(x.nome)}</b> <span class="sub">${esc(x.det)}</span></span><small>${esc(dados.esquemaDe(x.mod).nome)}</small></div>`;
      }).join('')
      + (!itens.length ? '<div class="vazio">Nada encontrado.</div>' : '');
    $('.res.ativo', res)?.scrollIntoView({ block: 'nearest' });
  };
  const escolher = i => {
    const x = itens[i]; if (!x) return;
    m.fechar();
    if (x.tipo === 'pagina') return navegar(x.id);
    navegar(x.mod);
    editarRegistro(x.mod, x.r);
  };
  inp.oninput = () => { ativo = 0; desenhar(); };
  inp.onkeydown = e => {
    if (e.key === 'ArrowDown') { ativo = Math.min(ativo + 1, itens.length - 1); desenhar(); e.preventDefault(); }
    else if (e.key === 'ArrowUp') { ativo = Math.max(ativo - 1, 0); desenhar(); e.preventDefault(); }
    else if (e.key === 'Enter') escolher(ativo);
  };
  res.onclick = e => { const el = e.target.closest('[data-k]'); if (el) escolher(+el.dataset.k); };
  desenhar(); inp.focus();
}
$('#buscar').onclick = abrirBusca;
document.addEventListener('keydown', e => {
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); abrirBusca(); }
  else if (e.key === '/' && !e.target.closest('input,textarea,select')) { e.preventDefault(); abrirBusca(); }
});
$('.abrir-menu').onclick = () => raizApp.classList.toggle('menu-aberto');

// ---------- quem está usando (vai para o histórico de alterações) ----------
function desenharUsuario() {
  const n = usuario.nome(), b = $('#usuario');
  b.innerHTML = `${icone('usuario')}<span>${n ? esc(n) : 'Identifique-se'}</span>`;
  b.classList.toggle('sem-nome', !n);
  b.title = n ? 'Seu nome aparece no histórico de alterações · clique para trocar' : 'Informe seu nome para que suas alterações fiquem registradas';
}
function pedirNome() {
  const corpo = html(`<form><p class="sub" style="margin-top:0">O nome fica salvo neste navegador e aparece no histórico de cada alteração que você fizer.</p>
    <label class="rotulo">Seu nome<input class="campo" name="nome" maxlength="60" value="${esc(usuario.nome())}" autofocus></label></form>`);
  const rod = html('<div style="display:contents"><button class="btn" data-n>Cancelar</button><button class="btn primario" data-s>Salvar</button></div>');
  const m = modal({ titulo: 'Quem está usando?', corpo, rodape: rod, classe: 'estreito' });
  const salvar = () => { usuario.definir($('[name=nome]', corpo).value); desenharUsuario(); m.fechar(); };
  $('[data-n]', rod).onclick = m.fechar; $('[data-s]', rod).onclick = salvar;
  corpo.onsubmit = e => { e.preventDefault(); salvar(); };
}
$('#usuario').onclick = pedirNome;

// ---------- atualização automática: se outra pessoa alterar os dados, a tela se atualiza ----------
async function vigiar() {
  if (document.hidden || $('.fundo-modal') || document.activeElement?.matches('input,textarea,select')) return;
  try {
    if (await dados.verificarMudancas()) {
      if (PAGINAS[paginaAtual] && paginaAtual !== 'gestao') rota();
      avisar('Dados atualizados com alterações recentes');
    }
  } catch { /* servidor fora do ar: tenta na próxima */ }
}
setInterval(vigiar, 30000);
document.addEventListener('visibilitychange', () => { if (!document.hidden) vigiar(); });

// ---------- partida ----------
aplicarTema(localStorage.getItem('tema') || (matchMedia('(prefers-color-scheme: dark)').matches ? 'escuro' : 'claro'));
desenharMenu();
try {
  await dados.carregarEsquema();
  desenharUsuario();
  dados.sincronizarVersao();
  window.addEventListener('hashchange', rota);
  await rota();
  atualizarSelos();
  dados.aoMudar(atualizarSelos);
} catch (e) {
  main.innerHTML = `<div class="cartao"><div class="vazio">${icone('alerta')}Não foi possível conectar ao servidor: ${esc(e.message)}</div></div>`;
}
