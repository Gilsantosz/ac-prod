import { buildOrderConsultationReport } from './exportOrderConsultation';
import { filterConsultationRows, STAGE_LABELS } from './orderConsultationModel.mjs';
import { pieceMaterialAppearance } from './pieceMaterialAppearance.mjs';
import { imageReference } from './pcpImageMatching.mjs';
import { PIECE_LABEL_FORMAT } from './pieceLabelFormat.mjs';
import { pieceProjectSpecification } from './pieceProjectSpecification.mjs';
import { documentedReferenceDimensions } from './documentedLabelReference.mjs';
import { physicalTraceabilityCode } from './pieceTraceability.mjs';
import { parseReworkCode, REWORK_KINDS } from './pcpRework.mjs';

export const MAX_PIECE_LABELS = 200;
const text = value => String(value ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').trim();
const absent = value => text(value) || 'Não informado';
const positive = value => value !== null && text(value) !== '' && Number.isFinite(Number(value)) && Number(value) > 0;
export const labelSourceKey = (batch, code) => `${batch}:${code}`;

export function selectPieceLabels(input, { start = 1, end, allowDocumentedReferences = false, referenceMeasurements = {} } = {}) {
  if (input.filters?.population === 'replacement') throw new Error('Gere etiquetas de reposição no fluxo de Reposição, que registra a via e o motivo de reimpressão.');
  const report = buildOrderConsultationReport(input); // Same permission scope, filters and complete-snapshot contract.
  const all = filterConsultationRows(input.snapshot, input.filters || {});
  end ??= Math.min(all.length, MAX_PIECE_LABELS);
  start = Number(start); end = Number(end);
  if (!Number.isInteger(start) || !Number.isInteger(end) || start < 1 || end < start || end > all.length || end - start + 1 > MAX_PIECE_LABELS) {
    throw new Error(`Confira o intervalo: de 1 a ${all.length}, com até ${MAX_PIECE_LABELS} etiquetas por arquivo.`);
  }
  const pieces = all.slice(start - 1, end);
  if (!allowDocumentedReferences && pieces.some(piece => piece.is_documented_missing)) throw new Error('Produtos informados no CSV precisam ser vinculados às peças físicas do PCP antes de emitir etiquetas.');
  return { pieces: JSON.parse(JSON.stringify(pieces)), start, end, total: all.length,
    allowDocumentedReferences, referenceMeasurements,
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
    if (p.is_documented_missing) {
      if (!selection.allowDocumentedReferences) throw new Error('Produtos informados no CSV precisam ser vinculados às peças físicas do PCP antes de emitir etiquetas.');
      if (!p.source_import_id || !Number.isSafeInteger(p.source_row) || p.source_row < 1 || !text(p.source_file_name)) throw new Error('Origem do produto do CSV incompleta. Atualize os faltantes.');
      const dims = documentedReferenceDimensions(p, selection.referenceMeasurements?.[p.id]);
      return { V: 1, DOCUMENTO_CSV: true, PEDIDO: absent(p.source_order_number || p.order_number), LOTE: absent(p.source_lot_code || p.general_lot_code),
        CARGA: text(p.pcp_order_load_code), SEQ_PCP: 'Não informada', EMITIDA_EM: emitted, ETIQUETA: `${selection.start + index}/${selection.total}`,
        CLIENTE: absent(p.source_customer || p.customer_name), AMBIENTE: absent(p.environment), PECA: absent(p.source_description || p.piece_name),
        MATERIAL: 'Não informado', COR: 'Não informada', CAVA: 'Não informada', MATERIA_PRIMA: '',
        MEDIDAS_MM: { C: dims.length, L: dims.width, E: dims.thickness }, QTD: p.source_quantity || p.quantity || 'Não informada',
        MODULO: absent(p.source_item_code), ID_PCP: `CSV linha ${p.source_row}`, ROTEIRO: ['Produto do CSV — sem roteiro físico confirmado'],
        USINAGEM: '', USINAGEM_LADO_A: '', USINAGEM_LADO_B: '', RASTREABILIDADE: '', IDENTIFICACAO_INTERNA: '',
        BORDAS: {}, ORIGEM_DESENHO: {}, VEIO: '', OBS: 'Identificação do produto do CSV; conferir projeto.',
        ARQUIVO_ORIGEM: text(p.source_file_name), LINHA_ORIGEM: p.source_row, ITEM_ORIGEM: absent(p.source_item_code) };
    }
    // Reposição: a etiqueta e a origem PCP são as da peça original (código físico).
    const physical = physicalTraceabilityCode(p) || p.traceability_code;
    const source = sourceMap.get(labelSourceKey(p.pcp_import_batch_id, physical));
    const imported = source?.normalized_payload || {};
    const cells = Array.isArray(source?.raw_cells) ? source.raw_cells : [];
    const appearance = pieceMaterialAppearance(p);
    const specification = pieceProjectSpecification(p, source);
    if (![specification.length, specification.width, specification.thickness].every(positive)) throw new Error(`Peça ${p.traceability_code || p.id}: confira comprimento, largura e espessura reais antes de etiquetar.`);
    // Assistência e complemento imprimem o código original: é ele que o leitor usa na coleta.
    const rework = parseReworkCode(physical);
    const trace = text(rework ? rework.original : physical);
    const internalOnly = trace.startsWith('PCP-SEM-ETIQUETA-');
    const steps = Array.isArray(p.route_steps) ? p.route_steps.map(s => STAGE_LABELS[s] || ({ canal: 'Rasgo', sorrento: 'Sorrento' })[s] || text(s)) : [];
    return {
      V: 1, PEDIDO: absent(p.order_number || imported.orderCode), LOTE: absent(p.general_lot_code || imported.generalLotCode),
      CARGA: text(p.pcp_order_load_code),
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
      RASTREABILIDADE: internalOnly ? '' : trace, IDENTIFICACAO_INTERNA: internalOnly ? trace : '',
      MATERIA_PRIMA: appearance.material,
      BORDAS: { F: text(p.edge_front), T: text(p.edge_back), E: text(p.edge_left), D: text(p.edge_right) },
      ORIGEM_DESENHO: { batch_id: p.pcp_import_batch_id, file_key: imageReference(source), raw_cells: cells },
      VEIO: text(p.grain_direction), DESENHO: 'Esquema dimensional',
      OBS: p.is_blocked ? `BLOQUEADA: ${absent(p.block_reason)}` : rework ? `${REWORK_KINDS[rework.kind].label.toUpperCase()} ${rework.suffix}` : '—',
    };
  });
}

