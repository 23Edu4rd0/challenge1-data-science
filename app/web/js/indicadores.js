// Catálogo de indicadores que podem ter meta (os nomes são os mesmos de internal/modulo/definicoes.go).
// Cada um sabe se calcular com os dados de todas as abas, para a empresa toda ou para uma regional.
import { fmt, soma, somaDias, somaMeses, hojeISO } from './util.js';
import { resumoMes, ultimoMes } from './paineis/clientes.js';
import { resumoAtendimento } from './paineis/chamados.js';
import { resumoOS } from './paineis/os.js';
import { basePorRegional, disponibilidade, mttr } from './paineis/rede.js';

const pct = v => v == null ? null : v * 100;
const fPct = (casas = 1) => v => v == null ? '—' : v.toLocaleString('pt-BR', { maximumFractionDigits: casas }) + '%';

function janela30() { const h = hojeISO(); return { de: somaDias(h, -29), ate: h }; }
const em30 = (ls, campo) => { const { de, ate } = janela30(); return ls.filter(r => { const d = r[campo]?.slice(0, 10); return d && d >= de && d <= ate; }); };
const daRegional = (ls, reg) => reg ? ls.filter(r => r.regional === reg) : ls;

/** [{nome, modulo, bom: 'maior'|'menor', formato, base: texto curto de como é medido, calc(D, regional)}] */
export const INDICADORES = [
  { nome: 'Clientes ativos', modulo: 'clientes', bom: 'maior', formato: fmt.n, base: 'último mês',
    calc: (D, g) => { const ls = daRegional(D.clientes, g), u = ultimoMes(ls); return u ? resumoMes(ls.filter(r => r.mes_ref === u)).base : null; } },
  { nome: 'Churn mensal (%)', modulo: 'clientes', bom: 'menor', formato: fPct(2), base: 'último mês',
    calc: (D, g) => { const ls = daRegional(D.clientes, g), u = ultimoMes(ls); return u ? pct(resumoMes(ls.filter(r => r.mes_ref === u)).churn) : null; } },
  { nome: 'Crescimento líquido (clientes/mês)', modulo: 'clientes', bom: 'maior', formato: fmt.n, base: 'último mês',
    calc: (D, g) => { const ls = daRegional(D.clientes, g), u = ultimoMes(ls); return u ? resumoMes(ls.filter(r => r.mes_ref === u)).liquido : null; } },
  { nome: 'ARPU (R$)', modulo: 'clientes', bom: 'maior', formato: fmt.brl2, base: 'último mês',
    calc: (D, g) => { const ls = daRegional(D.clientes, g), u = ultimoMes(ls); return u ? resumoMes(ls.filter(r => r.mes_ref === u)).arpu : null; } },
  { nome: 'Projetos B2B entregues no prazo (%)', modulo: 'b2b', bom: 'maior', formato: fPct(0), base: 'concluídos em 12 meses',
    calc: (D, g) => { const ini = somaMeses(hojeISO(), -11); const c = daRegional(D.b2b, g).filter(r => r.status === 'Concluída' && r.conclusao >= ini); return c.length ? pct(c.filter(r => r.no_prazo).length / c.length) : null; } },
  { nome: 'Ocupação da rede B2C (%)', modulo: 'b2c', bom: 'maior', formato: fPct(1), base: 'situação atual',
    calc: (D, g) => { const ls = daRegional(D.b2c, g), p = soma(ls, 'portas'); return p ? pct(soma(ls, 'ocupadas') / p) : null; } },
  { nome: 'SLA de atendimento cumprido (%)', modulo: 'chamados', bom: 'maior', formato: fPct(1), base: 'últimos 30 dias',
    calc: (D, g) => pct(resumoAtendimento(em30(daRegional(D.chamados, g), 'abertura')).sla) },
  { nome: 'Satisfação no atendimento (%)', modulo: 'chamados', bom: 'maior', formato: fPct(0), base: 'últimos 30 dias',
    calc: (D, g) => pct(resumoAtendimento(em30(daRegional(D.chamados, g), 'abertura')).csat) },
  { nome: 'Tempo médio de solução (h)', modulo: 'chamados', bom: 'menor', formato: v => v == null ? '—' : fmt.n1(v) + ' h', base: 'últimos 30 dias',
    calc: (D, g) => resumoAtendimento(em30(daRegional(D.chamados, g), 'abertura')).tma },
  { nome: 'Improdutividade de OS (%)', modulo: 'os', bom: 'menor', formato: fPct(1), base: 'últimos 30 dias',
    calc: (D, g) => pct(resumoOS(em30(daRegional(D.os, g), 'agendada')).improdutividade) },
  { nome: 'Disponibilidade da rede (%)', modulo: 'rede', bom: 'maior', formato: fPct(2), base: 'últimos 30 dias',
    calc: (D, g) => { const b = basePorRegional(D.clientes), base = g ? b[g] : Object.values(b).reduce((x, y) => x + y, 0); return pct(disponibilidade(em30(daRegional(D.rede, g), 'inicio'), base, 30 * 24)); } },
  { nome: 'MTTR da rede (h)', modulo: 'rede', bom: 'menor', formato: v => v == null ? '—' : fmt.n1(v) + ' h', base: 'últimos 30 dias',
    calc: (D, g) => mttr(em30(daRegional(D.rede, g), 'inicio')) },
  { nome: 'Margem financeira (%)', modulo: 'financeiro', bom: 'maior', formato: fPct(1), base: 'últimos 12 meses',
    calc: (D, g) => { const ini = somaMeses(hojeISO(), -11).slice(0, 7); const ls = daRegional(D.financeiro, g).filter(r => r.mes >= ini); const rec = soma(ls, 'receita'); return rec ? pct((rec - soma(ls, 'despesa')) / rec) : null; } },
  { nome: 'Postes regularizados (%)', modulo: 'postes', bom: 'maior', formato: fPct(0), base: 'situação atual',
    calc: (D, g) => { const ls = daRegional(D.postes, g), oc = soma(ls, 'ocupados'); return oc ? pct(Math.min(soma(ls, 'licenciados'), oc) / oc) : null; } },
  { nome: 'Saldos de estoque abaixo do mínimo', modulo: 'estoque', bom: 'menor', formato: fmt.n, base: 'situação atual',
    calc: (D, g) => daRegional(D.estoque, g).filter(r => r.nivel === 'Crítico').length },
];
export const indicador = nome => INDICADORES.find(i => i.nome === nome);
export const MODULOS_INDICADORES = [...new Set(INDICADORES.map(i => i.modulo))];

/** Avalia uma meta: {atual, situacao: 'Atingida'|'Em risco'|'Não atingida'|'Sem dados', progresso 0..1} */
export function avaliar(meta, D) {
  const ind = indicador(meta.indicador);
  if (!ind) return { atual: null, situacao: 'Sem dados', progresso: 0, ind: null };
  const atual = ind.calc(D, meta.regional || null);
  if (atual == null || meta.valor == null) return { atual, situacao: 'Sem dados', progresso: 0, ind };
  const alvo = meta.valor;
  const ok = ind.bom === 'maior' ? atual >= alvo : atual <= alvo;
  // "em risco": a menos de 10% da meta (ou 0,1 p.p. em percentuais muito altos, como disponibilidade)
  const folga = alvo > 99 ? 0.1 : Math.abs(alvo) * 0.1;
  const perto = ind.bom === 'maior' ? atual >= alvo - folga : atual <= alvo + folga;
  const progresso = ind.bom === 'maior' ? (alvo ? atual / alvo : 1) : (atual ? alvo / atual : 1);
  return { atual, situacao: ok ? 'Atingida' : perto ? 'Em risco' : 'Não atingida', progresso: Math.max(0, Math.min(1, progresso)), ind };
}
