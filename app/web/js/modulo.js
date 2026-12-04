// Página genérica de um módulo: Painel (BI), Dados (tabela editável) e Importar.
// O que muda de um módulo para outro fica no arquivo do painel (js/paineis/*.js).
import * as dados from './dados.js';
import { PAINEIS } from './paineis/index.js';
import { renderImportar } from './importar.js';
import { montar, descartar } from './graficos.js';
import { renderKpis, criarTabela, abrirFormulario, avisar, confirmar, formatarCampo, modal, vazio } from './ui.js';
import { api } from './api.js';
import { esc, fmt, html, normalizar, hojeISO, somaMeses, meses, debounce, $, $$ } from './util.js';
import { icone } from './icones.js';

// estado por módulo (sobrevive à troca de página)
const estados = {};
const estadoDe = id => estados[id] ??= { aba: 'painel', filtros: {}, periodo: '12m', de: '', ate: '', busca: '' };

export function filtrarPara(id, campo, valor) { const e = estadoDe(id); e.filtros = { [campo]: valor }; e.aba = 'painel'; e.busca = ''; }
export function definirPeriodo(id, periodo) { estadoDe(id).periodo = periodo; }

const PERIODOS = [['3m', '3 meses'], ['6m', '6 meses'], ['12m', '12 meses'], ['ano', 'Este ano'], ['tudo', 'Tudo']];

function intervalo(est, L, campoData) {
  const hoje = hojeISO();
  if (est.periodo === 'tudo' || !campoData) {
    const ds = L.map(r => r[campoData]).filter(Boolean).sort();
    return { de: ds[0] || hoje, ate: ds.at(-1) > hoje ? ds.at(-1) : hoje };
  }
  if (est.periodo === 'custom') return { de: est.de || '0000-01-01', ate: est.ate || '9999-12-31' };
  if (est.periodo === 'ano') return { de: hoje.slice(0, 4) + '-01-01', ate: hoje };
  const n = { '3m': 3, '6m': 6, '12m': 12 }[est.periodo];
  return { de: somaMeses(hoje, -(n - 1)).slice(0, 7) + '-01', ate: hoje };
}

export async function paginaModulo(raiz, id, definirTitulo) {
  const def = PAINEIS[id], esq = dados.esquemaDe(id), est = estadoDe(id);
  definirTitulo(esq.nome, esq.descricao);
  raiz.innerHTML = `
    <div class="cab-modulo">
      <div class="segmentado" role="tablist">
        <button data-aba="painel">${icone('grafico')}Painel</button>
        <button data-aba="dados">${icone('tabela')}Dados</button>
        <button data-aba="importar">${icone('enviar')}Importar</button>
      </div>
      <div class="direita">
        <button class="btn" data-acao="imprimir" title="Imprimir ou salvar em PDF">${icone('imprimir')}</button>
        <a class="btn" href="${api.urlExportar(id)}" title="Baixar todos os registros em CSV (abre no Excel)">${icone('baixar')}Exportar</a>
        <button class="btn primario" data-acao="novo">${icone('mais')}Novo registro</button>
      </div>
    </div>
    <div class="filtros"></div>
    <div class="corpo-modulo"></div>`;
  const elFiltros = $('.filtros', raiz), corpo = $('.corpo-modulo', raiz);
  $('[data-acao=novo]', raiz).onclick = () => editar(null);
  $('[data-acao=imprimir]', raiz).onclick = () => window.print();
  $$('[data-aba]', raiz).forEach(b => b.onclick = () => { est.aba = b.dataset.aba; desenhar(); });

  let L = [], tabelaDados = null;

  async function editar(r) {
    abrirFormulario({
      modulo: esq, registro: r, sugestoes: dados.sugestoes(id, L),
      salvar: async reg => { await dados.salvar(id, r, reg); avisar(r ? 'Alterações salvas' : 'Registro adicionado'); },
      excluir: async () => { const desfazer = await dados.excluir(id, [r]); avisar('Registro excluído', { acao: desfazer }); },
    });
  }

  // ---------- filtros ----------
  const rotuloCampo = c => def.rotulos?.[c] || esq.campos.find(x => x.chave === c)?.rotulo || c;
  function aplicar(ignorar) {
    const { de, ate } = intervalo(est, L, def.periodo);
    const busca = normalizar(est.busca).trim();
    const chavesBusca = def.busca || esq.campos.filter(c => c.tipo === 'texto').map(c => c.chave);
    return L.filter(r => {
      if (def.periodo && est.periodo !== 'tudo') { const d = r[def.periodo]; if (!d || d < de || d > ate) return false; }
      for (const k in est.filtros) if (k !== ignorar && String(r[k]) !== String(est.filtros[k])) return false;
      if (busca && !chavesBusca.some(k => normalizar(r[k]).includes(busca))) return false;
      return true;
    });
  }
  function alternarFiltro(campo, valor) {
    if (valor == null || valor === '') return;
    if (String(est.filtros[campo]) === String(valor)) delete est.filtros[campo]; else est.filtros[campo] = valor;
    desenharFiltros(); desenharCorpo();
  }

  function desenharFiltros() {
    if (est.aba === 'importar') { elFiltros.hidden = true; return; }
    elFiltros.hidden = false;
    const opcoes = c => [...new Set(L.map(r => r[c]).filter(v => v != null && v !== ''))].sort((a, b) => String(a).localeCompare(String(b), 'pt-BR', { numeric: true }));
    elFiltros.innerHTML = `
      ${def.periodo ? `<div class="periodo">Período
        <div class="segmentado pequeno">${PERIODOS.map(([k, t]) => `<button data-per="${k}" class="${est.periodo === k ? 'ativo' : ''}">${t}</button>`).join('')}</div></div>
        <div class="periodo">De / até<div class="datas"><input type="date" class="campo" data-de value="${est.periodo === 'custom' ? est.de : ''}"><input type="date" class="campo" data-ate value="${est.periodo === 'custom' ? est.ate : ''}"></div></div>` : ''}
      ${def.filtros.map(c => `<label class="rotulo">${esc(rotuloCampo(c))}<select class="campo" data-filtro="${c}"><option value="">Todos</option>${opcoes(c).map(v => `<option ${String(est.filtros[c]) === String(v) ? 'selected' : ''}>${esc(v)}</option>`).join('')}</select></label>`).join('')}
      <label class="rotulo" style="flex:1;min-width:200px">Buscar<input class="campo" data-busca placeholder="${esc(def.dicaBusca || 'Digite para buscar…')}" value="${esc(est.busca)}"></label>
      <div class="chips">${Object.entries(est.filtros).map(([k, v]) => `<span class="chip"><b>${esc(rotuloCampo(k))}:</b> ${esc(def.formatarFiltro?.(k, v) ?? v)}<button data-tirar="${k}" aria-label="Remover filtro">${icone('x')}</button></span>`).join('')}
        ${Object.keys(est.filtros).length ? '<button class="limpar" data-limpar>Limpar filtros</button>' : ''}</div>`;
    $$('[data-per]', elFiltros).forEach(b => b.onclick = () => { est.periodo = b.dataset.per; desenharFiltros(); desenharCorpo(); });
    $$('[data-de],[data-ate]', elFiltros).forEach(i => i.onchange = () => { est.periodo = 'custom'; est.de = $('[data-de]', elFiltros).value; est.ate = $('[data-ate]', elFiltros).value; desenharFiltros(); desenharCorpo(); });
    $$('[data-filtro]', elFiltros).forEach(s => s.onchange = () => { s.value ? est.filtros[s.dataset.filtro] = s.value : delete est.filtros[s.dataset.filtro]; desenharFiltros(); desenharCorpo(); });
    $$('[data-tirar]', elFiltros).forEach(b => b.onclick = () => { delete est.filtros[b.dataset.tirar]; desenharFiltros(); desenharCorpo(); });
    const lim = $('[data-limpar]', elFiltros); if (lim) lim.onclick = () => { est.filtros = {}; desenharFiltros(); desenharCorpo(); };
    const busca = $('[data-busca]', elFiltros);
    busca.oninput = debounce(() => { est.busca = busca.value; desenharCorpo(); }, 220);
  }

  // ---------- corpo ----------
  function colunasDoEsquema() {
    return esq.campos.map(c => ({ chave: c.chave, rotulo: c.rotulo.replace(/ \(R\$\)| \(Gbps\)/, ''), dir: ['moeda', 'numero', 'inteiro'].includes(c.tipo), html: r => formatarCampo(c, r[c.chave]) }));
  }
  function abrirLista(titulo, linhas, colunas) {
    const m = modal({ titulo: `${titulo} · ${fmt.n(linhas.length)}`, corpo: '<div></div>', classe: 'largo', rodape: null });
    criarTabela(m.corpo.firstChild, { colunas: colunas || def.colunasLista?.(esq) || colunasDoEsquema(), linhas, porPagina: 15, aoClicar: r => editar(r), alturaMax: '60vh' });
  }

  function desenharCorpo() {
    descartar(corpo);
    $$('[data-aba]', raiz).forEach(b => b.classList.toggle('ativo', b.dataset.aba === est.aba));
    if (est.aba === 'importar') { tabelaDados = null; return renderImportar(corpo, esq); }
    if (est.aba === 'dados') return desenharDados();
    tabelaDados = null;
    desenharPainel();
  }

  function desenharDados() {
    const F = aplicar();
    if (!tabelaDados || !corpo.querySelector('.tabela')) {
      corpo.innerHTML = `<div class="cartao"><header><div><h3>Registros</h3><span class="sub">Clique numa linha para editar · marque várias para excluir de uma vez</span></div>
        <div class="acoes"><button class="btn perigo" data-excluir-sel hidden>${icone('lixo')}Excluir selecionados</button></div></header><div data-t></div></div>`;
      const bx = $('[data-excluir-sel]', corpo);
      tabelaDados = criarTabela($('[data-t]', corpo), {
        colunas: colunasDoEsquema(), linhas: F, selecionavel: true, porPagina: 50, aoClicar: r => editar(r),
        aoSelecionar: ids => { bx.hidden = !ids.length; bx.innerHTML = `${icone('lixo')}Excluir ${ids.length} selecionado(s)`; },
      });
      bx.onclick = async () => {
        const ids = new Set(tabelaDados.selecionados()), regs = L.filter(r => ids.has(r.id));
        if (!await confirmar(`Excluir ${regs.length} registro(s)?`, 'Você poderá desfazer logo em seguida pelo aviso no canto da tela.')) return;
        const desfazer = await dados.excluir(id, regs);
        avisar(`${fmt.n(regs.length)} registro(s) excluído(s)`, { acao: desfazer, ms: 8000 });
      };
    } else tabelaDados.atualizar(F);
  }

  function desenharPainel() {
    const sel = c => est.filtros[c];
    const ctx = {
      L: aplicar(), Lsem: c => aplicar(c), todos: L, sel, hoje: hojeISO(), esquema: esq,
      periodo: intervalo(est, L, def.periodo), meses: () => { const p = intervalo(est, L, def.periodo); return meses(p.de, p.ate); },
      filtrar: alternarFiltro, abrirLista, editar, colunasDoEsquema,
    };
    if (!L.length) { corpo.innerHTML = `<div class="cartao">${vazio('Ainda não há dados neste módulo. Use “Importar” para carregar uma planilha ou “Novo registro”.', 'arquivo')}</div>`; return; }
    const p = def.painel(ctx);
    corpo.innerHTML = '<div class="kpis"></div><div class="grade"></div>';
    renderKpis($('.kpis', corpo), p.kpis);
    const grade = $('.grade', corpo);
    for (const b of p.blocos) {
      const card = html(`<section class="cartao l${b.larg || 6}"><header><div><h3>${esc(b.titulo)}</h3>${b.sub ? `<span class="sub">${b.sub}</span>` : ''}</div>
        ${b.campo ? `<span class="acoes dica-clique" title="Clique num item do gráfico para filtrar a tela inteira">${icone('clique')}filtra</span>` : ''}</header></section>`);
      grade.append(card);
      if (b.grafico) {
        const g = html(`<div class="grafico ${b.altura || ''}"></div>`); card.append(g);
        montar(g, b.grafico, b.aoClicar || (b.campo ? p => alternarFiltro(b.campo, b.valorClique ? b.valorClique(p) : p.nome) : null));
      } else if (b.tabela) {
        const t = html('<div></div>'); card.append(t);
        criarTabela(t, { porPagina: 10, aoClicar: r => editar(r), ...b.tabela });
      } else if (b.render) {
        const d = html('<div style="flex:1;min-height:0;display:flex;flex-direction:column"></div>'); card.append(d);
        b.render(d, ctx);
      }
    }
  }

  function desenhar() { desenharFiltros(); desenharCorpo(); }

  async function carregar() {
    try { L = await dados.linhas(id); }
    catch (e) { corpo.innerHTML = `<div class="cartao">${vazio('Não foi possível carregar os dados: ' + e.message, 'alerta')}</div>`; return; }
    desenhar();
  }
  corpo.innerHTML = '<div class="kpis">' + '<div class="esqueleto" style="height:96px"></div>'.repeat(5) + '</div><div class="grade"><div class="esqueleto l8" style="height:340px"></div><div class="esqueleto l4" style="height:340px"></div></div>';
  await carregar();
  // se os dados mudarem (edição, importação), recarrega mantendo filtros e aba
  // na aba Importar só atualiza os dados em memória, para não apagar o resultado do assistente
  const sair = dados.aoMudar(m => {
    if (m !== id) return;
    if (est.aba === 'importar') dados.linhas(id).then(x => { L = x; }).catch(() => {});
    else carregar();
  });
  return () => { sair(); descartar(raiz); };
}
