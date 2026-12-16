// Aba "Conferir desenhos" do PCP: lista os desenhos do setor aberto (mesma origem do 3D: peça →
// linha do CSV → imagem salva do lote), baixa cada BMP com o login de quem clicou, confere fora da
// tela e monta o relatório (texto, prancha PNG e .zip). Somente leitura: nada é gravado.
import { strToU8, zipSync } from 'fflate';
import { supabase } from '@/lib/supabaseClient';
import { PCP_IMAGE_BUCKET } from './pcpImageService';
import { imageFileKey } from './pcpImageMatching.mjs';
import { pieceBoxDimensions } from './pieceAssemblyModel.mjs';
import { decodeMonoBmp } from './pcpDiagram.mjs';
import { DRAWING_HOLES_VERSION } from './pieceDrawingHoles.mjs';
import { createDrawingAuditTally, drawingAuditFamily, formatDrawingAuditDetail, isDrawingAuditProblem } from './drawingAudit.mjs';
import { physicalTraceabilityCode } from './pieceTraceability.mjs';

export const DRAWING_AUDIT_SAMPLE = 3000;
const PAGE = 1000, DOWNLOADS = 3, EXAMPLES_PER_REASON = 6, EXAMPLES_LIMIT = 150, FAMILIES_PER_REASON = 12, KEPT_FAMILIES = 24, KEPT_REPEATS = 16, DETAIL_LIMIT = 800, JOB_TIMEOUT_MS = 90000;
const ROW_COLUMNS = 'id,barcode_normalized,f:raw_cells->>5,g:raw_cells->>6,h:raw_cells->>7,x:raw_cells->>23,img:normalized_payload->>imageFileName,nx:normalized_payload->raw_cells->>23';
const PIECE_COLUMNS = 'id,traceability_code,piece_name,description,width,height,length,thickness,updated_at';
const aborted = () => new DOMException('Conferência interrompida.', 'AbortError');

async function readAll(client, table, columns, filter, signal) {
  const out = [];
  for (let start = 0; ; start += PAGE) {
    if (signal?.aborted) throw aborted();
    let query = filter(client.from(table).select(columns)).order('id').range(start, start + PAGE - 1);
    if (signal) query = query.abortSignal(signal);
    const { data, error } = await query;
    if (error) throw error;
    out.push(...(data || []));
    if (!data || data.length < PAGE) return out;
  }
}

/**
 * Desenhos distintos de um lote, como o 3D os acha: a peça pela linha do CSV (lote + código de
 * barras, só quando há uma linha), a linha pelo nome do arquivo (coluna X) e o arquivo pela imagem
 * salva do lote. Medidas na ordem do 3D. O mesmo arquivo com as mesmas medidas conta uma vez.
 */
export function drawingAuditItems(batchId, pieces, rows, images) {
  const rowsByCode = new Map(), imagesByKey = new Map((images || []).map(image => [image.file_key, image]));
  for (const row of rows || []) { const list = rowsByCode.get(row.barcode_normalized) || []; list.push(row); rowsByCode.set(row.barcode_normalized, list); }
  const items = new Map(), skipped = { semLinha: 0, ambigua: 0, semNome: 0, naoImportado: 0, semMedidas: 0 };
  const recent = [...(pieces || [])].sort((a, b) => String(b.updated_at || '').localeCompare(String(a.updated_at || '')));
  for (const piece of recent) {
    const matches = rowsByCode.get(physicalTraceabilityCode(piece)) || [];
    if (matches.length !== 1) { skipped[matches.length ? 'ambigua' : 'semLinha']++; continue; }
    const row = matches[0], fileKey = imageFileKey(row.x || row.img || row.nx);
    if (!fileKey) { skipped.semNome++; continue; }
    const image = imagesByKey.get(fileKey);
    if (!image) { skipped.naoImportado++; continue; }
    const dims = pieceBoxDimensions({ ...piece, pcp_import_batch_id: batchId });
    if (!dims) { skipped.semMedidas++; continue; }
    const raw = [row.f, row.g, row.h].map(value => value == null ? '' : String(value));
    const key = `${image.sha256 || image.storage_path}|${dims.join('x')}|${raw.join('/')}`;
    const current = items.get(key);
    if (current) current.count++;
    else items.set(key, { key, code: String(piece.traceability_code), name: piece.piece_name || '', description: piece.description || '', dims, raw, storage_path: image.storage_path, count: 1 });
  }
  return { items: [...items.values()], skipped };
}

const SKIP_LABELS = {
  semLinha: 'lista: peças sem linha no CSV do lote',
  ambigua: 'lista: peças com mais de uma linha no CSV (origem ambígua)',
  semNome: 'lista: peças sem arquivo de desenho no CSV (coluna X vazia)',
  naoImportado: 'lista: desenho indicado no CSV e não importado',
  semMedidas: 'lista: peças sem medidas válidas',
};

/** Workers que conferem um desenho por vez; o que travar ou cair é trocado por um novo. */
function workerPool(size, createWorker, timeoutMs = JOB_TIMEOUT_MS) {
  const idle = [], waiting = [], live = new Set(), open = new Set();
  let next = 0;
  const spawn = () => { const worker = createWorker(); live.add(worker); return worker; };
  const release = worker => { idle.push(worker); waiting.shift()?.(); };
  for (let i = 0; i < size; i++) idle.push(spawn());
  return {
    async run(bytes, item) {
      while (!idle.length) await new Promise(resolve => waiting.push(resolve));
      const worker = idle.pop(), id = ++next;
      return new Promise((resolve, reject) => {
        const job = { reject };
        const finish = (settle, value, replace = false) => {
          clearTimeout(timer); open.delete(job); worker.onmessage = worker.onerror = null;
          if (replace) { worker.terminate?.(); live.delete(worker); release(spawn()); } else release(worker);
          settle(value);
        };
        const timer = setTimeout(() => finish(reject, new Error('o desenho levou mais de 90 s para conferir'), true), timeoutMs);
        open.add(job);
        worker.onmessage = ({ data }) => { if (data?.id === id) finish(resolve, data); };
        worker.onerror = event => { event?.preventDefault?.(); finish(reject, new Error(event?.message || 'falha no conferidor'), true); };
        worker.postMessage({ id, bytes, item });
      });
    },
    close() {
      for (const job of open) job.reject(aborted());
      open.clear(); live.forEach(worker => worker.terminate?.()); live.clear();
    },
  };
}

const defaultWorker = () => new Worker(new URL('./drawingAudit.worker.js', import.meta.url), { type: 'module' });

/**
 * Roda a conferência. mode 'sample' confere os `sample` desenhos distintos mais recentes (o que está
 * em produção agora, com pouca leitura no banco); 'all' confere todos. Lotes do mais novo para o
 * mais antigo, um por vez, para a memória não crescer.
 */
export async function runDrawingAudit({ mode = 'sample', sample = DRAWING_AUDIT_SAMPLE, signal, onProgress = () => {},
  client = supabase, createWorker = defaultWorker, workers, now = () => Date.now() } = {}) {
  const startedAt = now(), tally = createDrawingAuditTally(), details = [], kept = new Map(), families = new Map(), seen = new Set();
  let batches = [], expected = 0, totalImages = 0, processed = 0, found = 0, batchesDone = 0, lastEmit = 0;
  const emit = (phase, force = false) => {
    const at = now();
    if (!force && at - lastEmit < 250) return;
    lastEmit = at;
    onProgress({ phase, processed, expected, found, batchesDone, batchesTotal: batches.length, elapsedMs: at - startedAt });
  };
  emit('lista', true);
  const limit = mode === 'all' ? Infinity : sample;
  const pool = workerPool(Math.max(1, Math.min(3, workers ?? ((globalThis.navigator?.hardwareConcurrency || 2) - 1))), createWorker);
  let cancelled = false;
  const check = async item => {
    tally.add('desenhos distintos'); tally.add('peças cobertas', null, item.count);
    let bytes;
    try {
      const { data, error } = await client.storage.from(PCP_IMAGE_BUCKET).download(item.storage_path);
      if (error) throw error;
      bytes = await data.arrayBuffer();
    } catch (error) {
      if (signal?.aborted) throw aborted();
      const message = String(error?.message || error || '');
      tally.add(/not.?found|404/i.test(message) ? 'arquivo ausente no armazenamento' : `arquivo não baixado: ${message.slice(0, 60)}`, item.code);
      return;
    }
    if (signal?.aborted) throw aborted();
    const job = { code: item.code, name: item.name, description: item.description, dims: item.dims, raw: item.raw };
    let result;
    try { result = await pool.run(bytes, job); }
    catch (error) {
      if (signal?.aborted || error?.name === 'AbortError') throw aborted();
      result = { counts: [[`erro: ${String(error?.message || error).slice(0, 80)}`, item.code, 1]], detail: null, ms: 0 };
    }
    tally.addAll(result.counts); tally.timing(result.ms || 0, item.code);
    if (result.detail && details.length < DETAIL_LIMIT) details.push(result.detail);
    const family = drawingAuditFamily(item.name);
    for (const [key, code] of result.counts) {
      if (!code || !isDrawingAuditProblem(key)) continue;
      const byFamily = families.get(key) || new Map();
      byFamily.set(family, (byFamily.get(family) || 0) + 1); families.set(key, byFamily);
      keepExample({ key, code, family, bytes, item: job, detail: result.detail });
    }
  };
  // Guarda os primeiros desenhos de cada família por motivo; no fim os exemplos saem das famílias com
  // mais desenhos recusados (uma de cada, depois a segunda das maiores), não das que apareceram primeiro.
  const keepExample = example => {
    // Até 24 famílias por motivo, e mais 16 desenhos repetidos para completar motivos com poucas famílias.
    const byFamily = kept.get(example.key) || new Map(), list = byFamily.get(example.family) || [];
    const repeats = [...byFamily.values()].reduce((sum, other) => sum + other.length - 1, 0);
    if (list.length ? list.length >= EXAMPLES_PER_REASON || repeats >= KEPT_REPEATS : byFamily.size >= KEPT_FAMILIES) return;
    list.push(example); byFamily.set(example.family, list); kept.set(example.key, byFamily);
  };
  const chooseExamples = () => {
    const chosen = [];
    for (const [key, byFamily] of kept) {
      const counts = families.get(key) || new Map();
      const ranked = [...byFamily].sort((a, b) => (counts.get(b[0]) || 0) - (counts.get(a[0]) || 0) || a[0].localeCompare(b[0])).map(([, list]) => list);
      const picked = [];
      for (let round = 0; round < EXAMPLES_PER_REASON && picked.length < EXAMPLES_PER_REASON; round++)
        for (const list of ranked) if (list[round] && picked.length < EXAMPLES_PER_REASON) picked.push(list[round]);
      chosen.push(...picked.slice(0, Math.max(0, EXAMPLES_LIMIT - chosen.length)));
    }
    return chosen;
  };
  try {
    batches = await readAll(client, 'promob_import_batches', 'id,created_at', query => query.order('created_at', { ascending: false }), signal);
    let countQuery = client.from('pcp_piece_images').select('id', { count: 'exact', head: true });
    if (signal) countQuery = countQuery.abortSignal(signal);
    const { count, error: countError } = await countQuery;
    if (countError) throw countError;
    totalImages = count || 0;
    expected = mode === 'all' ? totalImages : Math.min(sample, totalImages);
    emit('desenhos', true);
    for (const batch of batches) {
      if (signal?.aborted) throw aborted();
      if (processed >= limit) break;
      const images = await readAll(client, 'pcp_piece_images', 'id,file_key,storage_path,sha256', query => query.eq('batch_id', batch.id), signal);
      if (images.length) {
        const [rows, pieces] = await Promise.all([
          readAll(client, 'pcp_import_rows', ROW_COLUMNS, query => query.eq('batch_id', batch.id), signal),
          readAll(client, 'production_pieces', PIECE_COLUMNS, query => query.eq('pcp_import_batch_id', batch.id), signal),
        ]);
        const { items, skipped } = drawingAuditItems(batch.id, pieces, rows, images);
        for (const [reason, n] of Object.entries(skipped)) if (n) tally.add(SKIP_LABELS[reason], null, n);
        const chosen = [];
        for (const item of items) {
          if (seen.has(item.key)) continue;
          seen.add(item.key); found++;
          if (processed + chosen.length < limit) chosen.push(item);
        }
        let cursor = 0;
        const lane = async () => {
          while (cursor < chosen.length) {
            if (signal?.aborted) throw aborted();
            await check(chosen[cursor++]);
            processed++; emit('desenhos');
          }
        };
        await Promise.all(Array.from({ length: Math.min(DOWNLOADS, chosen.length) }, lane));
      }
      batchesDone++; emit('desenhos');
    }
  } catch (error) {
    // Com o sinal cancelado, o Supabase devolve o cancelamento como erro comum: conta como parada.
    if (error?.name !== 'AbortError' && !signal?.aborted) throw error;
    cancelled = true;
  } finally {
    pool.close();
  }
  tally.add('lista: desenhos distintos encontrados', null, found);
  const finishedAt = now();
  onProgress({ phase: 'fim', processed, expected, found, batchesDone, batchesTotal: batches.length, elapsedMs: finishedAt - startedAt });
  return { reader: DRAWING_HOLES_VERSION, mode, sample, totalImages, processed, found, batchesDone, batchesTotal: batches.length,
    startedAt, finishedAt, cancelled, tally: tally.toJSON(), entries: tally.entries(), details, examples: chooseExamples(),
    families: [...families].map(([key, byFamily]) => ({ key, families: [...byFamily].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, FAMILIES_PER_REASON) })) };
}

const number = value => Number(value || 0).toLocaleString('pt-BR');
const duration = ms => ms < 60000 ? `${Math.max(1, Math.round(ms / 1000))} s` : `${Math.round(ms / 60000)} min`;

/** Texto do relatório para copiar e colar: alcance, contagem por motivo e os desenhos para olhar. */
export function drawingAuditReportText(report, { sectorName = '' } = {}) {
  const read = report.entries.filter(entry => entry.key.startsWith('leitura: ')), counts = new Map(report.entries.map(entry => [entry.key, entry.n]));
  const share = n => report.processed ? `${Math.round(n / report.processed * 1000) / 10}%` : '-';
  const lines = [
    'Conferência dos desenhos do PCP',
    `Data: ${new Date(report.finishedAt).toLocaleString('pt-BR')}${sectorName ? ` · Setor: ${sectorName}` : ''} · Leitor ${report.reader}`,
    report.mode === 'all' ? `Alcance: todos os desenhos (${number(report.found)} distintos; ${number(report.totalImages)} imagens salvas)`
      : `Alcance: os ${number(report.sample)} desenhos distintos mais recentes (${number(report.totalImages)} imagens salvas no setor)`,
    `Conferidos: ${number(report.processed)} desenhos em ${duration(report.finishedAt - report.startedAt)} · lotes ${number(report.batchesDone)} de ${number(report.batchesTotal)}${report.cancelled ? ' · INTERROMPIDA' : ''}`,
    '',
    'Leitura do desenho',
    ...read.map(entry => `${String(entry.n).padStart(7)}  ${entry.key.slice(9)} (${share(entry.n)})`),
    '',
    'Contagem completa',
    ...report.entries.map(({ key, n, codes }) => `${String(n).padStart(7)}  ${key}${codes.length ? `  [${codes.join(' ')}]` : ''}`),
  ];
  const groups = (report.families || []).filter(group => group.families.length).sort((a, b) => (counts.get(b.key) || 0) - (counts.get(a.key) || 0));
  if (groups.length) {
    lines.push('', 'Famílias por motivo (peças pelo nome)');
    for (const group of groups) lines.push(`${group.key}`, ...group.families.map(([family, n]) => `${String(n).padStart(7)}  ${family}`));
  }
  if (report.details.length) lines.push('', 'Desenhos para olhar: código medidas csv imagem região aspecto', ...report.details.map(formatDrawingAuditDetail));
  return lines.join('\n');
}

const slug = text => String(text).normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^A-Za-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 80);

/** .zip com o relatório, a contagem em JSON e os BMPs de exemplo de cada motivo. */
export function drawingAuditZip(report, text) {
  const { examples, entries, ...summary } = report;
  const files = { 'relatorio.txt': strToU8(text), 'contagem.json': strToU8(JSON.stringify(summary, null, 1)) };
  for (const example of examples) files[`exemplos/${slug(example.key)}__${slug(example.code)}.bmp`] = new Uint8Array(example.bytes);
  return new Blob([zipSync(files, { level: 6 })], { type: 'application/zip' });
}

/** Grupos da prancha: os exemplos de cada motivo, no máximo 40 motivos (o canvas tem limite de altura). */
export function drawingAuditSheetGroups(report) {
  const groups = new Map();
  for (const example of report.examples) {
    if (!groups.has(example.key) && groups.size >= 40) continue;
    const list = groups.get(example.key) || [];
    list.push(example); groups.set(example.key, list);
  }
  return groups;
}

function maskCanvas(image) {
  const source = document.createElement('canvas');
  source.width = image.width; source.height = image.height;
  const context = source.getContext('2d'), data = context.createImageData(image.width, image.height);
  for (let i = 0; i < image.mask.length; i++) {
    const value = image.mask[i] ? 0 : 255;
    data.data[i * 4] = value; data.data[i * 4 + 1] = value; data.data[i * 4 + 2] = value; data.data[i * 4 + 3] = 255;
  }
  context.putImageData(data, 0, 0);
  return source;
}

/**
 * Prancha PNG: os exemplos de cada motivo lado a lado, com código, medidas do 3D, CSV e tamanho da
 * imagem embaixo. Para mandar como foto quando o .zip não passa.
 */
export async function drawingAuditSheet(report, { sectorName = '' } = {}) {
  const groups = drawingAuditSheetGroups(report), counts = new Map(report.entries.map(entry => [entry.key, entry.n]));
  const columns = 3, cellW = 380, cellH = 316, pad = 16, headH = 34, titleH = 96;
  const rowsOf = list => Math.ceil(list.length / columns);
  const canvas = document.createElement('canvas');
  canvas.width = pad * 2 + columns * cellW;
  canvas.height = Math.max(titleH + 40, titleH + [...groups.values()].reduce((sum, list) => sum + headH + rowsOf(list) * cellH, 0) + pad);
  const ctx = canvas.getContext('2d');
  // Texto do tamanho do quadro: código comprido (MARCENARIA-…) e nome não invadem o vizinho.
  const fit = (text, max) => {
    let value = String(text);
    if (ctx.measureText(value).width <= max) return value;
    while (value.length > 1 && ctx.measureText(`${value}…`).width > max) value = value.slice(0, -1);
    return `${value}…`;
  };
  ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = '#111827'; ctx.font = 'bold 22px system-ui, sans-serif';
  ctx.fillText('Conferência dos desenhos do PCP · exemplos por motivo', pad, 34);
  ctx.font = '15px system-ui, sans-serif'; ctx.fillStyle = '#374151';
  ctx.fillText(fit(`${new Date(report.finishedAt).toLocaleString('pt-BR')}${sectorName ? ` · ${sectorName}` : ''} · ${number(report.processed)} desenhos conferidos · leitor ${report.reader}`, canvas.width - pad * 2), pad, 60);
  ctx.fillText(groups.size ? 'Cada quadro: código · medidas do 3D e CSV F/G/H · imagem em pixels · nome da peça' : 'Nenhum desenho com problema nesta conferência.', pad, 82);
  let y = titleH;
  for (const [key, list] of groups) {
    ctx.fillStyle = '#f3f4f6'; ctx.fillRect(pad, y, canvas.width - pad * 2, headH - 6);
    ctx.fillStyle = '#111827'; ctx.font = 'bold 15px system-ui, sans-serif';
    ctx.fillText(fit(`${key} · ${number(counts.get(key))}`, canvas.width - pad * 2 - 16), pad + 8, y + 19);
    y += headH;
    list.forEach((example, index) => {
      const x = pad + (index % columns) * cellW, top = y + Math.floor(index / columns) * cellH, width = cellW - 12;
      const box = { x: x + 6, y: top + 4, w: width, h: cellH - 92 };
      ctx.strokeStyle = '#d1d5db'; ctx.strokeRect(box.x, box.y, box.w, box.h);
      const image = decodeMonoBmp(example.bytes);
      if (image) {
        const scale = Math.min(box.w / image.width, box.h / image.height, 1);
        const w = Math.max(1, Math.round(image.width * scale)), h = Math.max(1, Math.round(image.height * scale));
        ctx.imageSmoothingEnabled = true;
        ctx.drawImage(maskCanvas(image), box.x + (box.w - w) / 2, box.y + (box.h - h) / 2, w, h);
      } else {
        ctx.fillStyle = '#6b7280'; ctx.font = '13px system-ui, sans-serif';
        ctx.fillText('Arquivo não é BMP preto e branco', box.x + 12, box.y + 24);
      }
      const { detail, item } = example;
      ctx.fillStyle = '#111827'; ctx.font = 'bold 13px system-ui, sans-serif';
      ctx.fillText(fit(example.code, width), x + 6, top + cellH - 70);
      ctx.font = '13px system-ui, sans-serif';
      ctx.fillText(fit(`${item.dims.join(' × ')} · CSV ${item.raw.join('/')}`, width), x + 6, top + cellH - 52);
      ctx.fillStyle = '#4b5563';
      if (detail) ctx.fillText(fit(`imagem ${detail.image.join('×')}${detail.drawing_aspect != null ? ` · aspecto ${detail.drawing_aspect} × PCP ${detail.pcp_aspect}` : ''}`, width), x + 6, top + cellH - 34);
      ctx.fillText(fit(item.name || '', width), x + 6, top + cellH - 16);
    });
    y += rowsOf(list) * cellH;
  }
  return new Promise((resolve, reject) => canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error('Não foi possível montar a prancha.')), 'image/png'));
}
