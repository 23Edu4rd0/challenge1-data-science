// Formatação e pequenas funções puras usadas em todo o front-end.
const nf0 = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 0 });
const nf1 = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 1 });
const brl0 = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL', maximumFractionDigits: 0 });
const brl2 = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });

export const fmt = {
  n: v => v == null || Number.isNaN(v) ? '—' : nf0.format(v),
  n1: v => v == null || Number.isNaN(v) ? '—' : nf1.format(v),
  brl: v => v == null || Number.isNaN(v) ? '—' : brl0.format(v),
  brl2: v => v == null || Number.isNaN(v) ? '—' : brl2.format(v),
  // R$ 1,2 mi / R$ 340 mil — para eixos e cartões
  brlc(v) {
    if (v == null || Number.isNaN(v)) return '—';
    const a = Math.abs(v), sinal = v < 0 ? '−' : '';
    if (a >= 1e6) return sinal + 'R$ ' + nf1.format(a / 1e6) + ' mi';
    if (a >= 1e4) return sinal + 'R$ ' + nf0.format(a / 1e3) + ' mil';
    return sinal + brl0.format(a);
  },
  nc(v) { const a = Math.abs(v); return a >= 1e6 ? nf1.format(v / 1e6) + ' mi' : a >= 1e4 ? nf0.format(v / 1e3) + ' mil' : nf0.format(v); },
  pct: (v, casas = 0) => v == null || !Number.isFinite(v) ? '—' : (v * 100).toLocaleString('pt-BR', { maximumFractionDigits: casas, minimumFractionDigits: casas }) + '%',
  data: s => s ? s.slice(8, 10) + '/' + s.slice(5, 7) + '/' + s.slice(0, 4) : '—',
  dataHora: s => s ? s.slice(8, 10) + '/' + s.slice(5, 7) + '/' + s.slice(0, 4) + (s.length > 10 ? ' ' + s.slice(11, 16) : '') : '—',
  // 1,5 h / 45 min / 2,3 dias
  horas(h) {
    if (h == null || !Number.isFinite(h)) return '—';
    if (h < 1) return nf0.format(h * 60) + ' min';
    if (h < 48) return nf1.format(h) + ' h';
    return nf1.format(h / 24) + ' dias';
  },
  // 05/12 14:30 (ISO do servidor, em UTC) → hora local
  quando(iso) {
    if (!iso) return '—';
    const d = new Date(iso);
    return d.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit', year: d.getFullYear() === new Date().getFullYear() ? undefined : '2-digit' }) + ' ' + d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
  },
  mes(s) { const [a, m] = s.split('-'); return MESES[+m - 1] + '/' + a.slice(2); },
  mesLongo(s) { const [a, m] = s.split('-'); return MESES_LONGOS[+m - 1] + ' de ' + a; },
};
export const MESES = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];
const MESES_LONGOS = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];

export const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
export const normalizar = s => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

export const hojeISO = () => new Date().toISOString().slice(0, 10);
export function somaDias(iso, n) { const d = new Date(iso + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); }
export function somaMeses(iso, n) { const d = new Date(iso.slice(0, 7) + '-01T00:00:00Z'); d.setUTCMonth(d.getUTCMonth() + n); return d.toISOString().slice(0, 10); }
// "AAAA-MM-DD HH:MM" (sem fuso) → milissegundos, no horário local
export const msDe = s => s ? Date.parse(s.length > 10 ? s.replace(' ', 'T') : s + 'T00:00') : NaN;
export const difDias = (a, b) => Math.round((Date.parse(a) - Date.parse(b)) / 864e5);
// lista de meses "AAAA-MM" entre duas datas (inclusive)
export function meses(de, ate) {
  const out = []; let m = de.slice(0, 7); const fim = ate.slice(0, 7);
  while (m <= fim && out.length < 600) { out.push(m); m = somaMeses(m + '-01', 1).slice(0, 7); }
  return out;
}

// agrega: soma (ou conta, sem fn) por chave
export function agrupar(linhas, chave, valor) {
  const m = new Map();
  for (const r of linhas) {
    const k = typeof chave === 'function' ? chave(r) : r[chave];
    if (k == null || k === '') continue;
    m.set(k, (m.get(k) || 0) + (valor ? (typeof valor === 'function' ? valor(r) : r[valor]) || 0 : 1));
  }
  return m;
}
export const soma = (linhas, f) => linhas.reduce((s, r) => s + ((typeof f === 'function' ? f(r) : r[f]) || 0), 0);
export const ordenarDesc = m => [...m.entries()].sort((a, b) => b[1] - a[1]);

export function debounce(fn, ms = 200) { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; }

// cria elemento a partir de HTML
export function html(str) { const t = document.createElement('template'); t.innerHTML = str.trim(); return t.content.firstElementChild; }
export const $ = (s, el = document) => el.querySelector(s);
export const $$ = (s, el = document) => [...el.querySelectorAll(s)];
