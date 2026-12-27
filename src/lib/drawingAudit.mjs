// Conferência dos desenhos do PCP: o mesmo caminho do aplicativo para cada desenho (BMP → vetor sem
// perda → leitura do desenho → biblioteca da marcenaria → documento do 3D). Usado pelo conferidor em
// lote (scripts/audit-piece-drawings.mjs) e pela aba "Conferir desenhos" do PCP, que roda no
// navegador de quem está logado. Somente leitura: nada é gravado.
import { decodeMonoBmp, traceDiagram } from './pcpDiagram.mjs';
import { estimateDrawingHoles } from './pieceDrawingHoles.mjs';
import { readPieceWithLibrary, withWoodworkingLibrary } from './woodworkingLibrary.mjs';
import { normalizeTechnicalDocument } from './pieceTechnicalModel.mjs';

const bucket = n => n === 0 ? '0' : n <= 10 ? '1-10' : n <= 50 ? '11-50' : n <= 128 ? '51-128' : n <= 400 ? '129-400' : '>400';
const round = (value, digits = 3) => Number.isFinite(value) ? Number(value.toFixed(digits)) : null;

/**
 * Confere um desenho. `item`: { code, name, description, dims: [F, G, H] na ordem do 3D,
 * raw: [F, G, H] como texto do CSV }. Devolve `counts` ([motivo, código ou null, peso]; o código
 * vai junto quando o motivo merece exemplo) e `detail` (medidas e proporções) para desenho
 * recusado ou com contorno não retangular.
 */
export function auditDrawing(bytes, item, { buildGeometry = null } = {}) {
  const counts = [], code = String(item?.code || '?');
  const count = (key, withCode = false, weight = 1) => counts.push([key, withCode ? code : null, weight]);
  let detail = null;
  try {
    // ArrayBuffer.isView vale entre janelas e workers (instanceof não).
    const view = ArrayBuffer.isView(bytes) ? bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) : bytes;
    const image = decodeMonoBmp(view);
    if (!image) {
      const head = new Uint8Array(view, 0, Math.min(2, view.byteLength));
      count(`formato: ${head[0] === 0x42 && head[1] === 0x4d ? 'BMP colorido (lido pelo navegador)' : 'não é BMP (lido pelo navegador)'}`, true);
      return { counts, detail };
    }
    let vector;
    try { vector = traceDiagram(image); } catch (error) { count(`vetor: ${error.message}`, true); return { counts, detail }; }
    if (vector.rects.length > 30000) { count('vetor: mais de 30.000 retângulos', true); return { counts, detail }; }
    const rawCells = Array(17).fill(''); (item.raw || []).forEach((value, i) => { rawCells[5 + i] = value == null ? '' : String(value); });
    const drawing = estimateDrawingHoles(vector, rawCells, item.dims);
    const status = drawing.calibration?.status || 'sem calibração';
    const reading = `leitura: ${status}${drawing.reason ? ` — ${drawing.reason}` : ''}`;
    count(reading, status !== 'candidate');
    const nonRectangular = drawing.profile?.path?.length > 4;
    if (status !== 'candidate' || nonRectangular) {
      const region = drawing.calibration?.source_region || drawing.profile?.source?.pixel_region, conflict = drawing.calibration?.dimension_conflicts?.[0];
      detail = { code, name: String(item.name || '').slice(0, 60), reading, dims: item.dims, raw: item.raw,
        image: [vector.source_width, vector.source_height], vector: [vector.width, vector.height],
        region: region ? { x: Math.round(region.x), y: Math.round(region.y), width: Math.round(region.width), height: Math.round(region.height) } : null,
        drawing_aspect: round(conflict?.drawing_aspect), pcp_aspect: round(Number(item.dims?.[0]) / Number(item.dims?.[1])),
        vertices: drawing.profile?.path?.length || null, rects: vector.rects.length };
    }
    if (status !== 'candidate') return { counts, detail };
    const kinds = {};
    for (const a of drawing.annotations) kinds[a.source?.kind || a.type] = (kinds[a.source?.kind || a.type] || 0) + 1;
    for (const [kind, n] of Object.entries(kinds)) { count(`marcas: ${kind}`, false, n); count(`desenhos com ${kind}`, true); }
    count(`furos de face por desenho: ${bucket(drawing.holes.length)}`, drawing.holes.length > 128);
    if (nonRectangular) {
      const n = drawing.profile.path.length;
      count('contorno não retangular', true);
      count(`contorno não retangular: ${n <= 6 ? n : n <= 12 ? '7-12' : '>12'} vértices`, true);
    }
    if (drawing.grain) count(`veio pelas setas: ${drawing.grain.mode} ${drawing.grain.glyphs}`);
    const [F, G, H] = item.dims;
    const piece = { id: code, piece_name: item.name || '', description: item.description || '', width: F, height: G, thickness: H, pcp_import_batch_id: 'auditoria', drawing_reconstruction: drawing };
    const library = readPieceWithLibrary(piece);
    for (const model of library.models) { count(`biblioteca: ${model.id}`); count(`biblioteca: furos ${model.id}`, false, model.count); }
    if (!library.operations.length && drawing.annotations.length) {
      count('marcas sem modelo da biblioteca (ficam pendentes)', true);
      // Que marcas sobram e o que a descrição diz delas: base para os padrões da biblioteca.
      const scale = drawing.calibration.mm_per_pixel, [W, L] = item.dims;
      count(`pendentes: termos ${library.terms.length ? [...library.terms].sort().join('+') : '(nenhum)'}`);
      for (const a of drawing.annotations) {
        const kind = a.source?.kind || a.type, region = a.source?.pixel_region;
        if (a.type === 'hole' && !a.edge_mark && region) {
          const size = (region.width * scale[0] + region.height * scale[1]) / 2, edge = Math.min(a.x, W - a.x, a.y, L - a.y);
          const near = edge <= 12 ? '<=12' : edge <= 25 ? '<=25' : edge <= 40 ? '<=40' : edge <= 80 ? '<=80' : '>80';
          count(`pendentes: ${kind} Ø${Math.round(size / 5) * 5} borda ${near} espessura ${item.dims[2]}`);
        } else if (a.edge_mark) count(`pendentes: topo largura ${Math.round((a.edge_mark.extent_mm || 0) / 5) * 5} alcance ${Math.round((a.edge_mark.reach_mm || 0) / 5) * 5} espessura ${item.dims[2]}`);
        else count(`pendentes: ${kind}`);
      }
    }
    if (library.pending) count('marcas pendentes depois da biblioteca', false, library.pending);
    const document = withWoodworkingLibrary(piece, undefined), normalized = document ? normalizeTechnicalDocument(piece, document) : null;
    if (normalized && normalized.pendingOperations.length) count('furos da biblioteca recusados pela validação do 3D', true);
    if (buildGeometry && normalized?.operations.length) {
      const built = buildGeometry(piece, document), missing = normalized.operations.length - built.appliedOperationIds.filter(id => id !== 'drawing-outline').length;
      if (missing > 0) count('3D: furos não escavados', true); else count('3D: todos os furos escavados');
    }
  } catch (error) {
    count(`erro: ${String(error?.message || error).slice(0, 80)}`, true);
  }
  return { counts, detail };
}

/** Contagem acumulada: total por motivo, até 8 códigos de exemplo por motivo e os mais lentos. */
export function createDrawingAuditTally() {
  const tally = new Map(), samples = new Map();
  let slow = [];
  const add = (key, code, weight = 1) => {
    tally.set(key, (tally.get(key) || 0) + weight);
    if (code) { const list = samples.get(key) || []; if (list.length < 8 && !list.includes(code)) list.push(code); samples.set(key, list); }
  };
  return {
    add,
    addAll(counts) { for (const [key, code, weight] of counts) add(key, code, weight); },
    timing(ms, code) { slow.push([ms, code]); if (slow.length > 20) { slow.sort((a, b) => b[0] - a[0]); slow = slow.slice(0, 10); } },
    merge(part) {
      for (const [key, n] of part.tally) tally.set(key, (tally.get(key) || 0) + n);
      for (const [key, codes] of part.samples) samples.set(key, [...new Set([...(samples.get(key) || []), ...codes])].slice(0, 8));
      slow.push(...(part.slow || []));
    },
    get(key) { return tally.get(key) || 0; },
    entries() { return [...tally].sort((a, b) => a[0].localeCompare(b[0])).map(([key, n]) => ({ key, n, codes: samples.get(key) || [] })); },
    toJSON() { slow.sort((a, b) => b[0] - a[0]); return { tally: [...tally], samples: [...samples], slow: slow.slice(0, 10) }; },
    format() {
      const lines = this.entries().map(({ key, n, codes }) => `${String(n).padStart(7)}  ${key}${codes.length ? `  [${codes.join(' ')}]` : ''}`);
      slow.sort((a, b) => b[0] - a[0]);
      lines.push(`Mais lentos (ms): ${slow.slice(0, 5).map(([ms, code]) => `${code}:${Math.round(ms)}`).join(' ')}`);
      return lines.join('\n');
    },
  };
}

/** Linha de detalhe de um desenho recusado ou com contorno não retangular. */
export function formatDrawingAuditDetail(detail) {
  const region = detail.region ? `${detail.region.width}x${detail.region.height}@${detail.region.x},${detail.region.y}` : '-';
  return [detail.code, (detail.dims || []).join('x'), `csv ${(detail.raw || []).join('/')}`, `img ${detail.image.join('x')} vetor ${detail.vector.join('x')}`, region,
    detail.drawing_aspect != null ? `aspecto ${detail.drawing_aspect} pcp ${detail.pcp_aspect}` : '', detail.vertices ? `${detail.vertices} vértices` : '',
    `retangulos ${detail.rects}`, detail.name ? `"${detail.name}"` : ''].filter(Boolean).join(' ');
}

/**
 * Família da peça pelo nome: até 5 palavras antes da primeira medida, sem as que têm número
 * ("PTA INF ESQ 2D MODELO TOPO BRANCO 572X18X506.5" → "PTA INF ESQ MODELO TOPO").
 * Serve para os exemplos de um motivo virem de peças diferentes, não de 3 cores da mesma régua.
 */
export function drawingAuditFamily(name) {
  const words = String(name || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase().split(/\s+/).filter(Boolean), family = [];
  for (const word of words) {
    if (/\d+(?:[.,]\d+)?X\d/.test(word) || family.length === 5) break;
    if (!/\d/.test(word)) family.push(word);
  }
  return family.join(' ') || '(sem nome)';
}

/** Motivo que pede olhar o desenho: recusa, erro, formato, contorno diferente ou marca sem modelo. */
export const isDrawingAuditProblem = key => /^(leitura: (?!candidate)|erro:|formato:|vetor:|arquivo ausente|contorno não retangular|marcas sem modelo|furos da biblioteca recusados|3D: furos não escavados)/.test(key);
