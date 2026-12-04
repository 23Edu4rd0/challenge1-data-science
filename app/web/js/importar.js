// Assistente de importação: arquivo → conferir colunas → importar. Mais o histórico com "desfazer".
import { api } from './api.js';
import * as dados from './dados.js';
import { criarTabela, avisar, confirmar, vazio } from './ui.js';
import { esc, fmt, html, debounce, $, $$ } from './util.js';
import { icone } from './icones.js';

export function renderImportar(el, esq) {
  el.innerHTML = `<div class="grade">
    <section class="cartao l8"><div class="passos"></div><div data-etapa></div></section>
    <section class="cartao l4"><header><div><h3>Como funciona</h3></div></header>
      <ol style="margin:4px 0 12px;padding-left:18px;color:var(--t2);line-height:1.7">
        <li>Envie uma planilha <b>.xlsx</b>, <b>.csv</b> ou <b>.tsv</b> (até 50 MB).</li>
        <li>O sistema reconhece as colunas pelo nome, com ou sem acento. Confira e ajuste se precisar.</li>
        <li>Valores como <code>R$ 1.234,50</code>, <code>16/01/2025</code> e <code>concluido</code> são tratados automaticamente.</li>
        <li>Linhas com problema são mostradas com o motivo e ficam de fora; o resto entra de uma vez.</li>
        <li>Errou? Desfaça a importação no histórico abaixo.</li>
      </ol>
      <a class="btn" href="${api.urlModelo(esq.id)}">${icone('arquivo')}Baixar planilha modelo</a>
      <p class="sub" style="margin:14px 0 6px">Campos deste módulo (<span class="obrig" style="color:var(--critico)">*</span> obrigatórios):</p>
      <div style="display:flex;flex-wrap:wrap;gap:5px">${esq.campos.map(c => `<span class="selo ${c.obrigatorio ? 'azul' : 'neutro'}">${esc(c.rotulo)}${c.obrigatorio ? ' *' : ''}</span>`).join('')}</div>
    </section>
    <section class="cartao l12"><header><div><h3>Histórico de importações</h3><span class="sub">Desfazer remove todos os registros que vieram daquele arquivo</span></div></header><div data-lotes></div></section>
  </div>`;
  const etapa = $('[data-etapa]', el), passos = $('.passos', el);
  let arquivo = null, mapa = null, previa = null;

  const marcarPasso = n => passos.innerHTML = ['Arquivo', 'Conferir colunas', 'Pronto'].map((t, i) =>
    `<span class="passo ${i + 1 === n ? 'ativo' : i + 1 < n ? 'feito' : ''}"><i>${i + 1 < n ? '✓' : i + 1}</i>${t}</span>`).join('');

  function etapaArquivo() {
    marcarPasso(1);
    etapa.innerHTML = `<label class="soltar" tabindex="0">${icone('enviar')}<b>Arraste a planilha aqui ou clique para escolher</b><span>Excel (.xlsx), CSV ou TSV · até 50 MB</span>
      <input type="file" accept=".xlsx,.xlsm,.csv,.tsv,.txt" hidden></label>`;
    const zona = $('.soltar', etapa), inp = $('input', zona);
    inp.onchange = () => inp.files[0] && escolher(inp.files[0]);
    zona.onkeydown = e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); inp.click(); } };
    ['dragenter', 'dragover'].forEach(t => zona.addEventListener(t, e => { e.preventDefault(); zona.classList.add('sobre'); }));
    ['dragleave', 'drop'].forEach(t => zona.addEventListener(t, () => zona.classList.remove('sobre')));
    zona.addEventListener('drop', e => { e.preventDefault(); e.dataTransfer.files[0] && escolher(e.dataTransfer.files[0]); });
  }

  async function pedirPrevia() {
    const f = new FormData(); f.append('arquivo', arquivo); if (mapa) f.append('mapa', JSON.stringify(mapa));
    previa = await api.previa(esq.id, f); mapa = previa.mapa;
  }

  async function escolher(f) {
    arquivo = f; mapa = null;
    etapa.innerHTML = `<div class="vazio">${icone('relogio')}Lendo <b>${esc(f.name)}</b>…</div>`;
    try { await pedirPrevia(); etapaColunas(); }
    catch (e) { avisar(e.message, { erro: true }); etapaArquivo(); }
  }

  function etapaColunas() {
    marcarPasso(2);
    const cab = previa.cabecalho;
    const exemplo = i => i < 0 ? '' : previa.amostra.map(l => l[i]).filter(v => v != null && v !== '').slice(0, 2).join(' · ');
    etapa.innerHTML = `
      <div style="display:flex;gap:10px;align-items:center;flex-wrap:wrap"><span class="selo azul">${icone('arquivo')}${esc(arquivo.name)}</span>
        <span class="sub">${fmt.n(previa.total)} linhas · ${cab.length} colunas</span><button class="btn fantasma" data-trocar style="margin-left:auto">Trocar arquivo</button></div>
      <div class="resumo-previa"></div>
      <div class="tabela-envolta" style="--altura-max:380px"><table class="tabela mapeamento"><thead><tr><th>Campo do sistema</th><th>Coluna da planilha</th><th>Exemplo do que está escrito</th></tr></thead><tbody>
      ${esq.campos.map(c => `<tr><td><b>${esc(c.rotulo)}</b>${c.obrigatorio ? ' <span style="color:var(--critico)">*</span>' : ''}</td>
        <td><select class="campo" data-campo="${c.chave}"><option value="-1">— não importar —</option>${cab.map((h, i) => `<option value="${i}" ${mapa[c.chave] === i ? 'selected' : ''}>${esc(h || `(coluna ${i + 1})`)}</option>`).join('')}</select></td>
        <td class="exemplo" data-ex="${c.chave}">${esc(exemplo(mapa[c.chave]))}</td></tr>`).join('')}
      </tbody></table></div>
      <h4 style="margin:16px 0 8px">O que fazer com os dados que já existem?</h4>
      <div class="opcoes-modo">
        <label><input type="radio" name="modo" value="acrescentar" checked><span><b>Acrescentar</b><small>Mantém o que já existe e adiciona as linhas novas.</small></span></label>
        <label><input type="radio" name="modo" value="substituir"><span><b>Substituir tudo</b><small>Apaga os registros atuais deste módulo e fica só com esta planilha. Útil para relatórios que chegam completos todo dia.</small></span></label>
      </div>
      <div style="display:flex;gap:8px;justify-content:flex-end;margin-top:16px"><button class="btn" data-cancelar>Cancelar</button><button class="btn primario" data-importar>${icone('enviar')}Importar</button></div>`;
    $('[data-trocar]', etapa).onclick = $('[data-cancelar]', etapa).onclick = () => { arquivo = null; etapaArquivo(); };
    const atualizarResumo = () => {
      const r = $('.resumo-previa', etapa), b = $('[data-importar]', etapa);
      if (previa.problema) { r.innerHTML = `<span class="selo critico">${icone('alerta')}${esc(previa.problema)}</span>`; b.disabled = true; return; }
      r.innerHTML = `<span class="selo bom">${fmt.n(previa.validas)} linhas prontas</span>
        ${previa.rejeitadas ? `<span class="selo critico">${fmt.n(previa.rejeitadas)} com problema (ficarão de fora)</span>` : '<span class="selo bom">nenhum problema encontrado</span>'}
        ${previa.erros?.length ? `<pre class="erros-lista" style="width:100%">${previa.erros.map(esc).join('\n')}${previa.rejeitadas > previa.erros.length ? '\n…' : ''}</pre>` : ''}`;
      b.disabled = !previa.validas;
      b.innerHTML = `${icone('enviar')}Importar ${fmt.n(previa.validas)} linhas`;
    };
    atualizarResumo();
    const revalidar = debounce(async () => {
      try { await pedirPrevia(); atualizarResumo(); } catch (e) { avisar(e.message, { erro: true }); }
    }, 250);
    $$('[data-campo]', etapa).forEach(s => s.onchange = () => {
      mapa[s.dataset.campo] = +s.value;
      $(`[data-ex="${s.dataset.campo}"]`, etapa).textContent = exemplo(+s.value);
      $('.resumo-previa', etapa).innerHTML = '<span class="selo neutro">Verificando…</span>';
      revalidar();
    });
    $('[data-importar]', etapa).onclick = async e => {
      const modo = $('[name=modo]:checked', etapa).value;
      if (modo === 'substituir' && !await confirmar('Substituir todos os dados?', `Os registros atuais de <b>${esc(esq.nome)}</b> serão apagados e trocados pelos ${fmt.n(previa.validas)} da planilha.`, { rotulo: 'Substituir' })) return;
      e.currentTarget.classList.add('carregando');
      const f = new FormData(); f.append('arquivo', arquivo); f.append('mapa', JSON.stringify(mapa)); f.append('modo', modo);
      try {
        const r = await api.importar(esq.id, f);
        dados.invalidar(esq.id);
        etapaPronto(r);
        carregarLotes();
      } catch (err) { avisar(err.message, { erro: true }); e.currentTarget?.classList.remove('carregando'); }
    };
  }

  function etapaPronto(r) {
    marcarPasso(3);
    etapa.innerHTML = `<div class="vazio" style="color:var(--t1)">${icone('ok')}<h3 style="margin:4px 0">${fmt.n(r.importadas)} registros importados</h3>
      ${r.rejeitadas ? `<p class="sub">${fmt.n(r.rejeitadas)} linhas ficaram de fora por problemas.</p>` : '<p class="sub">Todas as linhas foram aproveitadas.</p>'}
      <div style="display:flex;gap:8px;justify-content:center;margin-top:12px"><button class="btn" data-outro>Importar outro arquivo</button><button class="btn primario" data-ver>${icone('grafico')}Ver no painel</button></div></div>`;
    $('[data-outro]', etapa).onclick = etapaArquivo;
    $('[data-ver]', etapa).onclick = () => document.querySelector('[data-aba=painel]')?.click();
  }

  async function carregarLotes() {
    const alvo = $('[data-lotes]', el);
    try {
      const lotes = await api.lotes(esq.id);
      if (!lotes.length) { alvo.innerHTML = vazio('Nenhuma importação ainda.', 'arquivo'); return; }
      criarTabela(alvo, {
        porPagina: 10, linhas: lotes,
        colunas: [
          { chave: 'arquivo', rotulo: 'Arquivo', html: l => `${icone('arquivo')} ${esc(l.arquivo)}` },
          { chave: 'criado_em', rotulo: 'Quando', html: l => new Date(l.criado_em).toLocaleString('pt-BR') },
          { chave: 'linhas', rotulo: 'Importadas', dir: true, html: l => fmt.n(l.linhas) },
          { chave: 'restantes', rotulo: 'Ainda no banco', dir: true, html: l => fmt.n(l.restantes) },
          { chave: 'rejeitadas', rotulo: 'Rejeitadas', dir: true, html: l => l.rejeitadas ? `<span style="color:var(--critico)">${fmt.n(l.rejeitadas)}</span>` : '0' },
          { chave: 'acao', rotulo: '', html: l => `<button class="btn perigo" data-desfazer="${l.id}">${icone('desfazer')}Desfazer</button>` },
        ],
      });
      alvo.onclick = async e => {
        const b = e.target.closest('[data-desfazer]'); if (!b) return;
        const l = lotes.find(x => x.id === +b.dataset.desfazer);
        if (!await confirmar('Desfazer importação?', `Os ${fmt.n(l.restantes)} registros que vieram de <b>${esc(l.arquivo)}</b> serão apagados.`, { rotulo: 'Desfazer importação' })) return;
        await api.excluirLote(esq.id, l.id); dados.invalidar(esq.id); avisar('Importação desfeita'); carregarLotes();
      };
    } catch (e) { alvo.innerHTML = vazio(e.message, 'alerta'); }
  }

  etapaArquivo();
  carregarLotes();
}
