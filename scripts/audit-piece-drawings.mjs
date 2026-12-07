// Conferência em lote do leitor de desenhos com os desenhos importados no PCP (somente leitura).
//
//   node scripts/audit-piece-drawings.mjs lista.json pasta-dos-arquivos [--limit N] [--sample N]
//        [--shard k/n] [--geometry] [--json saida.json] [--dump pasta]
//   node scripts/audit-piece-drawings.mjs --merge parte-1.json parte-2.json …
//
// lista.json: [{ code, name, description, dims: [F, G, H], raw: [F, G, H], file, count }]
//   code  código de rastreio da peça (só ele sai no relatório)
//   dims  medidas cadastradas na ordem do 3D (pieceBoxDimensions)
//   raw   células F, G e H da linha do PCP, como texto
//   file  caminho do BMP dentro da pasta
// Faz o mesmo caminho do aplicativo: BMP → vetor sem perda → leitura do desenho → biblioteca da
// marcenaria → documento do 3D (e, com --geometry, a malha escavada). Imprime só contagens,
// motivos e códigos de peça: nenhum desenho, nome de cliente ou descrição sai daqui.
// Com --dump, copia até 3 BMPs de cada motivo para a pasta indicada (exemplos para conferir).
import { readFile, writeFile } from 'node:fs/promises';
import { mkdirSync, writeFileSync } from 'node:fs';
import { register } from 'node:module';
import { join } from 'node:path';
import { decodeMonoBmp, traceDiagram } from '../src/lib/pcpDiagram.mjs';
import { estimateDrawingHoles } from '../src/lib/pieceDrawingHoles.mjs';
import { readPieceWithLibrary, withWoodworkingLibrary } from '../src/lib/woodworkingLibrary.mjs';
import { normalizeTechnicalDocument } from '../src/lib/pieceTechnicalModel.mjs';

const option = name => { const at = process.argv.indexOf(name); return at > 0 ? process.argv[at + 1] : null; };
const tally = new Map(), samples = new Map(), slow = [], details = [], detail = option('--detail');
const print = () => {
  for (const [key, n] of [...tally].sort((a, b) => a[0].localeCompare(b[0]))) {
    const codes = samples.get(key);
    console.log(`${String(n).padStart(7)}  ${key}${codes?.length ? `  [${codes.join(' ')}]` : ''}`);
  }
  slow.sort((a, b) => b[0] - a[0]);
  console.log('Mais lentos (ms):', slow.slice(0, 5).map(([ms, code]) => `${code}:${Math.round(ms)}`).join(' '));
};
if (process.argv[2] === '--merge') {
  for (const file of process.argv.slice(3)) {
    const part = JSON.parse(await readFile(file, 'utf8'));
    for (const [key, n] of part.tally) tally.set(key, (tally.get(key) || 0) + n);
    for (const [key, codes] of part.samples) samples.set(key, [...(samples.get(key) || []), ...codes].slice(0, 8));
    slow.push(...part.slow);
  }
  print();
  process.exit(0);
}
const [listPath, folder] = process.argv.slice(2);
if (!listPath || !folder) throw new Error('Uso: node scripts/audit-piece-drawings.mjs lista.json pasta [--limit N] [--sample N] [--shard k/n] [--geometry] [--json saida.json]');
// Fora do Vite, importações sem extensão (./pieceLayeredCarve) resolvem como .js/.mjs.
register('data:text/javascript,' + encodeURIComponent(`export async function resolve(spec, context, next) {
  try { return await next(spec, context); } catch (error) {
    if (/^\\.{1,2}\\//.test(spec) && !/\\.[cm]?js$/.test(spec)) for (const ext of ['.js', '.mjs']) { try { return await next(spec + ext, context); } catch {} }
    throw error;
  }
}`));
const buildGeometry = process.argv.includes('--geometry') ? (await import('../src/lib/pieceTechnicalGeometry.js')).buildPieceTechnicalGeometry : null;
let list = JSON.parse(await readFile(listPath, 'utf8')).slice(0, Number(option('--limit')) || Infinity);
const sample = Number(option('--sample'));
if (sample > 0 && sample < list.length) { const step = list.length / sample; list = Array.from({ length: sample }, (_, i) => list[Math.floor(i * step)]); }
const shard = option('--shard')?.split('/').map(Number);
if (shard?.length === 2 && shard[1] > 0) list = list.filter((_, i) => i % shard[1] === shard[0] - 1);

const dumpDir = option('--dump'), dumped = new Map();
if (dumpDir) mkdirSync(dumpDir, { recursive: true });
let current = null;
const slug = text => text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^A-Za-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60);
const count = (key, code, weight = 1) => {
  tally.set(key, (tally.get(key) || 0) + weight);
  if (code) { const list = samples.get(key) || []; if (list.length < 8) list.push(code); samples.set(key, list); }
  if (dumpDir && code && current && (dumped.get(key) || 0) < 3) {
    dumped.set(key, (dumped.get(key) || 0) + 1);
    writeFileSync(join(dumpDir, `${slug(key)}__${slug(code)}.bmp`), current);
  }
};
const bucket = n => n === 0 ? '0' : n <= 10 ? '1-10' : n <= 50 ? '11-50' : n <= 128 ? '51-128' : n <= 400 ? '129-400' : '>400';

let done = 0;
for (const item of list) {
  const weight = Number(item.count) || 1, code = String(item.code || '?');
  count('desenhos distintos', null); count('peças cobertas', null, weight);
  let bytes;
  current = null;
  try { bytes = await readFile(join(folder, item.file)); } catch { count('arquivo ausente no armazenamento', code); continue; }
  current = bytes;
  const started = performance.now();
  try {
    const image = decodeMonoBmp(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
    if (!image) { count(`formato: ${bytes.subarray(0, 2).toString('latin1') === 'BM' ? 'BMP colorido (lido pelo navegador)' : 'não é BMP (lido pelo navegador)'}`, code); continue; }
    let vector;
    try { vector = traceDiagram(image); } catch (error) { count(`vetor: ${error.message}`, code); continue; }
    if (vector.rects.length > 30000) { count('vetor: mais de 30.000 retângulos', code); continue; }
    const rawCells = Array(17).fill(''); (item.raw || []).forEach((value, i) => { rawCells[5 + i] = value == null ? '' : String(value); });
    const drawing = estimateDrawingHoles(vector, rawCells, item.dims);
    const status = drawing.calibration?.status || 'sem calibração';
    const line = `leitura: ${status}${drawing.reason ? ` — ${drawing.reason}` : ''}`;
    count(line, status === 'candidate' ? null : code);
    if (detail && line.includes(detail) && details.length < 400) {
      const region = drawing.calibration?.source_region || drawing.profile?.source?.pixel_region, conflict = drawing.calibration?.dimension_conflicts?.[0];
      details.push([code, item.dims.join('x'), `img ${vector.source_width}x${vector.source_height} vetor ${vector.width}x${vector.height}`, region ? `${region.width}x${region.height}@${region.x},${region.y}` : '-',
        conflict ? `aspecto ${conflict.drawing_aspect.toFixed(3)} pcp ${(item.dims[0] / item.dims[1]).toFixed(3)}` : '', `retangulos ${vector.rects.length}`].join(' '));
    }
    if (status !== 'candidate') continue;
    const kinds = {};
    for (const a of drawing.annotations) kinds[a.source?.kind || a.type] = (kinds[a.source?.kind || a.type] || 0) + 1;
    for (const [kind, n] of Object.entries(kinds)) { count(`marcas: ${kind}`, null, n); count(`desenhos com ${kind}`, code); }
    count(`furos de face por desenho: ${bucket(drawing.holes.length)}`, drawing.holes.length > 128 ? code : null);
    if (drawing.profile?.path?.length > 4) {
      count('contorno não retangular', code);
      const n = drawing.profile.path.length;
      count(`contorno não retangular: ${n <= 6 ? n : n <= 12 ? '7-12' : '>12'} vértices`, code);
    }
    if (drawing.grain) count(`veio pelas setas: ${drawing.grain.mode} ${drawing.grain.glyphs}`, null);
    const [F, G, H] = item.dims;
    const piece = { id: code, piece_name: item.name || '', description: item.description || '', width: F, height: G, thickness: H, pcp_import_batch_id: 'auditoria', drawing_reconstruction: drawing };
    const library = readPieceWithLibrary(piece);
    for (const model of library.models) { count(`biblioteca: ${model.id}`, null); count(`biblioteca: furos ${model.id}`, null, model.count); }
    if (!library.operations.length && drawing.annotations.length) {
      count('marcas sem modelo da biblioteca (ficam pendentes)', code);
      // Que marcas sobram e o que a descrição diz delas: base para os padrões da biblioteca.
      const scale = drawing.calibration.mm_per_pixel, [W, L] = item.dims;
      count(`pendentes: termos ${library.terms.length ? [...library.terms].sort().join('+') : '(nenhum)'}`, null);
      for (const a of drawing.annotations) {
        const kind = a.source?.kind || a.type, region = a.source?.pixel_region;
        if (a.type === 'hole' && !a.edge_mark && region) {
          const size = (region.width * scale[0] + region.height * scale[1]) / 2, edge = Math.min(a.x, W - a.x, a.y, L - a.y);
          const near = edge <= 12 ? '<=12' : edge <= 25 ? '<=25' : edge <= 40 ? '<=40' : edge <= 80 ? '<=80' : '>80';
          count(`pendentes: ${kind} Ø${Math.round(size / 5) * 5} borda ${near} espessura ${item.dims[2]}`, null);
        } else if (a.edge_mark) count(`pendentes: topo largura ${Math.round((a.edge_mark.extent_mm || 0) / 5) * 5} alcance ${Math.round((a.edge_mark.reach_mm || 0) / 5) * 5} espessura ${item.dims[2]}`, null);
        else count(`pendentes: ${kind}`, null);
      }
    }
    if (library.pending) count('marcas pendentes depois da biblioteca', null, library.pending);
    const document = withWoodworkingLibrary(piece, undefined), normalized = document ? normalizeTechnicalDocument(piece, document) : null;
    if (normalized && normalized.pendingOperations.length) count('furos da biblioteca recusados pela validação do 3D', code);
    if (buildGeometry && normalized?.operations.length) {
      const built = buildGeometry(piece, document), missing = normalized.operations.length - built.appliedOperationIds.filter(id => id !== 'drawing-outline').length;
      if (missing > 0) count('3D: furos não escavados', code); else count('3D: todos os furos escavados', null);
    }
  } catch (error) {
    count(`erro: ${String(error.message || error).slice(0, 80)}`, code);
  } finally {
    const ms = performance.now() - started; slow.push([ms, code]);
    if (slow.length > 20) { slow.sort((a, b) => b[0] - a[0]); slow.length = 10; }
    if (++done % 250 === 0) console.error(`… ${done}/${list.length}`);
  }
}
console.log(`Conferência de ${list.length} desenhos distintos`);
print();
if (details.length) console.log(`Detalhe (${detail}): código medidas imagem região\n${details.join('\n')}`);
if (option('--json')) await writeFile(option('--json'), JSON.stringify({ tally: [...tally], samples: [...samples], slow: slow.slice(0, 10) }));
