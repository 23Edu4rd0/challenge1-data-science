// Cache dos registros de cada módulo, já com os campos calculados (derivar) de cada painel.
// Qualquer alteração passa por aqui e avisa as telas abertas para se redesenharem.
import { api } from './api.js';
import { PAINEIS } from './paineis/index.js';
import { hojeISO } from './util.js';

let esquema = [];
const cache = new Map();
const ouvintes = new Set();

export async function carregarEsquema() { esquema = await api.modulos(); return esquema; }
export const esquemaDe = id => esquema.find(m => m.id === id);
export const modulos = () => esquema;

export function linhas(id) {
  if (!cache.has(id)) {
    const p = api.linhas(id).then(({ colunas, linhas }) => {
      const hoje = hojeISO(), derivar = PAINEIS[id]?.derivar;
      return linhas.map(l => {
        const o = {};
        for (let i = 0; i < colunas.length; i++) o[colunas[i]] = l[i];
        derivar?.(o, hoje);
        return o;
      });
    });
    p.catch(() => cache.delete(id));
    cache.set(id, p);
  }
  return cache.get(id);
}

export function invalidar(id) { cache.delete(id); for (const f of ouvintes) f(id); }
export function aoMudar(f) { ouvintes.add(f); return () => ouvintes.delete(f); }

/** Só os campos do esquema (tira id e calculados) — para enviar ao servidor. */
export function soCampos(id, r) {
  const o = {};
  for (const c of esquemaDe(id).campos) o[c.chave] = r[c.chave] ?? '';
  return o;
}

export async function salvar(id, registro, dados) {
  if (registro?.id) await api.atualizar(id, registro.id, dados); else await api.criar(id, dados);
  invalidar(id);
}

/** Exclui e devolve uma função que desfaz (recriando os registros). */
export async function excluir(id, regs) {
  await api.excluir(id, regs.map(r => r.id));
  invalidar(id);
  return async () => {
    for (let i = 0; i < regs.length; i += 20) await Promise.all(regs.slice(i, i + 20).map(r => api.criar(id, soCampos(id, r))));
    invalidar(id);
  };
}

/** Valores já usados nos campos de texto, para autocompletar no formulário. */
export function sugestoes(id, ls) {
  const out = {};
  for (const c of esquemaDe(id).campos) if (c.tipo === 'texto') out[c.chave] = [...new Set(ls.map(r => r[c.chave]).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'pt-BR'));
  return out;
}
