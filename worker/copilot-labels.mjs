// Prepara o botão de etiquetas/reposição no chat. Nada é gravado aqui: o app abre a
// seleção de peças e o usuário confirma, com as mesmas permissões da Consulta.
import { isConsultationLoadCode } from '../shared/consultationSearchIntent.mjs';
import { lookupPiece } from './copilot-pieces.mjs';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const CODE = /^[\p{L}\p{N}][\p{L}\p{N} ._/-]{0,59}$/u;
const exactly = (value) => `ilike.${String(value).replace(/[\\%_*]/g, '')}`;

export async function prepareLabels(args, { database, sectorId, headers, scopedHeaders, fetcher }, onAction) {
  const text = (value) => String(value ?? '').trim();
  const lot = text(args?.lote); const order = text(args?.pedido); const load = text(args?.carga);
  const codes = (Array.isArray(args?.pecas) ? args.pecas : []).map(text).filter((code) => CODE.test(code)).slice(0, 50);
  for (const value of [lot, order, load]) if (value && !CODE.test(value)) throw new Error('Código inválido.');
  const missingOnly = args?.somente_faltantes === true;
  const options = { missingOnly, ...(codes.length ? { codes } : {}) };
  const suffix = missingOnly ? ' · faltantes' : codes.length ? ` · ${codes.length} peça(s)` : '';
  const buttons = [];
  const add = (kind, id, label, extra = {}) => buttons.push({ action: 'open_labels', kind, id, label: `Etiquetas e reposição · ${label}${suffix}`, ...options, ...extra });
  const read = async (table, params) => {
    const response = await fetcher(`${database}/rest/v1/${table}?${new URLSearchParams(params)}`, { headers: scopedHeaders, signal: AbortSignal.timeout(10000) });
    if (!response.ok) throw new Error(`${table}: consulta indisponível ou sem permissão.`);
    return response.json();
  };
  if (load) {
    if (!isConsultationLoadCode(load)) throw new Error('Código de carga inválido.');
    add('load', load, `Carga ${load}`, order ? { order } : {});
  } else if (order) {
    const lots = await read('production_lots', { select: 'id,lot_code', order_number: exactly(order), limit: '4' });
    for (const row of lots) if (UUID.test(row.id)) add('lot', row.id, `Pedido ${order}${lots.length > 1 ? ` (${row.lot_code})` : ''}`);
  } else if (lot) {
    const batches = await read('promob_import_batches', { select: 'id', general_lot_code: exactly(lot), limit: '3' });
    if (batches.length) for (const row of batches) { if (UUID.test(row.id)) add('general_lot', row.id, `Lote ${lot}`); }
    else for (const row of await read('production_lots', { select: 'id', lot_code: exactly(lot), limit: '3' })) { if (UUID.test(row.id)) add('lot', row.id, `Lote ${lot}`); }
  } else if (codes.length) {
    for (const code of codes.slice(0, 8)) {
      const found = await lookupPiece({ code, sectorId, headers, fetcher });
      const row = found?.rows.find((item) => item.id === found.exact) || (found?.rows.length === 1 ? found.rows[0] : null);
      if (row && UUID.test(row.id || '')) add('piece', row.id, `Peça ${code}`, { codes: undefined, missingOnly: false });
    }
  } else throw new Error('Informe o lote, pedido, carga ou os códigos das peças.');
  for (const button of buttons.slice(0, 6)) onAction?.(button);
  return buttons.length
    ? { preparado: true, botoes: buttons.map((button) => button.label), aviso: 'O botão está abaixo da resposta. Nele o usuário escolhe as peças, imprime ou baixa as etiquetas e, se tiver permissão, confirma a reposição. Nada foi gravado.' }
    : { preparado: false, motivo: 'Nada encontrado neste setor para os códigos informados.' };
}
