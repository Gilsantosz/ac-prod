import { parsePcpDelimitedText } from './pcpImportIdentity.mjs';

export const EXTERNAL_CSV_MAX_BYTES = 10 * 1024 * 1024;
export const EXTERNAL_CSV_MAX_ROWS = 50000;
export const EXTERNAL_MISSING_MAX_QUANTITY = 20000;
export const EXTERNAL_CSV_REPORT_TYPES = ['missing_packaging', 'packaging', 'shipping'];
const key = value => String(value || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]/g, '');
export const EXTERNAL_CSV_FIELDS = {
  identifier: 'Código de barras na origem / rastreabilidade', lot: 'Lote geral', order: 'Pedido',
  machining: 'Item / código da peça na origem', quantity: 'Quantidade',
  description: 'Descrição da peça na origem', customer: 'Cliente na origem',
  sourceRecord: 'Identificador do registro na origem', date: 'Data da baixa na origem',
  hour: 'Hora na origem', minute: 'Minuto na origem', stage: 'Etapa / situação na origem',
};
const aliases = {
  identifier: ['rastreabilidade','codigoderastreabilidade','codigodebarras','barcode','traceabilitycode','pieceuid','etiqueta'],
  lot: ['lote','lotenumero','lotegeral','carga'], order: ['pedido','pedidonumero','numeropedido'],
  machining: ['item','codigodeusinagem','usinagem'], quantity: ['quantidade','qtd'],
  description: ['itemdescricaoitem','descricao','descricaodapeca','descricaodoitem'],
  customer: ['clienterazaosocialcliente','cliente','razaosocial'],
  sourceRecord: ['idregistro','idbaixa','identificadorregistro'], date: ['databaixa','dataentrada'],
  hour: ['horabaixa','horaentrada'], minute: ['minutobaixa','minentrada','minutoentrada'], stage: ['etapa','situacao','status'],
};
export function suggestExternalCsvMapping(headers) {
  return Object.fromEntries(Object.keys(EXTERNAL_CSV_FIELDS).map(field => [field, headers.findIndex(h => aliases[field].includes(key(h)))]));
}
export function decodeExternalCompletionCsv(buffer, { allowEmpty = false } = {}) {
  if (!buffer?.byteLength || buffer.byteLength > EXTERNAL_CSV_MAX_BYTES) throw new Error('Selecione um CSV de até 10 MB.');
  let text, encoding;
  try { text = new TextDecoder('utf-8', { fatal: true }).decode(buffer); encoding = 'UTF-8'; }
  catch { text = new TextDecoder('iso-8859-1').decode(buffer); encoding = 'Windows-1252'; }
  const parsed = parsePcpDelimitedText(text);
  if (parsed.length < (allowEmpty ? 1 : 2)) throw new Error('O arquivo precisa de cabeçalho e pelo menos uma linha de dados.');
  if (parsed.length - 1 > EXTERNAL_CSV_MAX_ROWS) throw new Error('O arquivo excede 50.000 linhas. Divida-o por lote.');
  const headers = parsed[0].map(value => value.trim());
  if (!headers.length || new Set(headers.map(key)).size !== headers.length || headers.some(h => !h)) throw new Error('Há títulos de coluna vazios ou repetidos. Confira o cabeçalho.');
  return { headers, rows: parsed.slice(1), encoding, delimiter: text.split(/\r?\n/, 1)[0].includes('\t') ? 'tabulação' : 'ponto e vírgula', mapping: suggestExternalCsvMapping(headers) };
}
function sourceDate(value) {
  if (!value) return null;
  let match = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(value);
  if (match) match = [match[0], match[3], match[2], match[1]];
  else match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) throw new Error('Data externa inválida.');
  const iso = `${match[1]}-${match[2]}-${match[3]}`;
  const date = new Date(`${iso}T00:00:00Z`);
  if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== iso) throw new Error('Data externa inválida.');
  return iso;
}
export function mapExternalCompletionRows(parsed, mapping, reportType) {
  if (!EXTERNAL_CSV_REPORT_TYPES.includes(reportType)) throw new Error('Identifique o relatório: peças ainda não embaladas, embalagem concluída ou expedição concluída.');
  for (const field of Object.keys(EXTERNAL_CSV_FIELDS)) {
    const index = mapping[field];
    if (!Number.isInteger(index) || index < -1 || index >= parsed.headers.length) throw new Error('Mapeamento de colunas inválido.');
  }
  const selected = Object.values(mapping).filter(index => index >= 0);
  if (new Set(selected).size !== selected.length) throw new Error('A mesma coluna não pode representar dois campos.');
  const read = (row, field) => String(row[mapping[field]] ?? '').trim();
  const missingQuantities = reportType === 'missing_packaging' ? parsed.rows.map(row => {
    const match = /^(\d+)(?:[.,]0+)?$/.exec(read(row, 'quantity'));
    const quantity = match ? Number(match[1]) : NaN;
    return Number.isSafeInteger(quantity) && quantity > 0 ? quantity : null;
  }) : [];
  const overQuantityLimit = missingQuantities.reduce((sum, quantity) => Math.min(EXTERNAL_MISSING_MAX_QUANTITY + 1, sum + (quantity || 0)), 0) > EXTERNAL_MISSING_MAX_QUANTITY;
  const identifiers = new Map();
  const lots = new Set();
  // An order number cannot disambiguate a duplicated physical label in one lot.
  // Compare as the canonical PCP import does (UPPER/TRIM), without numeric casts,
  // substring extraction or removal of leading zeroes from Promob label values.
  const signature = (identifier, lot) => JSON.stringify([identifier.toUpperCase(), lot]);
  for (const raw of parsed.rows) {
    const identifier = read(raw, 'identifier');
    const lot = read(raw, 'lot');
    if (lot) lots.add(lot);
    if (!identifier) continue;
    const unique = signature(identifier, lot);
    identifiers.set(unique, (identifiers.get(unique) || 0) + 1);
  }
  return parsed.rows.map((raw, index) => {
    const errors = [];
    const identifier = read(raw, 'identifier'), lot = read(raw, 'lot'), order = read(raw, 'order');
    const machining = read(raw, 'machining');
    if (!identifier) {
      if (reportType !== 'missing_packaging') errors.push('Sem código de rastreabilidade. O Item e os programas de usinagem não identificam uma peça física de forma única.');
      else {
        if (!machining && !(read(raw, 'description') && read(raw, 'customer'))) errors.push('Informe o código de barras, o Item / código da peça ou a descrição e o cliente para identificar o faltante.');
        if (['lot', 'order', 'quantity'].some(field => mapping[field] < 0)) errors.push('Sem código de barras, selecione as colunas de lote, pedido e quantidade.');
        if (!order) errors.push('Pedido não informado para a identificação do faltante.');
      }
    }
    if (!lot) errors.push('Lote não informado.');
    if (reportType === 'missing_packaging' && lots.size > 1) errors.push('A lista de peças ainda não embaladas deve conter um único lote geral.');
    if (raw.length !== parsed.headers.length) errors.push('Quantidade de colunas diferente do cabeçalho.');
    const quantity = read(raw, 'quantity');
    const validQuantity = reportType === 'missing_packaging' ? missingQuantities[index] !== null
      : mapping.quantity < 0 || /^0*1(?:[.,]0+)?$/.test(quantity);
    if (!validQuantity) errors.push(reportType === 'missing_packaging'
      ? 'Informe uma quantidade inteira positiva, sem fração, sinal ou notação exponencial.'
      : 'A conciliação exige quantidade 1 por identificador físico.');
    if (overQuantityLimit) errors.push('O arquivo excede o limite de 20.000 peças faltantes declaradas.');
    const unique = signature(identifier, lot);
    if (identifier && identifiers.get(unique) > 1) errors.push('Identificador repetido neste arquivo.');
    const stage = key(read(raw, 'stage'));
    const recognized = {
      embalagem: 'packaging', embalagemconcluida: 'packaging', packaging: 'packaging',
      expedicao: 'shipping', expedicaoconcluida: 'shipping', shipping: 'shipping',
      naoembalada: 'missing_packaging', naoembaladas: 'missing_packaging',
      naoembalado: 'missing_packaging', naoembalados: 'missing_packaging',
      aguardandoembalagem: 'missing_packaging', pendenteembalagem: 'missing_packaging',
      faltanteembalagem: 'missing_packaging', missingpackaging: 'missing_packaging',
    }[stage];
    if (stage && recognized !== reportType) errors.push('Etapa externa genérica ou divergente do tipo de relatório. Confira o mapeamento.');
    let externalDate = null, externalTime = null;
    try { externalDate = sourceDate(read(raw, 'date')); } catch (e) { errors.push(e.message); }
    const hour = read(raw, 'hour'), minute = read(raw, 'minute');
    if (hour || minute) {
      if (!externalDate || !/^\d{1,2}$/.test(hour) || !/^\d{1,2}$/.test(minute) || Number(hour) > 23 || Number(minute) > 59) errors.push('Data/hora externa incompleta ou inválida.');
      else externalTime = `${hour.padStart(2,'0')}:${minute.padStart(2,'0')}`;
    }
    return { row_number: index + 2, identifier, lot, order, machining,
      description: read(raw, 'description'), customer: read(raw, 'customer'),
      source_record_id: read(raw, 'sourceRecord'), external_date: externalDate, external_time: externalTime,
      quantity: validQuantity ? reportType === 'missing_packaging' ? missingQuantities[index] : 1 : null, report_type: reportType,
      membership: reportType === 'missing_packaging' ? 'missing' : 'completed', raw_cells: raw, errors };
  });
}
export function externalCompletionPendingCsv(rows) {
  const quote = value => '"' + String(value ?? '').replace(/^[=+@-]/, "'$&").replaceAll('"','""') + '"';
  return '\uFEFF' + [['Linha','Rastreabilidade','Pedido','Lote','Resultado','Pendência'], ...rows.map(r => [r.row_number,r.identifier,r.order,r.lot,r.result,r.message || r.errors?.join(' ')])].map(row => row.map(quote).join(';')).join('\r\n');
}
