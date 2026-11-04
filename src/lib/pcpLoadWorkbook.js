const MAX_WORKBOOK_BYTES = 5 * 1024 * 1024;
const MAX_DATA_ROWS = 5000;
const columns = ['pedido', 'lote', 'carga'];

function normalizeHeading(value) {
  return String(value ?? '').trim().normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
}

function identifier(value, label, row) {
  if (typeof value === 'number' && (!Number.isSafeInteger(value) || value < 0)) {
    throw new Error(`Linha ${row}: ${label} precisa ser um identificador válido.`);
  }
  const code = String(value ?? '').trim();
  if (!/^[\p{L}\p{N}][\p{L}\p{N} ._/-]{0,59}$/u.test(code)) {
    throw new Error(`Linha ${row}: confira a coluna ${label}.`);
  }
  return code;
}

export async function parsePcpLoadWorkbook(file) {
  if (!/\.(xlsx|xlsm)$/i.test(file?.name ?? '') || !file.size || file.size > MAX_WORKBOOK_BYTES) {
    throw new Error('Selecione uma planilha XLSX ou XLSM de até 5 MB.');
  }

  const { read, utils } = await import('xlsx');
  const workbook = read(await file.arrayBuffer(), { type: 'array', bookVBA: false, sheetRows: MAX_DATA_ROWS + 30 });
  const candidates = [];

  for (const sheetName of workbook.SheetNames) {
    const sheet = workbook.Sheets[sheetName];
    const rows = utils.sheet_to_json(sheet, { header: 1, defval: '', raw: false });
    for (const [index, row] of rows.slice(0, 20).entries()) {
      const headings = row.map(normalizeHeading);
      if (columns.every(column => headings.filter(value => value === column).length === 1)) {
        candidates.push({ rows, index, offsets: columns.map(column => headings.indexOf(column)), sheet });
      }
    }
  }

  if (candidates.length !== 1) {
    throw new Error('A planilha precisa ter uma única tabela com as colunas Pedido, Lote e Carga.');
  }

  const { rows, index, offsets, sheet } = candidates[0];
  if (sheet['!fullref'] || rows.length - index - 1 > MAX_DATA_ROWS) {
    throw new Error(`A planilha de carga pode ter até ${MAX_DATA_ROWS} linhas.`);
  }

  const orders = new Map();
  for (let position = index + 1; position < rows.length; position += 1) {
    const values = offsets.map(offset => rows[position][offset]);
    if (values.every(value => !String(value ?? '').trim())) continue;
    const [order, lot, load] = values.map((value, offset) => identifier(value, columns[offset], position + 1));
    const key = JSON.stringify([lot, order]);
    const previous = orders.get(key);
    if (previous && previous.load !== load) {
      throw new Error(`Linha ${position + 1}: o mesmo pedido do lote tem duas cargas diferentes.`);
    }
    orders.set(key, { order, lot, load });
  }

  if (!orders.size) throw new Error('A planilha não contém pedidos com carga.');
  return [...orders.values()];
}

export function matchPcpLoadRows(rows, lot, orders) {
  const orderSet = new Set(orders);
  const matched = rows.filter(row => row.lot === lot && orderSet.has(row.order));
  return { matched, unmatched: rows.length - matched.length };
}
