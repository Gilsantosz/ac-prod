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
import { auditDrawing, createDrawingAuditTally, formatDrawingAuditDetail } from '../src/lib/drawingAudit.mjs';

const option = name => { const at = process.argv.indexOf(name); return at > 0 ? process.argv[at + 1] : null; };
const tally = createDrawingAuditTally(), details = [], detail = option('--detail');
if (process.argv[2] === '--merge') {
  for (const file of process.argv.slice(3)) tally.merge(JSON.parse(await readFile(file, 'utf8')));
  console.log(tally.format());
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
const slug = text => text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^A-Za-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60);

let done = 0;
for (const item of list) {
  const weight = Number(item.count) || 1, code = String(item.code || '?');
  tally.add('desenhos distintos'); tally.add('peças cobertas', null, weight);
  let bytes;
  try { bytes = await readFile(join(folder, item.file)); } catch { tally.add('arquivo ausente no armazenamento', code); continue; }
  const started = performance.now();
  const result = auditDrawing(bytes, item, { buildGeometry });
  tally.addAll(result.counts);
  for (const [key, sampleCode] of result.counts) {
    if (!dumpDir || !sampleCode || (dumped.get(key) || 0) >= 3) continue;
    dumped.set(key, (dumped.get(key) || 0) + 1);
    writeFileSync(join(dumpDir, `${slug(key)}__${slug(code)}.bmp`), bytes);
  }
  if (detail && result.detail?.reading.includes(detail) && details.length < 400) details.push(formatDrawingAuditDetail(result.detail));
  tally.timing(performance.now() - started, code);
  if (++done % 250 === 0) console.error(`… ${done}/${list.length}`);
}
console.log(`Conferência de ${list.length} desenhos distintos`);
console.log(tally.format());
if (details.length) console.log(`Detalhe (${detail}): código medidas csv imagem região\n${details.join('\n')}`);
if (option('--json')) await writeFile(option('--json'), JSON.stringify(tally.toJSON()));
