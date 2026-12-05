// Regras de qualidade dos dados: campos obrigatórios vazios, duplicados, dados velhos e incoerências de cada aba.
import { hojeISO, difDias, msDe } from './util.js';

const vazio = v => v == null || v === '';

// regras específicas: [{nome, tom, teste(r) → true quando há problema}], chave única e validade (dados velhos)
export const REGRAS = {
  b2b: {
    chave: ['codigo'],
    regras: [
      { nome: 'Concluído sem data de conclusão', tom: 'critico', teste: r => r.status === 'Concluída' && !r.conclusao },
      { nome: 'Conclusão antes da abertura', tom: 'critico', teste: r => r.conclusao && r.abertura && r.conclusao < r.abertura },
      { nome: 'Prazo antes da abertura', tom: 'atencao', teste: r => r.prazo && r.abertura && r.prazo < r.abertura },
      { nome: 'Em aberto sem equipe definida', tom: 'atencao', teste: r => r.aberto && !r.equipe },
    ],
  },
  b2c: {
    chave: ['cto'],
    validade: { campo: 'data', dias: 30, texto: 'Leitura de ocupação com mais de 30 dias' },
    regras: [
      { nome: 'Mais portas ocupadas que o total', tom: 'critico', teste: r => r.ocupadas > r.portas },
      { nome: 'Sem coordenadas (não aparece no mapa)', tom: 'atencao', teste: r => vazio(r.lat) || vazio(r.lon) },
    ],
  },
  estoque: {
    chave: ['item', 'regional'],
    regras: [
      { nome: 'Item sem custo unitário', tom: 'atencao', teste: r => vazio(r.custo) },
      { nome: 'Saldo negativo', tom: 'critico', teste: r => r.saldo < 0 },
    ],
  },
  financeiro: {
    regras: [
      { nome: 'Lançamento com valor zero ou negativo', tom: 'critico', teste: r => !(r.valor > 0) },
      { nome: 'Pendente sem vencimento', tom: 'atencao', teste: r => r.situacao === 'Pendente' && !r.vencimento },
    ],
  },
  postes: {
    chave: ['cidade', 'rede', 'concessionaria'],
    validade: { campo: 'atualizacao', dias: 90, texto: 'Levantamento com mais de 90 dias' },
    regras: [{ nome: 'Mais postes licenciados que ocupados', tom: 'critico', teste: r => r.licenciados > r.ocupados }],
  },
  swap: {
    chave: ['codigo'],
    regras: [
      { nome: 'Término antes da celebração', tom: 'critico', teste: r => r.termino && r.celebracao && r.termino < r.celebracao },
      { nome: 'Ativo com contrato vencido', tom: 'atencao', teste: r => r.status === 'Ativo' && r.termino && r.termino < hojeISO() },
    ],
  },
  clientes: {
    chave: ['mes', 'regional', 'plano'],
    regras: [
      { nome: 'Motivos somam mais que os cancelamentos', tom: 'critico', teste: r => (r.canc_preco || 0) + (r.canc_qualidade || 0) + (r.canc_mudanca || 0) + (r.canc_concorrencia || 0) > (r.cancelamentos || 0) },
      { nome: 'Mês informado fora do 1º dia', tom: 'atencao', teste: r => r.mes && r.mes.slice(8, 10) !== '01' },
    ],
  },
  chamados: {
    chave: ['protocolo'],
    regras: [
      { nome: 'Fechamento antes da abertura', tom: 'critico', teste: r => r.fechamento && msDe(r.fechamento) < msDe(r.abertura) },
      { nome: 'Resolvido sem data de fechamento', tom: 'critico', teste: r => r.status === 'Resolvido' && !r.fechamento },
      { nome: 'Nota fora da escala de 1 a 5', tom: 'critico', teste: r => r.nota != null && (r.nota < 1 || r.nota > 5) },
      { nome: 'Em aberto há mais de 7 dias', tom: 'atencao', teste: r => r.aberto && r.horas > 24 * 7 },
    ],
  },
  os: {
    chave: ['numero'],
    regras: [
      { nome: 'Concluída sem data de execução', tom: 'critico', teste: r => r.status === 'Concluída' && !r.executada },
      { nome: 'Improdutiva sem motivo', tom: 'atencao', teste: r => r.status === 'Improdutiva' && !r.motivo },
      { nome: 'Agendada para data que já passou', tom: 'atencao', teste: r => r.atrasada },
    ],
  },
  rede: {
    chave: ['codigo'],
    regras: [
      { nome: 'Resolvido sem horário de normalização', tom: 'critico', teste: r => r.status === 'Resolvido' && !r.fim },
      { nome: 'Normalização antes do início', tom: 'critico', teste: r => r.fim && msDe(r.fim) < msDe(r.inicio) },
      { nome: 'Em andamento há mais de 48 horas', tom: 'atencao', teste: r => r.ativo && r.duracao_h > 48 },
    ],
  },
  metas: { chave: ['indicador', 'regional'] },
};

/** Verifica um módulo. Devolve {problemas: [{nome, tom, linhas}], comProblema: Set(id), nota 0..1} */
export function verificar(id, L, esquema) {
  const cfg = REGRAS[id] || {};
  const problemas = [];
  for (const c of esquema.campos.filter(c => c.obrigatorio)) {
    const ls = L.filter(r => vazio(r[c.chave]));
    if (ls.length) problemas.push({ nome: `${c.rotulo} vazio (obrigatório)`, tom: 'critico', linhas: ls });
  }
  if (cfg.chave) {
    const grupos = new Map();
    for (const r of L) {
      const k = cfg.chave.map(c => String(r[c] ?? '').trim().toLowerCase()).join('|');
      if (!k.replace(/\|/g, '')) continue;
      grupos.set(k, [...(grupos.get(k) || []), r]);
    }
    const dup = [...grupos.values()].filter(g => g.length > 1).flat();
    const rot = cfg.chave.map(c => esquema.campos.find(x => x.chave === c)?.rotulo || c).join(' + ');
    if (dup.length) problemas.push({ nome: `Duplicados (mesmo ${rot})`, tom: 'critico', linhas: dup });
  }
  if (cfg.validade) {
    const h = hojeISO(), { campo, dias, texto } = cfg.validade;
    const ls = L.filter(r => r[campo] && difDias(h, r[campo]) > dias);
    if (ls.length) problemas.push({ nome: texto, tom: 'atencao', linhas: ls });
  }
  for (const rg of cfg.regras || []) {
    const ls = L.filter(r => { try { return rg.teste(r); } catch { return false; } });
    if (ls.length) problemas.push({ nome: rg.nome, tom: rg.tom, linhas: ls });
  }
  const comProblema = new Set(problemas.flatMap(p => p.linhas.map(r => r.id)));
  return { problemas, comProblema, nota: L.length ? 1 - comProblema.size / L.length : 1 };
}
