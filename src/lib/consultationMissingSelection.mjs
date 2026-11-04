import { classifyConsultationPiece } from './orderConsultationModel.mjs';

const uuid = value => typeof value === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
const incomplete = () => new Error('Não foi possível confirmar a lista completa de faltantes. Atualize a conciliação antes de imprimir.');
const text = value => value === null || value === undefined ? '' : String(value).trim();
const validIds = ids => Array.isArray(ids) && ids.every(uuid) && new Set(ids).size === ids.length;
const sameIds = (actual, expected) => actual.size === expected.size && [...actual].every(id => expected.has(id));
const externalCounts = ['external_missing_count', 'order_scope_missing_count', 'outside_pcp_missing_count'];

function sourceItems(selection) {
  if (!Object.hasOwn(selection, 'source_items')) {
    // An older physical-only response is usable; known source products must
    // never disappear merely because their complete DTO is absent.
    if (externalCounts.some(key => Number(selection[key] || 0) !== 0) ||
        selection.source_items_complete === false ||
        (selection.declared_missing_quantity !== undefined && selection.declared_missing_quantity !== selection.missing_count) ||
        (selection.source_row_count !== undefined && selection.source_row_count !== selection.missing_count)) throw incomplete();
    return null;
  }
  const items = selection.source_items;
  if (!Array.isArray(items) || selection.source_items_complete !== true ||
      !Number.isSafeInteger(selection.source_row_count) || selection.source_row_count < 0 ||
      selection.source_row_count > 20000 || items.length !== selection.source_row_count ||
      !Number.isSafeInteger(selection.declared_missing_quantity) || selection.declared_missing_quantity < 0 ||
      selection.declared_missing_quantity > 20000 ||
      (selection.source_item_count !== undefined && selection.source_item_count !== items.length) ||
      (selection.source_unknown_quantity_count !== undefined && selection.source_unknown_quantity_count !== 0)) throw incomplete();
  const seenRows = new Set(), pieces = new Set(), roots = new Set();
  let quantity = 0;
  for (const item of items) {
    if (!item || !Number.isSafeInteger(item.source_row) || item.source_row < 1 || seenRows.has(item.source_row) ||
        !Number.isSafeInteger(item.source_quantity) || item.source_quantity < 1 || item.source_quantity > 20000 ||
        !validIds(item.physical_piece_ids) || !validIds(item.physical_root_piece_ids) ||
        item.physical_piece_ids.length !== item.physical_root_piece_ids.length ||
        ['source_identifier', 'source_machining', 'source_description', 'source_customer', 'order_number', 'lot_code', 'match_method']
          .some(key => item[key] !== null && item[key] !== undefined && typeof item[key] !== 'string') ||
        (['order_scope', 'outside_pcp'].includes(item.match_method) && item.physical_piece_ids.length)) throw incomplete();
    seenRows.add(item.source_row); quantity += item.source_quantity;
    for (const id of item.physical_piece_ids) { if (pieces.has(id)) throw incomplete(); pieces.add(id); }
    for (const id of item.physical_root_piece_ids) { if (roots.has(id)) throw incomplete(); roots.add(id); }
  }
  if (quantity !== selection.declared_missing_quantity ||
      (selection.source_quantity_total !== undefined && selection.source_quantity_total !== quantity) ||
      !sameIds(pieces, new Set(selection.missing_piece_ids)) ||
      !sameIds(roots, new Set(selection.missing_root_piece_ids))) throw incomplete();
  const countMethods = methods => items.filter(item => methods.includes(item.match_method)).reduce((sum, item) => sum + item.source_quantity, 0);
  for (const [key, methods] of [['external_missing_count', ['order_scope', 'outside_pcp']],
    ['order_scope_missing_count', ['order_scope']], ['outside_pcp_missing_count', ['outside_pcp']]]) {
    if (selection[key] !== undefined && selection[key] !== countMethods(methods)) throw incomplete();
  }
  return [...items].sort((a, b) => a.source_row - b.source_row);
}

function documentedRow(item, selection, physicalById, batchId) {
  const references = new Set([...item.physical_piece_ids, ...item.physical_root_piece_ids]);
  const originals = [...references].map(id => physicalById.get(id)).filter(row => row && !row.is_replacement);
  // A finished product linked to several components is not itself one of those
  // components. Only a strong one-to-one match can enrich the source record.
  const physical = item.source_quantity === 1 && ['barcode', 'order_item'].includes(item.match_method) &&
    item.physical_piece_ids.length === 1 && item.physical_root_piece_ids.length === 1 && originals.length === 1
    ? originals[0] : null;
  const row = {
    ...(physical || {}),
    ...(batchId ? { pcp_import_batch_id: batchId } : {}),
    id: `csv:${selection.import_id}:${item.source_row}`,
    is_documented_missing: true, source_only: originals.length === 0,
    physical_identity_available: Boolean(physical),
    physical_piece_ids: [...item.physical_piece_ids], physical_root_piece_ids: [...item.physical_root_piece_ids],
    source_import_id: selection.import_id, source_file_name: text(selection.file_name), source_row: item.source_row,
    source_identifier: text(item.source_identifier), source_item_code: text(item.source_machining),
    source_machining: text(item.source_machining), source_description: text(item.source_description),
    source_customer: text(item.source_customer), source_quantity: item.source_quantity,
    source_lot_code: text(item.lot_code), source_order_number: text(item.order_number),
    match_method: text(item.match_method),
    source_provenance: { import_id: selection.import_id, file_name: text(selection.file_name), row_number: item.source_row, match_method: text(item.match_method) },
    piece_name: text(item.source_description) || 'Descrição não informada no CSV', description: text(item.source_description),
    customer_name: text(item.source_customer), order_number: text(item.order_number), general_lot_code: text(item.lot_code),
    quantity: item.source_quantity, counted_quantity: item.source_quantity,
    is_replacement: false, is_active: true,
    // This is the official list's statement, not a fabricated production route.
    physical_progress: physical?.progress,
    progress: { state: 'pending', required_steps: [], pending_steps: [], source: 'official_missing_csv' },
  };
  row.classification = classifyConsultationPiece(row);
  row.needs_review = row.classification.needs_review;
  return row;
}

/** Project documented products and keep the authorized physical population separate. */
export function buildMissingConsultationSnapshot(snapshot, selection) {
  if (!snapshot?.found || !Array.isArray(snapshot.rows) || !selection || !uuid(selection.import_id) ||
      !['preview', 'applying', 'completed', 'stopped'].includes(selection.state) ||
      !Number.isSafeInteger(selection.missing_count) || selection.missing_count < 0 ||
      selection.missing_count > 20000 ||
      !validIds(selection.missing_piece_ids) || !validIds(selection.missing_root_piece_ids) ||
      [selection.missing_piece_ids, selection.missing_root_piece_ids].some(ids =>
        ids.length !== selection.missing_count)) throw incomplete();
  const roots = new Set(selection.missing_root_piece_ids);
  const ids = new Set([...roots, ...selection.missing_piece_ids]);
  const rows = snapshot.rows.filter(row => ids.has(row.id));
  // Originals remain the default print population. Replacements retain their audited label flow.
  const availableRoots = new Set(rows.filter(row => !row.is_replacement && roots.has(row.id)).map(row => row.id));
  const unavailableOriginals = roots.size - availableRoots.size;
  const source = selection.state === 'preview' ? 'Prévia de faltantes' : selection.state === 'completed' ? 'Faltantes confirmados' : 'Faltantes da conciliação em andamento/interrompida';
  const target = { ...snapshot.target,
    description: `${source}: ${selection.file_name || 'CSV persistido'}. Somente peças associadas à lista de faltantes. ${snapshot.target?.description || ''}`.trim(),
  };
  const physicalSnapshot = { ...snapshot, rows, target };
  const items = sourceItems(selection);
  const physicalById = new Map(rows.map(row => [row.id, row]));
  const batchId = target.kind === 'general_lot' && uuid(target.id) ? target.id : null;
  const documentedRows = items?.map(item => documentedRow(item, selection, physicalById, batchId));
  return {
    snapshot: documentedRows ? { ...snapshot, rows: [...documentedRows, ...rows.filter(row => row.is_replacement)], target } : physicalSnapshot,
    physicalSnapshot, documentedRows: documentedRows || [], documented: items !== null,
    unavailableOriginals,
    selectionKey: JSON.stringify([selection.import_id, selection.state, selection.file_name, selection.missing_root_piece_ids, selection.missing_piece_ids, items]),
  };
}

/** Resolve a document selection only to authorized pieces of the same population. */
export function physicalMissingConsultationRows(projection, availableRows, selectedIds = null) {
  if (!Array.isArray(projection?.snapshot?.rows) || !Array.isArray(projection?.physicalSnapshot?.rows) || !Array.isArray(availableRows)) throw incomplete();
  const snapshotRows = new Map(projection.snapshot.rows.map(row => [row.id, row]));
  if (availableRows.some(row => snapshotRows.get(row.id) !== row) ||
      (selectedIds !== null && (!Array.isArray(selectedIds) || selectedIds.some(id => typeof id !== 'string' || !id)))) throw incomplete();
  const requested = selectedIds === null ? null : new Set(selectedIds);
  const selected = requested ? availableRows.filter(row => requested.has(row.id)) : availableRows;
  if (requested && selected.length !== requested.size) throw new Error('A seleção mudou ou contém peças fora dos filtros atuais. Atualize e selecione novamente.');
  const originals = new Set(), replacements = new Set();
  for (const row of selected) {
    const references = row.is_documented_missing ? [...row.physical_piece_ids, ...row.physical_root_piece_ids] : [row.id];
    for (const id of references) (row.is_replacement ? replacements : originals).add(id);
  }
  return projection.physicalSnapshot.rows.filter(row => (row.is_replacement ? replacements : originals).has(row.id));
}
