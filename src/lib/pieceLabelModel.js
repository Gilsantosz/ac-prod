import { buildOrderConsultationReport } from './exportOrderConsultation';
import { filterConsultationRows, STAGE_LABELS } from './orderConsultationModel.mjs';
import { pieceMaterialAppearance } from './pieceMaterialAppearance.mjs';
import { imageReference } from './pcpImageMatching.mjs';
import { PIECE_LABEL_FORMAT } from './pieceLabelFormat.mjs';
import { pieceProjectSpecification } from './pieceProjectSpecification.mjs';

export const MAX_PIECE_LABELS = 200;
const text = value => String(value ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').trim();
const absent = value => text(value) || 'Não informado';
const positive = value => value !== null && text(value) !== '' && Number.isFinite(Number(value)) && Number(value) > 0;
export const labelSourceKey = (batch, code) => `${batch}:${code}`;

export function selectPieceLabels(input, { start = 1, end } = {}) {
  if (input.filters?.population === 'replacement') throw new Error('Gere etiquetas de reposição no fluxo de Reposição, que registra a via e o motivo de reimpressão.');
  const report = buildOrderConsultationReport(input); // Same permission scope, filters and complete-snapshot contract.
  const all = filterConsultationRows(input.snapshot, input.filters || {});
  end ??= Math.min(all.length, MAX_PIECE_LABELS);
  start = Number(start); end = Number(end);
  if (!Number.isInteger(start) || !Number.isInteger(end) || start < 1 || end < start || end > all.length || end - start + 1 > MAX_PIECE_LABELS) {
    throw new Error(`Confira o intervalo: de 1 a ${all.length}, com até ${MAX_PIECE_LABELS} etiquetas por arquivo.`);
  }
  const pieces = all.slice(start - 1, end);
  if (pieces.some(piece => piece.is_documented_missing)) throw new Error('Produtos informados no CSV precisam ser vinculados às peças físicas do PCP antes de emitir etiquetas.');
  return { pieces: JSON.parse(JSON.stringify(pieces)), start, end, total: all.length,
    generatedAt: report.generatedAt, filename: report.filename.replace('consulta-', `etiquetas-${PIECE_LABEL_FORMAT.width}x${PIECE_LABEL_FORMAT.height}-`).replace('.pdf', `-${start}-${end}.pdf`) };
}

export function buildPieceLabelData(selection, sources = []) {
  const sourceMap = new Map();
  for (const source of sources) {
    const key = labelSourceKey(source.batch_id, source.barcode_normalized);
    if (sourceMap.has(key)) throw new Error('Mais de uma origem PCP para a mesma peça. Confira o cadastro.');
    sourceMap.set(key, source);
  }
  const emitted = new Intl.DateTimeFormat('pt-BR', { timeZone: 'America/Sao_Paulo', dateStyle: 'short', timeStyle: 'medium' }).format(selection.generatedAt);
  return selection.pieces.map((p, index) => {
    if (p.is_documented_missing) throw new Error('Produtos informados no CSV precisam ser vinculados às peças físicas do PCP antes de emitir etiquetas.');
    const source = sourceMap.get(labelSourceKey(p.pcp_import_batch_id, p.traceability_code));
    const imported = source?.normalized_payload || {};
    const cells = Array.isArray(source?.raw_cells) ? source.raw_cells : [];
    const appearance = pieceMaterialAppearance(p);
    const specification = pieceProjectSpecification(p, source);
    if (![specification.length, specification.width, specification.thickness].every(positive)) throw new Error(`Peça ${p.traceability_code || p.id}: confira comprimento, largura e espessura reais antes de etiquetar.`);
    const trace = text(p.traceability_code);
    const physical = Boolean(trace) && !/^(MARCENARIA-|PCP-SEM-ETIQUETA-)/.test(trace);
    const steps = Array.isArray(p.route_steps) ? p.route_steps.map(s => STAGE_LABELS[s] || ({ canal: 'Rasgo', sorrento: 'Sorrento' })[s] || text(s)) : [];
    return {
      V: 1, PEDIDO: absent(p.order_number || imported.orderCode), LOTE: absent(p.general_lot_code || imported.generalLotCode),
      SEQ_PCP: text(p.sequence_number ?? imported.lineSequence ?? cells[12]) || 'Não informada',
      EMITIDA_EM: emitted, ETIQUETA: `${selection.start + index}/${selection.total}`,
      CLIENTE: absent(p.customer_name || imported.customer), AMBIENTE: absent(p.environment), PECA: absent(p.piece_name || p.description),
      MATERIAL: text(appearance.material).match(/^(M\.?D\.?[FP]\.?)\b/i)?.[1] || appearance.material,
      COR: appearance.color, ORIGEM_COR: appearance.colorSource || 'Não informada', CAVA: appearance.cavaColor || 'Não informada',
      MEDIDAS_MM: { C: Number(specification.length), L: Number(specification.width), E: Number(specification.thickness) },
      ORIGEM_MEDIDAS: specification.dimensionSource,
      DESCRICAO_MEDIDAS_AMBIGUA: specification.ambiguousDescription,
      USINAGEM_LADO_A: specification.machiningSideA, USINAGEM_LADO_B: specification.machiningSideB,
      QTD: positive(p.quantity) ? Number(p.quantity) : 'Não informada',
      MODULO: absent(p.module_name || imported.moduleName), ID_PCP: absent(cells[31]),
      ROTEIRO: steps.length ? steps : ['Não informado'], USINAGEM: specification.machiningCode,
      RASTREABILIDADE: physical ? trace : '', IDENTIFICACAO_INTERNA: physical ? '' : trace,
      MATERIA_PRIMA: appearance.material,
      BORDAS: { F: text(p.edge_front), T: text(p.edge_back), E: text(p.edge_left), D: text(p.edge_right) },
      ORIGEM_DESENHO: { batch_id: p.pcp_import_batch_id, file_key: imageReference(source), raw_cells: cells },
      VEIO: text(p.grain_direction), DESENHO: 'Esquema dimensional',
      OBS: p.is_blocked ? `BLOQUEADA: ${absent(p.block_reason)}` : '—',
    };
  });
}

