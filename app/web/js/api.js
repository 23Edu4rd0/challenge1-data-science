// Chamadas HTTP ao backend Go. Erros viram exceções com a mensagem do servidor.
async function req(url, opt = {}) {
  const r = await fetch(url, opt);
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
  urlExportar: m => `/api/m/${m}/exportar`,
  urlModelo: m => `/api/m/${m}/modelo`,
};
