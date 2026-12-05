// Ações sobre registros usadas em várias telas: editar (com histórico e duplicar), listas em janela
// e a descrição legível dos eventos do histórico de alterações.
import * as dados from './dados.js';
import { api } from './api.js';
import { PAINEIS } from './paineis/index.js';
import { abrirFormulario, avisar, criarTabela, formatarCampo, modal, selo, vazio } from './ui.js';
import { esc, fmt } from './util.js';
import { icone } from './icones.js';

export function colunasDoEsquema(id) {
  return dados.esquemaDe(id).campos.map(c => ({
    chave: c.chave, rotulo: c.rotulo.replace(/ \(R\$\)| \(Gbps\)/, ''), dir: ['moeda', 'numero', 'inteiro'].includes(c.tipo), html: r => formatarCampo(c, r[c.chave]),
  }));
}

/** Abre o formulário do registro (ou de um novo, com r = null ou só com valores iniciais). */
export async function editarRegistro(id, r) {
  const esq = dados.esquemaDe(id);
  const L = await dados.linhas(id).catch(() => []);
  abrirFormulario({
    modulo: esq, registro: r, sugestoes: dados.sugestoes(id, L),
    salvar: async reg => { await dados.salvar(id, r, reg); avisar(r?.id ? 'Alterações salvas' : 'Registro adicionado'); },
    excluir: async () => { const desfazer = await dados.excluir(id, [r]); avisar('Registro excluído', { acao: desfazer }); },
    historico: () => abrirHistorico(id, r),
    duplicar: () => { const copia = { ...dados.soCampos(id, r) }; editarRegistro(id, copia); },
  });
}

export function abrirLista(id, titulo, linhas, colunas) {
  const m = modal({ titulo: `${titulo} · ${fmt.n(linhas.length)}`, corpo: '<div></div>', classe: 'largo', rodape: null });
  criarTabela(m.corpo.firstChild, { colunas: colunas || PAINEIS[id]?.colunasLista?.() || colunasDoEsquema(id), linhas, porPagina: 15, aoClicar: r => editarRegistro(id, r), alturaMax: '60vh' });
}

const rotuloDe = (mod, chave) => dados.esquemaDe(mod)?.campos.find(c => c.chave === chave)?.rotulo || chave;
function valorDe(mod, chave, v) {
  const c = dados.esquemaDe(mod)?.campos.find(x => x.chave === chave);
  return c ? formatarCampo(c, v) : esc(v ?? '—');
}

/** Lista do que mudou num evento: "Status: Em andamento → Concluída". */
export function diferencas(e) {
  const antes = e.antes || {}, depois = e.depois || {};
  const chaves = [...new Set([...Object.keys(antes), ...Object.keys(depois)])];
  if (!chaves.length) return '';
  if (e.acao === 'criou' || e.acao === 'excluiu') {
    const v = e.acao === 'criou' ? depois : antes;
    return `<div class="dif">${chaves.filter(k => v[k] != null).slice(0, 8).map(k => `<span><b>${esc(rotuloDe(e.modulo, k))}:</b> ${valorDe(e.modulo, k, v[k])}</span>`).join('')}${chaves.length > 8 ? '<span class="sub">…</span>' : ''}</div>`;
  }
  return `<div class="dif">${chaves.map(k => `<span><b>${esc(rotuloDe(e.modulo, k))}:</b> ${valorDe(e.modulo, k, antes[k])} <span class="seta-dif">→</span> ${valorDe(e.modulo, k, depois[k])}</span>`).join('')}</div>`;
}

export function linhaDoTempo(eventos, { mostrarModulo = true } = {}) {
  if (!eventos.length) return vazio('Nenhuma alteração registrada ainda.', 'historico');
  return `<ol class="linha-tempo">${eventos.map(e => `<li>
    <span class="marca-t ${e.acao.replace(/ .*/, '')}"></span>
    <div><div class="cab-ev">${selo(e.acao)} <b>${esc(e.resumo || '')}</b>${mostrarModulo ? ` <span class="sub">em ${esc(dados.esquemaDe(e.modulo)?.nome || e.modulo)}</span>` : ''}</div>
    ${diferencas(e)}
    <div class="sub">${icone('usuario')} ${esc(e.usuario)} · ${fmt.quando(e.quando)}</div></div></li>`).join('')}</ol>`;
}

export async function abrirHistorico(id, r) {
  const m = modal({ titulo: `Histórico · ${dados.esquemaDe(id).nome}`, corpo: '<div class="esqueleto" style="height:120px"></div>', rodape: null, classe: 'medio' });
  try {
    const ev = await api.atividade({ modulo: id, registro: r.id, limite: 200 });
    m.corpo.innerHTML = `<p class="sub" style="margin-top:0">Registro <b>${esc(String(r.id))}</b> · ${fmt.n(ev.length)} alteração(ões). Registros vindos de importação mostram o lote no histórico da aba Importar.</p>${linhaDoTempo(ev, { mostrarModulo: false })}`;
  } catch (e) { m.corpo.innerHTML = vazio('Não foi possível carregar o histórico: ' + e.message, 'alerta'); }
}
