// Página genérica de um módulo: Painel (BI), Dados (tabela editável) e Importar.
// O que muda de um módulo para outro fica no arquivo do painel (js/paineis/*.js).
import * as dados from './dados.js';
import { PAINEIS } from './paineis/index.js';
import { renderImportar } from './importar.js';
import { montar, descartar } from './graficos.js';
import { renderKpis, criarTabela, avisar, confirmar, modal, vazio, menuSuspenso } from './ui.js';
import { api } from './api.js';
import { editarRegistro, abrirLista as listaEmJanela, colunasDoEsquema as colunasEsq } from './registro.js';
import { esc, fmt, html, normalizar, hojeISO, somaMeses, somaDias, difDias, meses, debounce, $, $$ } from './util.js';
import { icone } from './icones.js';

// estado por módulo (sobrevive à troca de página)
const estados = {};
const estadoDe = id => estados[id] ??= { aba: 'painel', filtros: {}, periodo: PAINEIS[id]?.periodoInicial || '12m', de: '', ate: '', busca: '' };

export function filtrarPara(id, campo, valor) { const e = estadoDe(id); e.filtros = { [campo]: valor }; e.aba = 'painel'; e.busca = ''; }
export function definirPeriodo(id, periodo) { estadoDe(id).periodo = periodo; }

const PERIODOS = [['30d', '30 dias'], ['3m', '3 meses'], ['6m', '6 meses'], ['12m', '12 meses'], ['ano', 'Este ano'], ['tudo', 'Tudo']];

function intervalo(est, L, campoData) {
  const hoje = hojeISO();
  if (est.periodo === 'tudo' || !campoData) {
    const ds = L.map(r => r[campoData]).filter(Boolean).sort();
    return { de: ds[0] || hoje, ate: ds.at(-1) > hoje ? ds.at(-1) : hoje };
  }
  if (est.periodo === 'custom') return { de: est.de || '0000-01-01', ate: est.ate || '9999-12-31' };
  if (est.periodo === 'ano') return { de: hoje.slice(0, 4) + '-01-01', ate: hoje };
  if (est.periodo === '30d') return { de: somaDias(hoje, -29), ate: hoje };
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
        <button class="btn" data-acao="exportar" title="Baixar em Excel ou CSV">${icone('baixar')}Exportar</button>
        <button class="btn primario" data-acao="novo">${icone('mais')}Novo registro</button>
      </div>
    </div>
    <div class="filtros"></div>
    <div class="corpo-modulo"></div>`;
  const elFiltros = $('.filtros', raiz), corpo = $('.corpo-modulo', raiz);
  $('[data-acao=novo]', raiz).onclick = () => editar(null);
  $('[data-acao=imprimir]', raiz).onclick = () => window.print();
  $$('[data-aba]', raiz).forEach(b => b.onclick = () => { est.aba = b.dataset.aba; desenhar(); });

  let L = [], D = {}, tabelaDados = null;
  const editar = r => editarRegistro(id, r);
  const baixar = url => Object.assign(document.createElement('a'), { href: url }).click();
  menuSuspenso($('[data-acao=exportar]', raiz), [
    { rotulo: 'Excel · tudo', sub: 'todos os registros da aba', icone: 'planilha', acao: () => baixar(api.urlExportar(id, 'xlsx')) },
    { rotulo: 'Excel · só o filtrado', sub: 'respeita período, filtros e busca', icone: 'filtro', acao: () => api.exportarSelecao(id, aplicar().map(r => r.id)).catch(e => avisar(e.message, { erro: true })) },
    '-',
    { rotulo: 'CSV · tudo', sub: 'separado por ponto e vírgula', icone: 'arquivo', acao: () => baixar(api.urlExportar(id, 'csv')) },
    { rotulo: 'Planilha modelo', sub: 'colunas prontas para preencher', icone: 'baixar', acao: () => baixar(api.urlModelo(id)) },
  ]);

  // ---------- filtros ----------
  const rotuloCampo = c => def.rotulos?.[c] || esq.campos.find(x => x.chave === c)?.rotulo || c;
  // janela: {de, ate} para outro período (comparação); null = sem recorte de período
  function aplicar(ignorar, janela) {
    const { de, ate } = janela || intervalo(est, L, def.periodo);
    const recortar = def.periodo && (janela !== undefined ? janela !== null : est.periodo !== 'tudo');
    const busca = normalizar(est.busca).trim();
    const chavesBusca = def.busca || esq.campos.filter(c => c.tipo === 'texto').map(c => c.chave);
    return L.filter(r => {
      if (recortar) { const d = r[def.periodo]?.slice(0, 10); if (!d || d < de || d > ate) return false; }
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
  const colunasDoEsquema = () => colunasEsq(id);
  const abrirLista = (titulo, linhas, colunas) => listaEmJanela(id, titulo, linhas, colunas);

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
      corpo.innerHTML = `<div class="cartao"><header><div><h3>Registros</h3><span class="sub">Clique numa linha para editar · marque várias para editar ou excluir de uma vez</span></div>
        <div class="acoes"><button class="btn" data-editar-sel hidden>${icone('lapis2')}Editar selecionados</button><button class="btn perigo" data-excluir-sel hidden>${icone('lixo')}Excluir selecionados</button></div></header><div data-t></div></div>`;
      const bx = $('[data-excluir-sel]', corpo), be = $('[data-editar-sel]', corpo);
      tabelaDados = criarTabela($('[data-t]', corpo), {
        colunas: [...colunasDoEsquema(), { chave: 'atualizado_em', rotulo: 'Atualizado', html: r => `<span class="sub">${fmt.quando(r.atualizado_em)}</span>` }],
        linhas: F, selecionavel: true, porPagina: 50, aoClicar: r => editar(r),
        aoSelecionar: ids => {
          bx.hidden = be.hidden = !ids.length;
          bx.innerHTML = `${icone('lixo')}Excluir ${ids.length}`; be.innerHTML = `${icone('lapis2')}Editar ${ids.length} de uma vez`;
        },
      });
      be.onclick = () => {
        const ids = new Set(tabelaDados.selecionados());
        editarEmMassa(L.filter(r => ids.has(r.id)));
      };
      bx.onclick = async () => {
        const ids = new Set(tabelaDados.selecionados()), regs = L.filter(r => ids.has(r.id));
        if (!await confirmar(`Excluir ${regs.length} registro(s)?`, 'Você poderá desfazer logo em seguida pelo aviso no canto da tela.')) return;
        const desfazer = await dados.excluir(id, regs);
        avisar(`${fmt.n(regs.length)} registro(s) excluído(s)`, { acao: desfazer, ms: 8000 });
      };
    } else tabelaDados.atualizar(F);
  }

  // edição em massa: escolhe o campo e o novo valor; o aviso permite desfazer
  function editarEmMassa(regs) {
    const campos = esq.campos;
    const corpoM = html(`<form><p class="sub" style="margin-top:0">${fmt.n(regs.length)} registro(s) selecionado(s). O novo valor substitui o atual em todos eles.</p>
      <div class="form-grade"><label class="rotulo">Campo<select class="campo" name="campo">${campos.map(c => `<option value="${c.chave}">${esc(c.rotulo)}</option>`).join('')}</select></label>
      <label class="rotulo">Novo valor<span data-entrada></span></label></div><div class="erro-form" hidden></div></form>`);
    const entrada = $('[data-entrada]', corpoM), selCampo = $('[name=campo]', corpoM);
    const desenharEntrada = () => {
      const c = campos.find(x => x.chave === selCampo.value);
      entrada.innerHTML = c.tipo === 'opcao' ? `<select class="campo" name="valor">${c.obrigatorio ? '' : '<option value="">— (vazio)</option>'}${c.opcoes.map(o => `<option>${esc(o)}</option>`).join('')}</select>`
        : `<input class="campo" name="valor" type="${c.tipo === 'data' ? 'date' : c.tipo === 'datahora' ? 'datetime-local' : 'text'}" ${['moeda', 'numero', 'inteiro'].includes(c.tipo) ? 'inputmode="decimal"' : ''}>`;
    };
    selCampo.onchange = desenharEntrada; desenharEntrada();
    const rod = html(`<div style="display:contents"><button class="btn" data-n>Cancelar</button><button class="btn primario" data-s>Aplicar a ${fmt.n(regs.length)}</button></div>`);
    const m = modal({ titulo: `Editar em massa · ${esq.nome}`, corpo: corpoM, rodape: rod, classe: 'estreito' });
    $('[data-n]', rod).onclick = m.fechar;
    const aplicarMassa = async () => {
      const campo = selCampo.value, valor = $('[name=valor]', corpoM).value, c = campos.find(x => x.chave === campo);
      const caixa = $('.erro-form', corpoM);
      if (c.obrigatorio && !valor.trim()) { caixa.hidden = false; caixa.textContent = `${c.rotulo} é obrigatório.`; return; }
      try {
        const r = await dados.editarMassa(id, regs, campo, valor);
        m.fechar(); tabelaDados?.limparSelecao();
        avisar(`${fmt.n(r.alterados)} registro(s) alterado(s)`, { acao: r.desfazer, ms: 9000 });
      } catch (e) { caixa.hidden = false; caixa.textContent = e.message; }
    };
    $('[data-s]', rod).onclick = aplicarMassa;
    corpoM.onsubmit = e => { e.preventDefault(); aplicarMassa(); };
  }

  // período anterior de mesmo tamanho (para comparar os indicadores)
  function janelaAnterior() {
    if (!def.periodo || est.periodo === 'tudo') return null;
    const { de, ate } = intervalo(est, L, def.periodo);
    if (de < '1900' || ate > '9000') return null;
    const n = difDias(ate, de) + 1, ant = { de: somaDias(de, -n), ate: somaDias(de, -1) };
    // só compara se há dados cobrindo o período anterior inteiro (senão a variação engana)
    const primeiro = L.reduce((m, r) => { const d = r[def.periodo]?.slice(0, 10); return d && d < m ? d : m; }, '9999');
    return primeiro <= somaDias(ant.de, 7) ? ant : null;
  }

  function desenharPainel() {
    const sel = c => est.filtros[c];
    const ant = janelaAnterior(), Lant = ant ? aplicar(undefined, ant) : null;
    const ctx = {
      L: aplicar(), Lsem: c => aplicar(c), Lper: () => aplicar(undefined, null), Lant, todos: L, D, sel, hoje: hojeISO(), esquema: esq,
      periodo: intervalo(est, L, def.periodo), meses: () => { const p = intervalo(est, L, def.periodo); return meses(p.de, p.ate); },
      filtrar: alternarFiltro, abrirLista, editar, colunasDoEsquema,
      // comparação com o período anterior: comp(ls => ls.length, 'maior')
      comp: (f, bom = 'maior', extra = {}) => Lant && Lant.length ? { atual: f(ctx.L), anterior: f(Lant), bom, ...extra } : null,
      nomePeriodo: est.periodo,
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
    try {
      L = await dados.linhas(id);
      D = Object.fromEntries(await Promise.all((def.usa || []).map(async u => [u, await dados.linhas(u)])));
    }
    catch (e) { corpo.innerHTML = `<div class="cartao">${vazio('Não foi possível carregar os dados: ' + e.message, 'alerta')}</div>`; return; }
    desenhar();
  }
  corpo.innerHTML = '<div class="kpis">' + '<div class="esqueleto" style="height:96px"></div>'.repeat(5) + '</div><div class="grade"><div class="esqueleto l8" style="height:340px"></div><div class="esqueleto l4" style="height:340px"></div></div>';
  await carregar();
  // se os dados mudarem (edição, importação), recarrega mantendo filtros e aba
  // na aba Importar só atualiza os dados em memória, para não apagar o resultado do assistente
  const recarregar = debounce(carregar, 60);
  const sair = dados.aoMudar(m => {
    if (m !== id && !def.usa?.includes(m)) return;
    if (est.aba === 'importar') dados.linhas(id).then(x => { L = x; }).catch(() => {});
    else recarregar();
  });
  return () => { sair(); descartar(raiz); };
}
