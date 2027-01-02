// Imagem da passagem de turno para o WhatsApp: os mesmos blocos do painel, na mesma
// ordem, desenhados num canvas com a fonte do sistema. Nenhum número é calculado aqui.
import { LOT_STAGES } from './shiftCenterAttention';

const WIDTH = 1080, MARGIN = 40, GAP = 16, PAD = 20;
const INK = '#18273e', MUTED = '#5f6d84', LINE = '#dde6f0', TRACK = '#e9eff6';
const TONES = {
  green: ['#19bf99', '#0b7a5e'], amber: ['#f5a524', '#8a5600'], rose: ['#ff4562', '#c9243f'],
  blue: ['#2f7fe8', '#1f62c4'], violet: ['#8f6af0', '#6a45cf'], slate: ['#8996a8', '#5d6b80'],
};
const tone = name => TONES[name] || TONES.blue;
const fmt = value => Number(value || 0).toLocaleString('pt-BR', { maximumFractionDigits: 1 });
const pct = value => (value == null ? '—' : `${fmt(value)}%`);
const bold = (text, extra) => ({ text, weight: 700, ...extra });
const muted = (text, extra) => ({ text, color: MUTED, ...extra });

function roundedPath(ctx, x, y, width, height, radius) {
  const r = Math.min(radius, width / 2, height / 2);
  ctx.beginPath(); ctx.moveTo(x + r, y);
  ctx.arcTo(x + width, y, x + width, y + height, r); ctx.arcTo(x + width, y + height, x, y + height, r);
  ctx.arcTo(x, y + height, x, y, r); ctx.arcTo(x, y, x + width, y, r); ctx.closePath();
}

/** Caneta do desenho: com `drawing` desligado só mede, para saber a altura antes de criar a imagem. */
function createPen(ctx, family) {
  const pen = { drawing: false };
  const setFont = style => { ctx.font = `${style.weight} ${style.size}px ${family}`; };
  const fits = (text, width) => ctx.measureText(text).width <= width;
  // Um código sem espaços maior que a coluna é partido, para nunca sair da imagem.
  const pieces = (word, width) => {
    if (fits(word.trimEnd(), width)) return [word];
    const parts = []; let part = '';
    for (const char of word) { if (part && !fits(part + char, width)) { parts.push(part); part = ''; } part += char; }
    return [...parts, part];
  };
  /** Escreve trechos de estilos diferentes na mesma linha, quebrando só no espaço comum. Devolve a altura usada. */
  pen.write = (segments, x, y, width, base = {}) => {
    const lines = [[]]; let used = 0;
    for (const segment of [segments].flat()) {
      if (segment == null || segment === '') continue;
      const style = { size: 24, weight: 400, color: INK, ...base, ...(typeof segment === 'string' ? { text: segment } : segment) };
      setFont(style);
      for (const word of String(style.text).match(/[^ ]+ *| +/g) || []) for (const text of pieces(word, width)) {
        if (used && used + ctx.measureText(text.trimEnd()).width > width) { lines.push([]); used = 0; }
        if (!used && !text.trim()) continue;
        lines[lines.length - 1].push({ ...style, text, x: x + used }); used += ctx.measureText(text).width;
      }
    }
    let top = y;
    for (const line of lines) {
      if (!line.length) continue;
      const size = Math.max(...line.map(part => part.size));
      if (pen.drawing) for (const part of line) { setFont(part); ctx.fillStyle = part.color; ctx.fillText(part.text, part.x, top + size * 1.02); }
      top += Math.round(size * 1.34);
    }
    return top - y;
  };
  pen.right = (text, right, y, base) => {
    const style = { size: 24, weight: 700, color: INK, ...base }; setFont(style);
    const width = ctx.measureText(text).width;
    if (pen.drawing) { ctx.fillStyle = style.color; ctx.fillText(text, right - width, y + style.size * 1.02); }
    return width;
  };
  pen.bar = (value, color, x, y, width, height = 12) => {
    if (!pen.drawing) return height;
    const filled = width * Math.max(0, Math.min(100, Number(value) || 0)) / 100;
    roundedPath(ctx, x, y, width, height, height / 2); ctx.fillStyle = TRACK; ctx.fill();
    if (filled > 0) { ctx.save(); ctx.clip(); ctx.fillStyle = color; ctx.fillRect(x, y, filled, height); ctx.restore(); }
    return height;
  };
  pen.box = (x, y, width, height, accent) => {
    if (!pen.drawing) return;
    roundedPath(ctx, x, y, width, height, 14); ctx.fillStyle = '#ffffff'; ctx.fill();
    if (accent) { ctx.save(); ctx.clip(); ctx.fillStyle = accent; ctx.fillRect(x, y, 8, height); ctx.restore(); roundedPath(ctx, x, y, width, height, 14); }
    ctx.lineWidth = 2; ctx.strokeStyle = LINE; ctx.stroke();
  };
  pen.measured = body => { const before = pen.drawing; pen.drawing = false; const height = body(); pen.drawing = before; return height; };
  return pen;
}

/** Cartões em colunas: cada linha usa a altura do maior cartão. `body` desenha o conteúdo e devolve a altura. */
function cards(pen, items, y, columns, body, { accent } = {}) {
  const width = (WIDTH - MARGIN * 2 - GAP * (columns - 1)) / columns, inset = accent ? 8 : 0;
  let top = y;
  for (let index = 0; index < items.length; index += columns) {
    const row = items.slice(index, index + columns);
    const place = column => [MARGIN + column * (width + GAP) + PAD + inset, top + PAD, width - PAD * 2 - inset];
    const height = Math.max(...row.map((item, column) => pen.measured(() => body(item, ...place(column))))) + PAD * 2;
    row.forEach((item, column) => { pen.box(MARGIN + column * (width + GAP), top, width, height, accent?.(item)); body(item, ...place(column)); });
    top += height + GAP;
  }
  return top;
}

const overviewValue = item => (item.key === 'onTrack' ? [fmt(item.value), ` de ${fmt(item.of)}`] : [item.key === 'route' ? pct(item.percent) : fmt(item.value), '']);

function paint(pen, summary) {
  const { shift } = summary, full = WIDTH - MARGIN * 2;
  let y = MARGIN;
  const title = (text, count) => { y += 18; y += pen.write([bold(text, { size: 30 }), count != null && muted(`  ${count}`, { size: 26, weight: 600 })].filter(Boolean), MARGIN, y, full) + 10; };
  const banner = (segments, name) => { const body = () => pen.write(segments, MARGIN + PAD + 8, y + 16, full - PAD * 2 - 8);
    const height = pen.measured(body) + 32; pen.box(MARGIN, y + 8, full, height, tone(name)[0]); y += 8; body(); y += height + 8; };

  y += pen.write(bold('Passagem de turno', { size: 44, weight: 800 }), MARGIN, y, full) + 4;
  y += pen.write([bold(summary.sectorName), muted(` · ${summary.day}`), ...(shift ? [muted(' · '), bold(shift.label), muted(` ${shift.startLabel}–${shift.endLabel}`)] : [])], MARGIN, y, full, { size: 26 });
  y += pen.write([...(shift ? (shift.ended ? [muted('Turno encerrado · ')] : [muted('Faltam '), bold(shift.remaining), muted(' de produção · ')]) : []), muted(`Gerado às ${summary.generatedAt}`)], MARGIN, y, full, { size: 26 }) + 4;
  // Fonte que falhou vai no topo: quem assume precisa saber antes de confiar no resto.
  if (summary.unchecked.length) banner([bold('Não conferido agora: '), `${summary.unchecked.join(', ')}. Confira antes de assumir.`], 'amber');
  if (summary.allClear) banner(bold('Nenhuma pendência identificada pela Central.'), 'green');

  if (summary.overview.length) {
    title('Situação geral');
    y = cards(pen, summary.overview, y, summary.overview.length === 4 ? 2 : Math.min(3, summary.overview.length), (item, x, top, width) => {
      const color = tone(item.tone)[1], [value, rest] = overviewValue(item); let at = top;
      at += pen.write(muted(item.label, { weight: 600 }), x, at, width);
      at += pen.write([bold(value, { size: 46, weight: 800, color }), rest && muted(rest, { weight: 600 })], x, at, width);
      if (item.percent != null) at += pen.bar(item.percent, tone(item.tone)[0], x, at + 6, width) + 8;
      if (item.detail) at += pen.write(bold(item.detail, { color, weight: 600 }), x, at, width);
      return at - top;
    });
  }
  if (summary.goals.length) {
    title(summary.goalsTitle);
    y = cards(pen, summary.goals, y, Math.min(2, summary.goals.length), (row, x, top, width) => {
      let at = top;
      const taken = pen.right(pct(row.attainment), x + width, at, { size: 30, weight: 800, color: tone(row.tone)[1] });
      at += pen.write([bold(row.label, { size: 26 }), muted(`  ${fmt(row.produced)} de ${fmt(row.target)}`)], x, at, width - taken - 12) + 6;
      if (row.attainment != null) at += pen.bar(row.attainment, tone(row.tone)[0], x, at, width) + 8;
      else at += pen.write(muted('Atingimento ainda não calculado.', { size: 21 }), x, at, width);
      if (row.totalStage) at += pen.write(muted(`Última etapa: ${row.totalStage}. As etapas anteriores não somam.`, { size: 21 }), x, at, width);
      if (row.projection != null) at += pen.write([muted('Projeção do turno: ', { size: 21 }), bold(pct(row.projection), { size: 21 })], x, at, width);
      return at - top;
    }, { accent: row => tone(row.tone)[0] });
  }
  if (summary.cells.length) {
    title('Células que precisam de atenção', summary.cells.length);
    y = cards(pen, summary.cells, y, Math.min(2, summary.cells.length), (row, x, top, width) => {
      let at = top; const [fill, color] = tone(row.tone);
      const taken = pen.right(pct(row.percent), x + width, at, { size: 30, weight: 800, color });
      at += pen.write(bold(row.cell, { size: 26 }), x, at, width - taken - 12);
      at += pen.write(bold(row.statusLabel, { size: 22, weight: 600, color }), x, at, width) + 4;
      at += pen.bar(row.percent, fill, x, at, width) + 8;
      at += pen.write([muted(`${fmt(row.produced)} de ${fmt(row.target)} ${row.unitLabel}`), ...(row.neededRate != null ? [muted(' · precisa de '), bold(`${fmt(row.neededRate)} ${row.unitLabel}/h`)] : [])], x, at, width, { size: 21 });
      return at - top;
    }, { accent: row => tone(row.tone)[0] });
  }
  if (summary.pending.length) {
    title('Pendências', summary.pending.length);
    y = cards(pen, summary.pending, y, 1, (item, x, top, width) => {
      const height = pen.write(bold(item.title, { size: 26 }), x, top, width);
      return height + (item.detail ? pen.write(muted(item.detail), x, top + height, width) : 0);
    }, { accent: item => tone(item.tone)[0] });
  }
  if (summary.lots.length) {
    title('Lotes abertos', summary.lots.length);
    // Três lotes cabem lado a lado, e muitos lotes vão em três colunas para a imagem não ficar comprida demais no celular.
    const count = summary.lots.length, columns = count === 3 || count > 6 ? 3 : Math.min(2, count), narrow = columns === 3;
    y = cards(pen, summary.lots, y, columns, (lot, x, top, width) => {
      let at = top;
      const amount = `${fmt(lot.released.pieces)} de ${fmt(lot.pieces)} pç`, note = { size: 21, color: tone('amber')[1] };
      const replacement = lot.replacementPieces > 0 ? `${fmt(lot.replacementPieces)} pç em reposição` : '';
      if (replacement && !narrow) pen.right(replacement, x + width, at + 5, note);
      at += pen.write(bold(`Lote ${lot.code}`, { size: 28 }), x, at, narrow ? width : width - 220) + 2;
      at += pen.write([bold(pct(lot.released.percent), { size: 32, weight: 800 }), muted(` pronto${narrow ? '' : ` · ${amount}`}`, { size: 22 })], x, at, width);
      if (narrow) at += pen.write(muted(amount, { size: 22 }), x, at, width);
      at += 10;
      for (const [key, label, color] of LOT_STAGES) {
        const value = key === 'released' ? lot.released.percent : lot[key];
        pen.right(pct(value), x + width, at, { size: 22 });
        at += pen.write(label.replace(' para ', ' p/ '), x, at, width - 90, { size: 22, color: MUTED }) + 2;
        at += pen.bar(value, tone(color)[0], x, at, width, 10) + 8;
      }
      // Nas colunas estreitas vai no fim, para as barras dos lotes vizinhos ficarem alinhadas.
      if (replacement && narrow) at += pen.write(bold(replacement, note), x, at, width) + 8;
      return at - top - 8;
    });
  }
  return y - GAP + MARGIN;
}

/** Desenha a passagem de turno num canvas já no tamanho certo. */
export function drawHandover(canvas, summary, family = 'system-ui, sans-serif') {
  const ctx = canvas.getContext('2d'), pen = createPen(ctx, family);
  const height = Math.ceil(paint(pen, summary));
  canvas.width = WIDTH; canvas.height = height; // muda o tamanho e limpa: o desenho vem depois
  ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, WIDTH, height);
  pen.drawing = true; paint(pen, summary);
  return canvas;
}

const slug = value => String(value || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

/** Arquivo PNG pronto para compartilhar, copiar ou baixar. */
export async function handoverImageFile(summary) {
  const family = getComputedStyle(document.body).fontFamily || 'system-ui, sans-serif';
  // Sem isto o primeiro desenho sairia com a fonte reserva, se algum peso ainda não carregou.
  await Promise.all([400, 600, 700, 800].map(weight => document.fonts?.load(`${weight} 24px ${family}`))).catch(() => {});
  const canvas = drawHandover(document.createElement('canvas'), summary, family);
  const blob = await new Promise((resolve, reject) => canvas.toBlob(value => (value ? resolve(value) : reject(new Error('Não foi possível gerar a imagem da passagem de turno.'))), 'image/png'));
  return new File([blob], ['passagem-de-turno', slug(summary.sectorName), slug(summary.day)].filter(Boolean).join('-') + '.png', { type: 'image/png' });
}
