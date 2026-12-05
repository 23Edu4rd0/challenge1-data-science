// Gestão de dados: ciclo de vida das informações — atualização de cada aba, qualidade, histórico de alterações e cópias de segurança.
import * as dados from './dados.js';
import { api } from './api.js';
import { PAINEIS } from './paineis/index.js';
import { verificar } from './qualidade.js';
import { abrirLista, linhaDoTempo } from './registro.js';
import { avisar, criarTabela, selo, vazio } from './ui.js';
import { esc, fmt, debounce, $, $$ } from './util.js';
import { icone } from './icones.js';

let aba = 'visao';
const ABAS = [['visao', 'Visão geral', 'gestao'], ['qualidade', 'Qualidade', 'escudo'], ['atividade', 'Histórico', 'historico'], ['backup', 'Cópias de segurança', 'baixar']];

const idade = iso => iso ? (Date.now() - Date.parse(iso)) / 864e5 : null;
function textoIdade(d) {
  if (d == null) return '—';
  if (d < 1 / 24) return 'agora há pouco';
  if (d < 1) return `há ${Math.round(d * 24)} h`;
  return `há ${Math.round(d)} dia${Math.round(d) > 1 ? 's' : ''}`;
}

export async function paginaGestao(raiz, definirTitulo, navegar) {
  definirTitulo('Gestão de dados', 'Atualização, qualidade, histórico e cópias de segurança de todas as abas');
  raiz.innerHTML = `<div class="cab-modulo"><div class="segmentado">${ABAS.map(([k, t, ic]) => `<button data-aba="${k}">${icone(ic)}${t}</button>`).join('')}</div></div><div data-corpo></div>`;
  const corpo = $('[data-corpo]', raiz);
  const ids = Object.keys(PAINEIS);
  let D = {}, Q = {};

  async function carregar() {
    D = Object.fromEntries(await Promise.all(ids.map(async id => [id, await dados.linhas(id).catch(() => [])])));
    Q = Object.fromEntries(ids.map(id => [id, verificar(id, D[id], dados.esquemaDe(id))]));
  }

  async function desenhar() {
    $$('[data-aba]', raiz).forEach(b => b.classList.toggle('ativo', b.dataset.aba === aba));
    corpo.innerHTML = '<div class="esqueleto" style="height:300px"></div>';
    if (aba === 'atividade') return desenharAtividade();
    if (aba === 'backup') return desenharBackup();
    await carregar();
    aba === 'visao' ? desenharVisao() : desenharQualidade();
  }
  $$('[data-aba]', raiz).forEach(b => b.onclick = () => { aba = b.dataset.aba; desenhar(); });

  // ---------- visão geral ----------
  async function desenharVisao() {
    const lotes = Object.fromEntries(await Promise.all(ids.map(async id => [id, await api.lotes(id).catch(() => [])])));
    const linhas = ids.map(id => {
      const L = D[id], ult = L.reduce((m, r) => (r.atualizado_em > m ? r.atualizado_em : m), '');
      const imp = lotes[id].filter(l => l.arquivo !== 'demonstração');
      return { id, nome: dados.esquemaDe(id).nome, registros: L.length, ultima: ult, dias: idade(ult), importacoes: imp.length, ultimaImp: imp[0]?.criado_em, nota: Q[id].nota, problemas: Q[id].comProblema.size };
    });
    const total = linhas.reduce((s, x) => s + x.registros, 0), probl = linhas.reduce((s, x) => s + x.problemas, 0);
    const velhas = linhas.filter(x => x.dias > 30);
    corpo.innerHTML = `<div class="kpis">
        <div class="kpi" style="--cor:var(--azul)"><span class="rot">Registros</span><span class="val">${fmt.n(total)}</span><span class="det">em ${ids.length} abas</span></div>
        <div class="kpi ${probl ? 'atencao' : 'bom'}" style="--cor:var(--amarelo)"><span class="rot">Com problema</span><span class="val">${fmt.n(probl)}</span><span class="det">${fmt.pct(1 - probl / (total || 1), 1)} dos registros estão ok</span></div>
        <div class="kpi ${velhas.length ? 'atencao' : 'bom'}" style="--cor:var(--lilas)"><span class="rot">Abas paradas</span><span class="val">${fmt.n(velhas.length)}</span><span class="det">sem alteração há mais de 30 dias</span></div>
        <div class="kpi" style="--cor:var(--verde)"><span class="rot">Importações</span><span class="val">${fmt.n(linhas.reduce((s, x) => s + x.importacoes, 0))}</span><span class="det">planilhas carregadas (fora a demonstração)</span></div>
      </div>
      <section class="cartao"><header><div><h3>Vida dos dados por aba</h3><span class="sub">Clique numa aba para abri-la · a nota de qualidade é a parte dos registros sem nenhum problema</span></div></header><div data-t></div></section>`;
    criarTabela($('[data-t]', corpo), {
      linhas, porPagina: 20, aoClicar: r => navegar(r.id),
      colunas: [
        { chave: 'nome', rotulo: 'Aba', html: r => `<span class="nome-aba">${icone(r.id)}<b>${esc(r.nome)}</b></span>` },
        { chave: 'registros', rotulo: 'Registros', dir: true, html: r => fmt.n(r.registros) },
        { chave: 'dias', rotulo: 'Última alteração', valor: r => r.dias ?? 1e9, html: r => r.ultima ? `${selo(textoIdade(r.dias), r.dias > 30 ? 'atencao' : r.dias > 7 ? 'neutro' : 'bom')} <span class="sub">${fmt.quando(r.ultima)}</span>` : '<span class="sub">sem dados</span>' },
        { chave: 'importacoes', rotulo: 'Importações', dir: true, html: r => r.importacoes ? `${fmt.n(r.importacoes)} <span class="sub">· última ${fmt.quando(r.ultimaImp)}</span>` : '<span class="sub">nenhuma</span>' },
        { chave: 'nota', rotulo: 'Qualidade', dir: true, html: r => `<span class="nota-q"><i style="width:${(r.nota * 100).toFixed(0)}%;background:var(--${r.nota >= .98 ? 'verde' : r.nota >= .9 ? 'amarelo' : 'vermelho'})"></i></span>${fmt.pct(r.nota, 1)}` },
        { chave: 'problemas', rotulo: 'Com problema', dir: true, html: r => r.problemas ? selo(fmt.n(r.problemas), 'atencao') : selo('0', 'bom') },
      ],
    });
  }

  // ---------- qualidade ----------
  function desenharQualidade() {
    const cards = ids.map(id => ({ id, q: Q[id] })).sort((a, b) => a.q.nota - b.q.nota);
    corpo.innerHTML = `<p class="sub" style="margin:0 0 12px">Regras verificadas: campos obrigatórios, registros duplicados, dados desatualizados e incoerências de cada área (ex.: concluído sem data, mais licenças que postes). Clique num problema para ver e corrigir os registros.</p>
      <div class="grade">${cards.map(({ id, q }) => `<section class="cartao l4 qual-cartao">
        <header><div><h3><span class="nome-aba">${icone(id)}${esc(dados.esquemaDe(id).nome)}</span></h3><span class="sub">${fmt.n(D[id].length)} registros</span></div>
        <span class="nota-grande ${q.nota >= .98 ? 'bom' : q.nota >= .9 ? 'atencao' : 'critico'}">${fmt.pct(q.nota, 1)}</span></header>
        ${q.problemas.length ? `<ul class="problemas">${q.problemas.map((p, i) => `<li><button data-mod="${id}" data-p="${i}">${selo(fmt.n(p.linhas.length), p.tom)}<span>${esc(p.nome)}</span>${icone('seta', 'sub')}</button></li>`).join('')}</ul>`
        : `<div class="tudo-ok">${icone('ok')}Nenhum problema encontrado</div>`}</section>`).join('')}</div>`;
    corpo.onclick = e => {
      const b = e.target.closest('[data-p]'); if (!b) return;
      const p = Q[b.dataset.mod].problemas[+b.dataset.p];
      abrirLista(b.dataset.mod, `${dados.esquemaDe(b.dataset.mod).nome} · ${p.nome}`, p.linhas);
    };
  }

  // ---------- histórico ----------
  async function desenharAtividade() {
    const filtro = { modulo: '', usuario: '' };
    corpo.innerHTML = `<section class="cartao"><header><div><h3>Histórico de alterações</h3><span class="sub">Quem criou, editou, excluiu ou importou o quê — o mais recente primeiro</span></div>
      <div class="acoes"><select class="campo" data-f="modulo"><option value="">Todas as abas</option>${ids.map(id => `<option value="${id}">${esc(dados.esquemaDe(id).nome)}</option>`).join('')}</select>
      <input class="campo" data-f="usuario" placeholder="Pessoa (nome exato)" style="width:180px"></div></header>
      <div data-lista></div><div style="text-align:center;margin-top:8px"><button class="btn" data-mais hidden>Carregar mais</button></div></section>`;
    const lista = $('[data-lista]', corpo), mais = $('[data-mais]', corpo);
    let eventos = [];
    const buscar = async (continuar) => {
      const antes = continuar && eventos.length ? eventos.at(-1).id : '';
      const ev = await api.atividade({ ...filtro, antes, limite: 60 });
      eventos = continuar ? [...eventos, ...ev] : ev;
      lista.innerHTML = linhaDoTempo(eventos);
      mais.hidden = ev.length < 60;
    };
    $$('[data-f]', corpo).forEach(el => el.onchange = () => { filtro[el.dataset.f] = el.value.trim(); buscar(false); });
    mais.onclick = () => buscar(true);
    try { await buscar(false); } catch (e) { lista.innerHTML = vazio('Não foi possível carregar: ' + e.message, 'alerta'); }
  }

  // ---------- cópias de segurança ----------
  async function desenharBackup() {
    let info;
    try { info = await api.backups(); } catch (e) { corpo.innerHTML = `<div class="cartao">${vazio('Não foi possível consultar: ' + e.message, 'alerta')}</div>`; return; }
    const tam = b => b > 1048576 ? fmt.n1(b / 1048576) + ' MB' : fmt.n(b / 1024) + ' KB';
    corpo.innerHTML = `<div class="grade">
      <section class="cartao l5"><header><div><h3>Baixar uma cópia agora</h3><span class="sub">Arquivo único com todos os dados e o histórico</span></div></header>
        <p class="sub" style="margin-top:0">A cópia é gerada sem parar o sistema. Para restaurar, basta iniciar o painel apontando para o arquivo: <code>painel -db copia.db</code>.</p>
        <div style="display:flex;gap:8px;flex-wrap:wrap"><a class="btn primario" href="${api.urlBackup()}">${icone('baixar')}Baixar cópia</a>
        ${info.ativo ? `<button class="btn" data-gravar>${icone('mais')}Gravar cópia no servidor</button>` : ''}</div></section>
      <section class="cartao l7"><header><div><h3>Cópias automáticas</h3><span class="sub">${info.ativo ? `Pasta <code>${esc(info.pasta)}</code> no servidor · mantém as ${fmt.n(info.manter)} mais recentes` : 'Desligadas (inicie com a opção -backups para ativar)'}</span></div></header>
        <div data-t></div></section></div>`;
    if (info.ativo) {
      criarTabela($('[data-t]', corpo), {
        linhas: info.copias.map(c => ({ id: c.nome, ...c })), porPagina: 10, vazio: 'Nenhuma cópia gravada ainda.',
        colunas: [
          { chave: 'nome', rotulo: 'Arquivo', html: r => `<code>${esc(r.nome)}</code>` },
          { chave: 'criado', rotulo: 'Gravada', html: r => fmt.quando(r.criado) },
          { chave: 'tamanho', rotulo: 'Tamanho', dir: true, html: r => tam(r.tamanho) },
          { chave: 'baixar', rotulo: '', html: r => `<a class="btn pequeno" href="${api.urlBackupSalvo(r.nome)}">${icone('baixar')}Baixar</a>` },
        ],
      });
      $('[data-gravar]', corpo).onclick = async () => {
        try { const c = await api.criarBackup(); avisar(`Cópia gravada: ${c.nome}`); desenharBackup(); } catch (e) { avisar(e.message, { erro: true }); }
      };
    }
  }

  await desenhar();
  const sair = dados.aoMudar(debounce(() => { if (aba === 'visao' || aba === 'qualidade') desenhar(); }, 80));
  return () => sair();
}
