// Folha impressa da passagem de turno: mesmos blocos do painel (títulos em negrito,
// barras coloridas e selos), em HTML simples com estilos embutidos para a impressora.
const fmt = value => Number(value || 0).toLocaleString('pt-BR', { maximumFractionDigits: 1 });
const pct = value => (value == null ? '—' : `${fmt(value)}%`);
const escape = value => String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
const COLOR = { green: '#12a37f', amber: '#d98a00', rose: '#e5334f', blue: '#2867e8', violet: '#7c4ddb' };
const FILL = { green: '#19bf99', amber: '#f5a524', rose: '#ff4562', blue: '#289df2', violet: '#a66af3' };

const bar = (value, tone) => {
  const width = Math.max(0, Math.min(100, Number(value) || 0));
  return `<div class="bar"><span style="width:${width}%;background:${FILL[tone] || FILL.blue}"></span></div>`;
};
const section = (title, body) => `<section><h2>${escape(title)}</h2>${body}</section>`;

export function handoverPrintHtml(summary) {
  const { shift } = summary;
  const head = `<header><h1>Passagem de turno</h1><p><b>${escape(summary.sectorName)}</b> · ${escape(summary.day)}${shift ? ` · <b>${escape(shift.label)}</b> (${escape(shift.startLabel)}–${escape(shift.endLabel)})` : ''}`
    + ` · Gerado às ${escape(summary.generatedAt)}${shift ? ` · ${shift.ended ? 'turno encerrado' : `faltam ${escape(shift.remaining)} de produção`}` : ''}</p></header>`;
  const parts = [head];
  if (summary.unchecked.length) parts.push(`<p class="warn"><b>Não conferido agora:</b> ${escape(summary.unchecked.join(', '))}. Confira antes de assumir.</p>`);
  if (summary.overview.length) {
    parts.push(section('Situação geral', `<div class="tiles">${summary.overview.map(item => `<div class="tile"><small>${escape(item.label)}</small>`
      + `<strong style="color:${COLOR[item.tone] || 'inherit'}">${item.key === 'onTrack' ? `${fmt(item.value)} de ${fmt(item.of)}` : item.key === 'route' ? pct(item.percent) : fmt(item.value)}</strong>`
      + `${item.percent != null ? bar(item.percent, item.tone) : ''}${item.detail ? `<small>${escape(item.detail)}</small>` : ''}</div>`).join('')}</div>`));
  }
  if (summary.goals.length) {
    parts.push(section(summary.goalsTitle, summary.goals.map(row => `<div class="row"><div class="line"><b>${escape(row.label)}</b>${row.totalStage ? `<small>última etapa: ${escape(row.totalStage)}</small>` : ''}<span>${fmt(row.produced)} de ${fmt(row.target)}</span>`
      + `<strong style="color:${COLOR[row.tone]}">${pct(row.attainment)}</strong></div>${row.attainment != null ? bar(row.attainment, row.tone) : ''}`
      + `${row.projection != null ? `<small>Projeção do turno: ${pct(row.projection)}</small>` : ''}</div>`).join('')));
  }
  if (summary.cells.length) {
    parts.push(section('Células que precisam de atenção', summary.cells.map(row => `<div class="row"><div class="line"><b>${escape(row.cell)}</b>`
      + `<span class="pill" style="color:${COLOR[row.tone]};border-color:${FILL[row.tone]}">${escape(row.statusLabel)}</span><strong style="color:${COLOR[row.tone]}">${pct(row.percent)}</strong></div>`
      + `${bar(row.percent, row.tone)}<small>${fmt(row.produced)} de ${fmt(row.target)} ${escape(row.unitLabel)}${row.neededRate != null ? ` · precisa de ${fmt(row.neededRate)} ${escape(row.unitLabel)}/h` : ''}</small></div>`).join('')));
  }
  if (summary.pending.length) {
    parts.push(section('Pendências', `<ul>${summary.pending.map(item => `<li style="border-left-color:${FILL[item.tone] || FILL.blue}"><b>${escape(item.title)}</b>${item.detail ? `<small>${escape(item.detail)}</small>` : ''}</li>`).join('')}</ul>`));
  }
  if (summary.lots.length) {
    const stage = (label, value, tone) => `<div class="stage"><span>${label}</span><b>${pct(value)}</b>${bar(value, tone)}</div>`;
    parts.push(section('Lotes', `<div class="lots">${summary.lots.map(lot => `<div class="lot"><div class="line"><b>Lote ${escape(lot.code)}</b>`
      + `${lot.replacementPieces ? `<span class="pill" style="color:${COLOR.amber};border-color:${FILL.amber}">${fmt(lot.replacementPieces)} pç em reposição</span>` : ''}</div>`
      + `<p class="hero"><b>${pct(lot.released.percent)}</b> pronto para separar · ${fmt(lot.released.pieces)} de ${fmt(lot.pieces)} pç</p>`
      + stage('Produção', lot.production, 'blue') + stage('Pronto para separar', lot.released.percent, 'blue')
      + stage('Separado', lot.separated, 'violet') + stage('Embalado', lot.packed, 'green') + '</div>').join('')}</div>`));
  }
  if (summary.allClear) parts.push('<p class="ok"><b>Nenhuma pendência identificada pela Central.</b></p>');
  const css = `*{box-sizing:border-box}body{font:12px/1.45 system-ui,-apple-system,"Segoe UI",sans-serif;margin:22px;color:#18273e;-webkit-print-color-adjust:exact;print-color-adjust:exact}
header{border-bottom:2px solid #18273e;padding-bottom:8px;margin-bottom:12px}h1{margin:0 0 2px;font-size:18px}header p{margin:0;color:#4b5a70}
section{margin:0 0 14px;break-inside:avoid-page}h2{margin:0 0 6px;padding:3px 0 3px 8px;border-left:4px solid #2867e8;font-size:13px;text-transform:uppercase;letter-spacing:.03em}
.row{padding:5px 0;border-bottom:1px solid #e6edf5;break-inside:avoid}.line{display:flex;align-items:center;gap:8px}.line span{color:#6b7890}.line strong{margin-left:auto}
small{display:block;color:#6b7890;font-size:11px}.bar{height:8px;margin:4px 0 2px;border-radius:99px;background:#edf2f8;overflow:hidden}.bar span{display:block;height:100%;border-radius:99px}
.pill{padding:0 6px;border:1px solid;border-radius:6px;font-size:10.5px;font-weight:600}
.tiles{display:flex;flex-wrap:wrap;gap:8px}.tile{flex:1 1 140px;padding:7px 9px;border:1px solid #e6edf5;border-radius:8px}.tile strong{display:block;font-size:18px}
ul{margin:0;padding:0;list-style:none}li{margin:0 0 5px;padding:4px 8px;border:1px solid #e6edf5;border-left:4px solid;border-radius:6px;break-inside:avoid}
.lots{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px}.lot{padding:7px 9px;border:1px solid #e6edf5;border-radius:8px;break-inside:avoid}
.hero{margin:2px 0;color:#6b7890;font-size:11px}.hero b{color:#18273e;font-size:15px}
.stage{display:grid;grid-template-columns:1fr auto;column-gap:6px;margin-top:4px;font-size:11px}.stage .bar{grid-column:1/-1;margin:2px 0 0;height:6px}
.warn{padding:7px 10px;border-radius:8px;background:#fff0cc;color:#9e6204}.ok{padding:7px 10px;border-radius:8px;background:#d8f8ec;color:#0a775b}`;
  return `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><title>Passagem de turno</title><style>${css}</style></head><body>${parts.join('')}</body></html>`;
}
