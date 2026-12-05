// Chamadas HTTP ao backend Go. Erros viram exceções com a mensagem do servidor.
export const usuario = {
  nome: () => localStorage.getItem('usuario') || '',
  definir: n => localStorage.setItem('usuario', n.trim()),
};
const cabecalhos = (h = {}) => ({ ...h, 'X-Usuario': encodeURIComponent(usuario.nome()) });

async function req(url, opt = {}) {
  const r = await fetch(url, { ...opt, headers: cabecalhos(opt.headers) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(j.erro || `Erro ${r.status}`), { dados: j, status: r.status });
  return j;
}
const json = (metodo, corpo) => ({ method: metodo, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(corpo) });

export const api = {
  modulos: () => req('/api/modulos'),
  linhas: m => req(`/api/m/${m}/linhas`),
  criar: (m, reg) => req(`/api/m/${m}/linhas`, json('POST', reg)),
  atualizar: (m, id, reg) => req(`/api/m/${m}/linhas/${id}`, json('PUT', reg)),
  excluir: (m, ids) => req(`/api/m/${m}/excluir`, json('POST', { ids })),
  previa: (m, form) => req(`/api/m/${m}/previa`, { method: 'POST', body: form }),
  importar: (m, form) => req(`/api/m/${m}/importar`, { method: 'POST', body: form }),
  lotes: m => req(`/api/m/${m}/lotes`),
  excluirLote: (m, id) => req(`/api/m/${m}/lotes/${id}`, { method: 'DELETE' }),
  editarMassa: (m, ids, campo, valor) => req(`/api/m/${m}/editar-massa`, json('POST', { ids, campo, valor })),
  atividade: (filtro = {}) => req('/api/atividade?' + new URLSearchParams(Object.entries(filtro).filter(([, v]) => v != null && v !== ''))),
  versao: () => req('/api/versao'),
  backups: () => req('/api/backups'),
  criarBackup: () => req('/api/backups', { method: 'POST' }),
  urlBackup: () => '/api/backup',
  urlBackupSalvo: nome => `/api/backups/${encodeURIComponent(nome)}`,
  /** Exporta só os registros informados (o que está filtrado na tela) e dispara o download. */
  async exportarSelecao(m, ids, formato = 'xlsx') {
    const r = await fetch(`/api/m/${m}/exportar`, json('POST', { ids, formato }));
    if (!r.ok) throw new Error('Não foi possível exportar');
    const nome = /filename="([^"]+)"/.exec(r.headers.get('Content-Disposition') || '')?.[1] || `${m}.${formato}`;
    const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(await r.blob()), download: nome });
    document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  },
  urlExportar: (m, formato = 'csv') => `/api/m/${m}/exportar?formato=${formato}`,
  urlModelo: m => `/api/m/${m}/modelo`,
};
