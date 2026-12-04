// Peças reutilizadas pelos painéis.
import { agrupar, esc, fmt } from '../util.js';
import { selo } from '../ui.js';

/** Categorias e valores na ordem dada (ou do maior para o menor). */
export function porCategoria(L, campo, { ordem, valor, limite } = {}) {
  const m = agrupar(L, campo, valor);
  let cats = ordem ? ordem.filter(k => m.has(k)).concat([...m.keys()].filter(k => !ordem.includes(k))) : [...m.entries()].sort((a, b) => b[1] - a[1]).map(e => e[0]);
  if (limite) cats = cats.slice(0, limite);
  return { cats, vals: cats.map(k => m.get(k) || 0), mapa: m };
}

/** Série mensal: meses "AAAA-MM" → valor. */
export function porMes(L, campoData, meses, valor) {
  const m = agrupar(L.filter(r => r[campoData]), r => r[campoData].slice(0, 7), valor);
  return meses.map(k => m.get(k) || 0);
}

export const media = xs => xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null;

/** Coluna pronta para criarTabela. */
export const col = (chave, rotulo, htmlFn, extra = {}) => ({ chave, rotulo, html: htmlFn || (r => esc(r[chave] ?? '—')), ...extra });
export const colSelo = (chave, rotulo) => col(chave, rotulo, r => selo(r[chave]));
export const colData = (chave, rotulo) => col(chave, rotulo, r => fmt.data(r[chave]));
export const colN = (chave, rotulo, f = fmt.n) => col(chave, rotulo, r => f(r[chave]), { dir: true });

export function diasTexto(d) {
  if (d == null) return '';
  if (d === 0) return 'hoje';
  return d > 0 ? `em ${d} dia${d > 1 ? 's' : ''}` : `há ${-d} dia${d < -1 ? 's' : ''}`;
}
