// Planilha .xlsx (Office Open XML, editável no Excel e no Google Planilhas) do
// histórico anual de reposições. Sem dependências: roda no Edge Runtime (Deno)
// e nos testes do navegador/Node.

const STATUS = {
  completed: 'Concluída', Finalizada: 'Concluída', cancelled: 'Cancelada', Cancelada: 'Cancelada',
  requested: 'Solicitada', under_review: 'Em análise', approved: 'Aprovada', released: 'Liberada',
  in_production: 'Em fabricação', 'Reposição solicitada': 'Solicitada', 'Reposição em produção': 'Em fabricação',
};
const PRIORITY = { normal: 'Normal', high: 'Alta', critical: 'Crítica' };
const MONTHS = ['Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho', 'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro'];
const encoder = new TextEncoder();

export const REPLACEMENT_HISTORY_FOLDER = 'Reposição — histórico anual';
export const replacementHistoryFileName = year => `Reposicoes-historico-${year}.xlsx`;

export const replacementClosedAt = order => order?.completed_at || order?.cancelled_at || order?.updated_at || null;
const isCancelled = order => ['cancelled', 'Cancelada'].includes(order?.status);

function plantParts(value) {
  const time = Date.parse(value || '');
  if (!Number.isFinite(time)) return null;
  // Brasília is UTC-3 without daylight saving since 2019.
  const local = new Date(time - 3 * 3600 * 1000);
  return { year: local.getUTCFullYear(), month: local.getUTCMonth() + 1, day: local.getUTCDate(), hour: local.getUTCHours(), minute: local.getUTCMinutes() };
}
const two = value => String(value).padStart(2, '0');
export function plantDateTime(value) {
  const parts = plantParts(value);
  return parts ? `${two(parts.day)}/${two(parts.month)}/${parts.year} ${two(parts.hour)}:${two(parts.minute)}` : '';
}

const xmlText = value => String(value ?? '')
  .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F￾￿]/g, '')
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const column = index => { let name = ''; for (let n = index + 1; n > 0; n = Math.floor((n - 1) / 26)) name = String.fromCharCode(65 + (n - 1) % 26) + name; return name; };
function cell(value, row, index, style = 0) {
  const ref = `${column(index)}${row}`;
  const styled = style ? ` s="${style}"` : '';
  if (typeof value === 'number' && Number.isFinite(value)) return `<c r="${ref}"${styled}><v>${value}</v></c>`;
  const text = xmlText(value);
  return text ? `<c r="${ref}"${styled} t="inlineStr"><is><t xml:space="preserve">${text}</t></is></c>` : '';
}

function sheetXml(header, rows, widths) {
  const lines = [header, ...rows].map((values, rowIndex) => `<row r="${rowIndex + 1}">${values.map((value, index) => cell(value, rowIndex + 1, index, rowIndex === 0 ? 1 : 0)).join('')}</row>`);
  const cols = widths.map((width, index) => `<col min="${index + 1}" max="${index + 1}" width="${width}" customWidth="1"/>`).join('');
  return '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
    + '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">'
    + '<sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>'
    + `<cols>${cols}</cols><sheetData>${lines.join('')}</sheetData></worksheet>`;
}

const HISTORY_COLUMNS = [
  ['Código da reposição', 18], ['Status', 12], ['Mês', 14], ['Solicitada em', 17], ['Concluída/cancelada em', 20],
  ['Lote geral', 12], ['Lote do cliente', 14], ['Pedido', 12], ['Cliente', 28], ['Ambiente', 22], ['Peça', 36],
  ['Código da peça', 18], ['Código de barras', 18], ['Motivo', 30], ['Defeito', 22], ['Prioridade', 11],
  ['Célula de origem', 18], ['Etapa da reprovação', 18], ['Operador', 22], ['Observações', 36],
];

export function replacementHistoryRows(orders = [], pieces = new Map()) {
  return [...orders].sort((a, b) => String(replacementClosedAt(a)).localeCompare(String(replacementClosedAt(b))) || String(a.replacement_code).localeCompare(String(b.replacement_code)))
    .map(order => {
      const piece = pieces.get(order.original_piece_id) || {};
      const closed = plantParts(replacementClosedAt(order));
      return [order.replacement_code || order.id, STATUS[order.status] || order.status || '', closed ? `${MONTHS[closed.month - 1]}/${closed.year}` : '',
        plantDateTime(order.created_at), plantDateTime(replacementClosedAt(order)), order.general_lot_code, order.lot_code, order.order_number,
        order.customer_name, order.environment_name, piece.piece_name, piece.piece_code, order.replacement_barcode || piece.traceability_code,
        order.reason, order.defect_name, PRIORITY[order.priority] || order.priority || '', order.origin_cell_name, order.rejection_stage,
        order.operator_name, order.notes];
    });
}

export function replacementHistoryMonthly(orders = []) {
  const months = MONTHS.map(() => ({ completed: 0, cancelled: 0 }));
  for (const order of orders) {
    const closed = plantParts(replacementClosedAt(order));
    if (!closed) continue;
    months[closed.month - 1][isCancelled(order) ? 'cancelled' : 'completed'] += 1;
  }
  return months;
}

// ---------------------------------------------------------------- zip
const CRC_TABLE = (() => { const table = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; table[n] = c >>> 0; } return table; })();
export function crc32(bytes) { let crc = 0xFFFFFFFF; for (let i = 0; i < bytes.length; i++) crc = CRC_TABLE[(crc ^ bytes[i]) & 0xFF] ^ (crc >>> 8); return (crc ^ 0xFFFFFFFF) >>> 0; }

async function defaultDeflateRaw(bytes) {
  if (typeof CompressionStream !== 'function') return null;
  try {
    const stream = new Blob([bytes]).stream().pipeThrough(new CompressionStream('deflate-raw'));
    return new Uint8Array(await new Response(stream).arrayBuffer());
  } catch { return null; }
}

export async function zipFiles(entries, { deflateRaw = defaultDeflateRaw } = {}) {
  const chunks = []; const central = []; let offset = 0;
  const u16 = value => [value & 0xFF, (value >>> 8) & 0xFF];
  const u32 = value => [value & 0xFF, (value >>> 8) & 0xFF, (value >>> 16) & 0xFF, (value >>> 24) & 0xFF];
  const DOS_TIME = 0, DOS_DATE = (2026 - 1980) << 9 | 1 << 5 | 1;
  for (const entry of entries) {
    const name = encoder.encode(entry.name);
    const data = entry.data instanceof Uint8Array ? entry.data : encoder.encode(entry.data);
    const crc = crc32(data);
    const packed = await deflateRaw(data);
    const method = packed && packed.length < data.length ? 8 : 0;
    const body = method ? packed : data;
    const header = new Uint8Array([...u32(0x04034B50), ...u16(20), ...u16(0x0800), ...u16(method), ...u16(DOS_TIME), ...u16(DOS_DATE),
      ...u32(crc), ...u32(body.length), ...u32(data.length), ...u16(name.length), ...u16(0)]);
    chunks.push(header, name, body);
    central.push(new Uint8Array([...u32(0x02014B50), ...u16(20), ...u16(20), ...u16(0x0800), ...u16(method), ...u16(DOS_TIME), ...u16(DOS_DATE),
      ...u32(crc), ...u32(body.length), ...u32(data.length), ...u16(name.length), ...u16(0), ...u16(0), ...u16(0), ...u16(0), ...u32(0), ...u32(offset)]), name);
    offset += header.length + name.length + body.length;
  }
  const centralSize = central.reduce((sum, part) => sum + part.length, 0);
  const end = new Uint8Array([...u32(0x06054B50), ...u16(0), ...u16(0), ...u16(entries.length), ...u16(entries.length), ...u32(centralSize), ...u32(offset), ...u16(0)]);
  const parts = [...chunks, ...central, end];
  const result = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let position = 0;
  for (const part of parts) { result.set(part, position); position += part.length; }
  return result;
}

// ---------------------------------------------------------------- workbook
/**
 * @param {{ year: number, orders?: any[], pieces?: Map<string, any>, generatedAt?: string, complete?: boolean,
 *   deflateRaw?: (bytes: Uint8Array) => Promise<Uint8Array | null> }} options
 * @returns {Promise<{ bytes: Uint8Array, rows: number, completed: number, cancelled: number }>}
 */
export async function buildReplacementHistoryWorkbook({ year, orders = [], pieces = new Map(), generatedAt = new Date().toISOString(), complete = true, deflateRaw } = {}) {
  const monthly = replacementHistoryMonthly(orders);
  const totals = monthly.reduce((sum, month) => ({ completed: sum.completed + month.completed, cancelled: sum.cancelled + month.cancelled }), { completed: 0, cancelled: 0 });
  const sheets = [
    [`Histórico ${year}`, sheetXml(HISTORY_COLUMNS.map(([title]) => title), replacementHistoryRows(orders, pieces), HISTORY_COLUMNS.map(([, width]) => width))],
    ['Resumo por mês', sheetXml(['Mês', 'Concluídas', 'Canceladas', 'Total'],
      [...monthly.map((month, index) => [`${MONTHS[index]}/${year}`, month.completed, month.cancelled, month.completed + month.cancelled]),
        [`Total ${year}`, totals.completed, totals.cancelled, totals.completed + totals.cancelled]], [18, 12, 12, 12])],
    ['Sobre esta cópia', sheetXml(['Informação', 'Valor'], [
      ['Ano', year], ['Reposições no arquivo', orders.length],
      ['Situação', complete ? 'Ano encerrado: cópia completa feita antes de zerar a contagem anual.' : 'Ano em andamento: cópia parcial, atualizada a cada novo backup.'],
      ['Gerado em (Brasília)', plantDateTime(generatedAt)],
      ['Critério', 'Reposições concluídas ou canceladas no ano (data de conclusão; canceladas pela data de cancelamento).'],
      ['Observação', 'Os registros continuam no Leo Flow; esta planilha é a cópia para análise.'],
    ], [26, 90])],
  ];
  const files = [
    ['[Content_Types].xml', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>'
      + sheets.map((_, index) => `<Override PartName="/xl/worksheets/sheet${index + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('') + '</Types>'],
    ['_rels/.rels', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>'],
    ['xl/workbook.xml', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>'
      + sheets.map(([name], index) => `<sheet name="${xmlText(name)}" sheetId="${index + 1}" r:id="rId${index + 1}"/>`).join('') + '</sheets></workbook>'],
    ['xl/_rels/workbook.xml.rels', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
      + sheets.map((_, index) => `<Relationship Id="rId${index + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${index + 1}.xml"/>`).join('')
      + `<Relationship Id="rId${sheets.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`],
    ['xl/styles.xml', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="2"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>'],
    ...sheets.map(([, xml], index) => [`xl/worksheets/sheet${index + 1}.xml`, xml]),
  ];
  const bytes = await zipFiles(files.map(([name, data]) => ({ name, data })), deflateRaw ? { deflateRaw } : undefined);
  return { bytes, rows: orders.length, completed: totals.completed, cancelled: totals.cancelled };
}
