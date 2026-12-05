// Gráficos ECharts com o tema do sistema. Toda criação passa por montar(), que cuida de
// tema claro/escuro, redimensionamento e clique (usado para filtrar a tela).
import { fmt } from './util.js';

export function cores() {
  const s = getComputedStyle(document.documentElement), v = n => s.getPropertyValue(n).trim();
  return {
    azul: v('--azul'), laranja: v('--laranja'), verde: v('--verde'), lilas: v('--lilas'), amarelo: v('--amarelo'),
    vermelho: v('--vermelho'), ciano: v('--ciano'), rosa: v('--rosa'), t1: v('--t1'), t2: v('--t2'), t3: v('--t3'),
    borda: v('--borda-forte'), superficie: v('--superficie'), superficie3: v('--superficie-3'),
    bom: v('--verde'), atencao: v('--amarelo'), critico: v('--vermelho'),
  };
}
export const paleta = c => [c.azul, c.laranja, c.verde, c.lilas, c.amarelo, c.ciano, c.rosa, c.vermelho, '#5b6b85', '#8d9440'];

const observador = new ResizeObserver(ents => ents.forEach(e => echarts.getInstanceByDom(e.target)?.resize()));

function base(o, c) {
  const tt = { backgroundColor: c.superficie, borderColor: c.borda, borderWidth: 1, textStyle: { color: c.t1, fontSize: 12.5 }, extraCssText: 'border-radius:10px;box-shadow:0 8px 24px #0003', confine: true };
  return {
    animationDuration: 450, animationDurationUpdate: 300,
    textStyle: { fontFamily: getComputedStyle(document.body).fontFamily, color: c.t2 },
    grid: { left: 6, right: 14, top: 26, bottom: 4, containLabel: true },
    ...o,
    tooltip: o.tooltip === false ? undefined : { ...tt, ...(o.tooltip || {}) },
  };
}

export function eixoCat(c, dados, extra = {}) {
  return { type: 'category', data: dados, axisLine: { lineStyle: { color: c.borda } }, axisTick: { show: false }, axisLabel: { color: c.t3, hideOverlap: true }, ...extra };
}
export function eixoVal(c, formatador, extra = {}) {
  return { type: 'value', splitLine: { lineStyle: { color: c.borda, type: 'dashed', opacity: .7 } }, axisLabel: { color: c.t3, formatter: formatador }, ...extra };
}

/** Monta (ou atualiza) um gráfico. aoClicar recebe {nome, serie, dados}. */
export function montar(el, construir, aoClicar) {
  const c = cores();
  const ch = echarts.getInstanceByDom(el) || echarts.init(el);
  if (!el.dataset.observado) { observador.observe(el); el.dataset.observado = 1; }
  ch.setOption(base(construir(c), c), true);
  ch.off('click');
  if (aoClicar) ch.on('click', p => aoClicar({ nome: p.name, serie: p.seriesName, dados: p.data, indice: p.dataIndex }));
  return ch;
}
export function descartar(raiz) {
  raiz.querySelectorAll('.grafico').forEach(el => { observador.unobserve(el); echarts.getInstanceByDom(el)?.dispose(); });
}

// ---------- construtores prontos ----------

/** Barras (verticais ou horizontais), simples, agrupadas ou empilhadas; aceita série de linha. */
export function barras({ cats, series, horizontal = false, formato = fmt.n, legenda, selecionado, rotulos, eixoDir, max, escala }) {
  return c => {
    const pal = paleta(c);
    const ec = eixoCat(c, cats, horizontal ? { inverse: true, axisLabel: { color: c.t2, width: 130, overflow: 'truncate' } } : {});
    const ev = eixoVal(c, v => formato(v), { ...(max != null ? { max } : {}), ...(escala ? { scale: true } : {}), ...(formato === fmt.n ? { minInterval: 1 } : {}) }); // contagens: só inteiros no eixo
    const mostrarLegenda = legenda ?? series.length > 1;
    return {
      legend: mostrarLegenda ? { top: 0, right: 0, icon: 'roundRect', itemWidth: 10, itemHeight: 10, textStyle: { color: c.t2 } } : undefined,
      grid: { left: 6, right: horizontal ? 54 : 14, top: mostrarLegenda ? 30 : 14, bottom: 4, containLabel: true },
      tooltip: { trigger: 'axis', axisPointer: { type: 'shadow', shadowStyle: { color: 'rgba(128,128,128,.1)' } }, valueFormatter: v => formato(v) },
      xAxis: horizontal ? ev : ec,
      yAxis: horizontal ? ec : (eixoDir ? [ev, eixoVal(c, eixoDir.formato, { splitLine: { show: false } })] : ev),
      series: series.map((s, i) => {
        const cor = s.cor ? (c[s.cor] || s.cor) : pal[i % pal.length];
        const linha = s.tipo === 'line';
        return {
          name: s.nome, type: linha ? 'line' : 'bar', stack: s.pilha, yAxisIndex: s.eixo || 0,
          smooth: linha ? .3 : undefined, symbol: linha ? 'circle' : undefined, symbolSize: 6, showSymbol: linha && cats.length < 20,
          barMaxWidth: horizontal ? 22 : 38, cursor: 'pointer',
          itemStyle: { color: cor, borderRadius: s.pilha ? 0 : (horizontal ? [0, 5, 5, 0] : [5, 5, 0, 0]) },
          lineStyle: linha ? { width: 2.5, color: cor } : undefined,
          areaStyle: s.area ? { color: new echarts.graphic.LinearGradient(0, 0, 0, 1, [{ offset: 0, color: cor + '55' }, { offset: 1, color: cor + '05' }]) } : undefined,
          label: (rotulos ?? (horizontal && series.length === 1)) && !linha ? { show: true, position: s.pilha ? 'inside' : (horizontal ? 'right' : 'top'), color: s.pilha ? '#fff' : c.t2, fontSize: 11.5, formatter: p => p.value ? formato(p.value) : '' } : undefined,
          emphasis: { focus: series.length > 1 ? 'series' : 'none' },
          data: s.dados.map((v, j) => {
            const item = typeof v === 'object' && v !== null ? v : { value: v };
            if (s.cores) item.itemStyle = { color: c[s.cores[j]] || s.cores[j] };
            if (selecionado != null && cats[j] !== selecionado) item.itemStyle = { ...(item.itemStyle || {}), opacity: .28 };
            return item;
          }),
        };
      }),
    };
  };
}

/** Rosca com total no centro. dados: [{nome, valor, cor?}] */
export function rosca({ dados, formato = fmt.n, centro, selecionado, legenda = 'baixo' }) {
  return c => {
    const pal = paleta(c), total = dados.reduce((s, d) => s + d.valor, 0);
    return {
      tooltip: { trigger: 'item', formatter: p => `${p.marker} ${p.name}<br><b>${formato(p.value)}</b> · ${fmt.pct(p.value / (total || 1), 1)}` },
      legend: legenda ? { bottom: 0, icon: 'circle', itemWidth: 9, itemHeight: 9, itemGap: 8, textStyle: { color: c.t2, fontSize: 11.5 } } : undefined,
      graphic: centro !== false ? [{ type: 'text', left: 'center', top: legenda ? '34%' : '43%', style: { text: (centro?.valor ?? formato(total)), fill: c.t1, fontSize: 22, fontWeight: 750, textAlign: 'center' } },
        { type: 'text', left: 'center', top: legenda ? '44%' : '54%', style: { text: centro?.rotulo ?? 'total', fill: c.t3, fontSize: 12, textAlign: 'center' } }] : undefined,
      series: [{
        type: 'pie', radius: ['50%', '70%'], center: ['50%', legenda ? '40%' : '50%'], cursor: 'pointer', avoidLabelOverlap: true,
        label: { show: false }, itemStyle: { borderColor: c.superficie, borderWidth: 2, borderRadius: 4 },
        emphasis: { scale: true, scaleSize: 5 },
        data: dados.map((d, i) => ({ name: d.nome, value: d.valor, itemStyle: { color: d.cor ? (c[d.cor] || d.cor) : pal[i % pal.length], opacity: selecionado != null && d.nome !== selecionado ? .3 : 1 } })),
      }],
    };
  };
}

/** Mapa de calor (ex.: dia da semana × hora). dados: [[ix, iy, valor]] */
export function calor({ x, y, dados, formato = fmt.n, rotulo = '' }) {
  return c => {
    const max = Math.max(1, ...dados.map(d => d[2]));
    return {
      grid: { left: 6, right: 14, top: 8, bottom: 42, containLabel: true },
      tooltip: { formatter: p => `${y[p.data[1]]} · ${x[p.data[0]]}<br><b>${formato(p.data[2])}</b> ${rotulo}` },
      xAxis: eixoCat(c, x, { splitArea: { show: false } }),
      yAxis: eixoCat(c, y, { inverse: true }),
      visualMap: { min: 0, max, calculable: false, orient: 'horizontal', left: 'center', bottom: 0, itemWidth: 10, itemHeight: 120, textStyle: { color: c.t3, fontSize: 11 },
        inRange: { color: [c.superficie3, c.azul] }, text: ['mais', 'menos'] },
      series: [{ type: 'heatmap', data: dados, itemStyle: { borderColor: c.superficie, borderWidth: 2, borderRadius: 3 }, emphasis: { itemStyle: { borderColor: c.t1 } } }],
    };
  };
}

/** Medidor semicircular para um percentual com meta. */
export function medidor({ valor, meta, formato = v => fmt.pct(v, 1), min = 0, max = 1, bom = 'maior' }) {
  return c => {
    const ok = meta == null ? null : bom === 'maior' ? valor >= meta : valor <= meta;
    const cor = ok == null ? c.azul : ok ? c.verde : c.vermelho;
    return {
      tooltip: false,
      series: [{
        type: 'gauge', startAngle: 200, endAngle: -20, min, max, radius: '100%', center: ['50%', '62%'],
        progress: { show: true, width: 14, itemStyle: { color: cor }, roundCap: true },
        axisLine: { lineStyle: { width: 14, color: [[1, c.superficie3]] }, roundCap: true },
        axisTick: { show: false }, splitLine: { show: false }, axisLabel: { show: false }, pointer: { show: false },
        anchor: { show: false }, title: { show: true, offsetCenter: [0, '32%'], color: c.t3, fontSize: 12 },
        detail: { valueAnimation: true, offsetCenter: [0, '-2%'], fontSize: 24, fontWeight: 750, color: c.t1, formatter: v => formato(v) },
        markLine: undefined,
        data: [{ value: valor ?? 0, name: meta == null ? '' : `meta ${formato(meta)}` }],
      }],
    };
  };
}
