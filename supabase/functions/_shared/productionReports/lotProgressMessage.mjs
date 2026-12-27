const SCHEMA = 'cometa_progress_v1';
export const COMETA_MESSAGE_LIMIT = 30_000;
const colors = ['🟥', '🟥', '🟨', '🟨', '🟩', '🟩'];
const number = value => value.toLocaleString('pt-BR');
const compare = (left, right) => left < right ? -1 : left > right ? 1 : 0;
const fail = (code = 'REPORT_QUERY_INCOMPLETE') => { throw new Error(code); };
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const identifier = value => typeof value === 'string' && value.trim().length > 0;
const label = value => value.replace(/[\u0000-\u001f\u007f\u2028\u2029\u202a-\u202e\u2066-\u2069*`]/g, ' ').replace(/\s+/g, ' ').trim();
const plural = (count, one, many) => `${number(count)} ${count === 1 ? one : many}`;
const orderKey = row => JSON.stringify([row.batch_id, row.order_number]);
const validCount = value => Number.isSafeInteger(value) && value >= 0;

function quantities(row) {
  if (!object(row) || !validCount(row.planned) || !validCount(row.completed) || row.completed > row.planned) fail();
  return row;
}

function sum(rows, key) {
  const result = rows.reduce((total, row) => total + row[key], 0);
  if (!validCount(result)) fail();
  return result;
}

/** Quantities are unique logical pieces, never a sum of production readings. */
export function cometaProgress(completed, planned) {
  quantities({ completed, planned });
  if (!planned) return { percent: null, bar: '⬜'.repeat(6) };
  const finished = completed === planned;
  const ratio = completed / planned;
  // A rounded 99.9% must not claim that every piece has been completed.
  const percent = finished ? 100 : Math.min(99, Math.round(ratio * 100));
  const filled = finished ? 6 : Math.min(5, Math.round(ratio * 6));
  return { percent, bar: colors.map((color, index) => index < filled ? color : '⬜').join('') };
}

function progressText(row) {
  const { percent, bar } = cometaProgress(row.completed, row.planned);
  return percent === null ? 'Sem peças planejadas' : `${bar} ${percent}%`;
}

function pair(row) { return `${number(row.completed)}/${number(row.planned)}`; }

function validateTimestamp(value) {
  if (value === null) return;
  if (typeof value !== 'string' || !/(Z|[+-]\d{2}:\d{2})$/.test(value) || !Number.isFinite(Date.parse(value))) fail();
}

function requestedCells(cells) {
  if (!Array.isArray(cells) || !cells.length || cells.length > 100 || cells.some(cell => !identifier(cell))) fail('REPORT_RECIPIENT_CELL_DENIED');
  return [...new Set(cells)].sort(compare);
}

function projectSnapshot(snapshot, { cells, sector }) {
  const requested = requestedCells(cells);
  if (!object(snapshot) || snapshot.schema_version !== SCHEMA || !identifier(snapshot.sector_name)) fail();
  if (!object(sector) || !identifier(sector.id) || snapshot.sector_id !== sector.id) fail('REPORT_CELL_DENIED');
  if (!Array.isArray(snapshot.scope_cells) || snapshot.scope_cells.some(cell => !identifier(cell))
    || JSON.stringify([...snapshot.scope_cells].sort(compare)) !== JSON.stringify(requested)) fail('REPORT_CELL_DENIED');
  if (!Array.isArray(snapshot.lots) || !Array.isArray(snapshot.orders) || !validCount(snapshot.excluded_pending_batches)) fail();
  validateTimestamp(snapshot.source_updated_at);
  const lots = new Map();
  for (const row of snapshot.lots) {
    quantities(row);
    if (!identifier(row.batch_id) || !identifier(row.general_lot_code) || lots.has(row.batch_id)) fail();
    lots.set(row.batch_id, { batch_id: row.batch_id, code: label(row.general_lot_code), planned: row.planned, completed: row.completed, orders: [] });
  }
  const orders = new Map();
  const loads = new Map();
  const unassigned = [];
  for (const row of snapshot.orders) {
    quantities(row);
    if (!identifier(row.batch_id) || !identifier(row.order_number) || !lots.has(row.batch_id)
      || row.load_code !== null && !identifier(row.load_code) || orders.has(orderKey(row))) fail();
    const projected = { batch_id: row.batch_id, order_number: row.order_number, code: label(row.order_number),
      planned: row.planned, completed: row.completed, lotCode: lots.get(row.batch_id).code };
    orders.set(orderKey(row), projected);
    lots.get(row.batch_id).orders.push(projected);
    if (row.load_code === null) unassigned.push(projected);
    else {
      // A load can span several general lots. Only the order identity includes
      // its batch: the same load code in this sector is one dispatch group.
      const members = loads.get(row.load_code) || [];
      members.push(projected); loads.set(row.load_code, members);
    }
  }
  for (const lot of lots.values()) {
    if (sum(lot.orders, 'planned') !== lot.planned || sum(lot.orders, 'completed') !== lot.completed) fail('REPORT_SOURCE_CHANGED');
  }
  const totals = quantities(snapshot.totals);
  if (sum([...lots.values()], 'planned') !== totals.planned || sum([...lots.values()], 'completed') !== totals.completed
    || totals.lot_count !== lots.size || totals.order_count !== orders.size || totals.load_count !== loads.size) fail('REPORT_SOURCE_CHANGED');
  const orderSort = (left, right) => compare(left.order_number, right.order_number) || compare(left.lotCode, right.lotCode) || compare(left.batch_id, right.batch_id);
  return { sector: label(snapshot.sector_name), totals, excluded: snapshot.excluded_pending_batches,
    lots: [...lots.values()].sort((left, right) => compare(left.code, right.code) || compare(left.batch_id, right.batch_id)),
    loads: [...loads].sort(([left], [right]) => compare(left, right)).map(([code, members]) => ({ code: label(code),
      planned: sum(members, 'planned'), completed: sum(members, 'completed'),
      orders: [...members].sort(orderSort) })),
    unassigned: [...unassigned].sort(orderSort) };
}

/** Pure formatting of one complete, authorized database snapshot. No clock,
 * preview/send differences, client names, or silent list truncation. */
export function formatCometaProgressMessage(snapshot, options = {}) {
  const value = projectSnapshot(snapshot, options);
  const { totals } = value;
  const overall = cometaProgress(totals.completed, totals.planned);
  const lines = [`☄️ *Andamento dos lotes* | ${value.sector}`, '',
    `*Atendimento geral · ${overall.percent === null ? 'sem peças planejadas' : `${overall.percent}%`}*`,
    `${number(totals.completed)} de ${number(totals.planned)} peças concluídas`,
    `${plural(totals.lot_count, 'lote', 'lotes')} · ${plural(totals.order_count, 'pedido', 'pedidos')} · ${plural(totals.load_count, 'carga', 'cargas')}`];
  if (!value.lots.length) lines.push('', 'Nenhum lote com peças físicas contabilizáveis disponível neste setor.');
  if (value.lots.length) {
    lines.push('', '📦 *Atendimento por lote*');
    for (const lot of value.lots) lines.push(`${lot.code} ${progressText(lot)} · ${pair(lot)} peças`);
    lines.push('', '*Cargas e seus pedidos*');
    if (!value.loads.length) lines.push('Nenhuma carga cadastrada para os pedidos deste relatório.');
    const orderLine = order => {
      const { percent } = cometaProgress(order.completed, order.planned);
      return `📋 ${order.code} · Lote ${order.lotCode} · ${pair(order)} · ${percent === null ? 'sem peças planejadas' : `${percent}%`}`;
    };
    for (const load of value.loads) {
      const { percent } = cometaProgress(load.completed, load.planned);
      lines.push('', `🚚 Carga ${load.code} · ${percent === null ? 'sem peças planejadas' : `${percent}%`} · ${pair(load)} peças`,
        ...load.orders.map(orderLine));
    }
    if (value.unassigned.length) lines.push('', '*Pedidos sem carga cadastrada*', ...value.unassigned.map(orderLine));
  }
  if (value.excluded) lines.push('', `${plural(value.excluded, 'lote com base de peças ainda pendente ficou fora dos totais', 'lotes com base de peças ainda pendente ficaram fora dos totais')}.`);
  lines.push('', 'Peças concluídas / previstas. A barra fica totalmente preenchida ao atingir 100%.');
  // Projection refresh times may change without changing production. They are
  // metadata only: the frozen text depends on the actual quantities and scope.
  const text = lines.join('\n');
  // Complete order listings are a requirement. An oversized report must not
  // look complete while silently dropping a load or an individual order.
  if (text.length > COMETA_MESSAGE_LIMIT) fail('REPORT_MESSAGE_TOO_LONG');
  return { reportType: 'lot_progress', text, hasProduction: totals.planned > 0 };
}

const SUMMARY_LOTS = 10, SUMMARY_ORDERS = 5, SUMMARY_LENGTH = 3700, LISTED_LOTS = 12;
const started = row => row.completed > 0 && row.completed < row.planned;
const pending = row => row.planned - row.completed;
const missing = count => `${count === 1 ? 'falta' : 'faltam'} ${number(count)}`;
const summaryDate = value => /^\d{4}-\d{2}-\d{2}$/.test(value || '') && Number.isFinite(Date.parse(`${value}T12:00:00Z`)) ? value : null;
function listed(lots) {
  const codes = lots.slice(0, LISTED_LOTS).map(lot => lot.code), rest = lots.length - codes.length;
  if (rest) return `${codes.join(', ')} e mais ${number(rest)}`;
  return codes.length > 1 ? `${codes.slice(0, -1).join(', ')} e ${codes.at(-1)}` : codes[0];
}
// Idade do lote em dias de calendário (Brasília). Sem data confiável, a informação não aparece.
function openFor(date, today) {
  const days = date ? Math.round((Date.parse(`${today}T12:00:00Z`) - Date.parse(`${date}T12:00:00Z`)) / 86400000) : -1;
  return days < 0 ? null : days === 0 ? 'Aberto hoje' : `Aberto há ${plural(days, 'dia', 'dias')}`;
}

/** Resumo para leitura no celular: o que falta para fechar cada lote já iniciado, do mais
 * antigo para o mais novo. Só pedido com peça pendente entra; o resto vira contagem, sempre
 * com o número do que ficou de fora. `dates` = lotes com started_on/imported_on (opcional). */
export function formatLotSummaryMessage(snapshot, { dates = [], reference = new Date(), ...options } = {}) {
  const value = projectSnapshot(snapshot, options);
  const clock = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date(reference)).map(part => [part.type, part.value]));
  const today = `${clock.year}-${clock.month}-${clock.day}`;
  const known = new Map((Array.isArray(dates) ? dates : []).filter(object).map(lot => [lot.batch_id, summaryDate(lot.started_on) || summaryDate(lot.imported_on)]));
  // Zero peças prontas não quer dizer lote parado: corte e borda podem já ter rodado. Só é "não
  // iniciado" o lote que o sistema marca como programado; sem essa informação, diz só o que sabe.
  const states = new Map((Array.isArray(dates) ? dates : []).filter(object).map(lot => [lot.batch_id, lot.status]));
  const waiting = row => states.get(row.batch_id) === 'scheduled', running = row => states.get(row.batch_id) === 'in_progress';
  const loadOf = new Map(snapshot.orders.map(row => [orderKey(row), row.load_code]));
  const open = value.lots.filter(started).map(lot => ({ ...lot, date: known.get(lot.batch_id) || null }))
    .sort((left, right) => compare(left.date || '9999', right.date || '9999') || compare(left.code, right.code) || compare(left.batch_id, right.batch_id));
  const idle = value.lots.filter(lot => lot.planned && !lot.completed), done = value.lots.filter(lot => lot.planned && lot.completed === lot.planned);
  const blank = value.lots.filter(lot => !lot.planned);
  const head = ['☄️ *Andamento dos lotes*', `${value.sector} · posição de ${clock.day}/${clock.month} às ${clock.hour}:${clock.minute}`, ''];
  if (open.length) {
    const planned = sum(open, 'planned'), completed = sum(open, 'completed');
    const { percent } = cometaProgress(completed, planned);
    const filled = Math.min(9, Math.round(completed / planned * 10));
    head.push(`*${planned - completed === 1 ? 'Falta 1 peça' : `Faltam ${number(planned - completed)} peças`} para fechar ${plural(open.length, 'lote', 'lotes')}*`,
      `${'🟩'.repeat(filled)}${'⬜'.repeat(10 - filled)} ${percent}%`, `${number(completed)} de ${number(planned)} peças prontas`);
  } else head.push(value.lots.length ? idle.length ? '*Nenhum lote em andamento*' : done.length ? '*Todos os lotes estão concluídos*' : '*Nenhuma peça planejada nos lotes*' : 'Nenhum lote com peças disponível neste setor.');
  const lotLines = lot => {
    const orders = lot.orders.filter(order => pending(order) > 0).sort((left, right) => pending(right) - pending(left) || compare(left.code, right.code));
    const { percent } = cometaProgress(lot.completed, lot.planned);
    return ['', `📦 *Lote ${lot.code} · ${missing(pending(lot))}*`, [openFor(lot.date, today), `${percent}% pronto`].filter(Boolean).join(' · '),
      ...orders.slice(0, SUMMARY_ORDERS).map(order => {
        const load = loadOf.get(orderKey(order));
        return `📋 Pedido ${order.code} · ${load ? `🚚 Carga ${label(load)}` : 'sem carga'}: ${number(pending(order))}`;
      }), ...(orders.length > SUMMARY_ORDERS ? [`+ ${plural(orders.length - SUMMARY_ORDERS, 'pedido', 'pedidos')}`] : [])];
  };
  const tail = [];
  for (const [title, lots] of [['🔧 *Iniciados, sem peça pronta', idle.filter(running)], ['⏳ *Não iniciados', idle.filter(waiting)], ['⏳ *Sem peça pronta', idle.filter(lot => !running(lot) && !waiting(lot))]]) {
    if (lots.length) tail.push('', `${title} · ${plural(lots.length, 'lote', 'lotes')}*`, `${plural(sum(lots, 'planned'), 'peça', 'peças')}: ${listed(lots)}`);
  }
  if (done.length) tail.push('', `✅ *Concluídos · ${plural(done.length, 'lote', 'lotes')}*`, `${plural(sum(done, 'planned'), 'peça', 'peças')}: ${listed(done)}`);
  if (value.loads.length) {
    const ready = value.loads.filter(load => load.planned && load.completed === load.planned).length, going = value.loads.filter(started).length;
    const untouched = value.loads.filter(load => !load.completed && load.orders.every(waiting)).length, unfinished = value.loads.length - ready - going - untouched;
    tail.push('', `🚚 *${plural(value.loads.length, 'carga', 'cargas')}*`,
      `${number(ready)} ${ready === 1 ? 'pronta' : 'prontas'} · ${number(going)} em andamento`, [untouched || !unfinished ? plural(untouched, 'não iniciada', 'não iniciadas') : '', unfinished ? `${number(unfinished)} sem peça pronta` : ''].filter(Boolean).join(' · '));
    // Cabe na mesma linha quando só há um dos dois casos, que é o normal.
    if (!(untouched && unfinished)) tail.splice(-2, 2, tail.slice(-2).join(' · '));
  }
  if (value.unassigned.length) tail.push(...(value.loads.length ? [] : ['']), `${plural(value.unassigned.length, 'pedido', 'pedidos')} sem carga cadastrada`);
  if (blank.length) tail.push('', `${plural(blank.length, 'lote', 'lotes')} sem peças planejadas: ${listed(blank)}`);
  if (value.excluded) tail.push('', `${plural(value.excluded, 'lote ainda sem base de peças', 'lotes ainda sem base de peças')}, fora destes totais.`);
  // Uma mensagem só: se não couber, detalha menos lotes e diz quais ficaram só na contagem.
  for (let shown = Math.min(SUMMARY_LOTS, open.length); ; shown--) {
    const hidden = open.slice(shown);
    const text = [...head, ...open.slice(0, shown).flatMap(lotLines),
      ...(hidden.length ? ['', `📦 *+ ${plural(hidden.length, 'lote', 'lotes')} em andamento*`, `${missing(sum(hidden, 'planned') - sum(hidden, 'completed'))}: ${listed(hidden)}`] : []), ...tail].join('\n');
    if (text.length <= SUMMARY_LENGTH) return { reportType: 'lot_progress', text, hasProduction: value.totals.planned > 0 };
    if (!shown) fail('REPORT_MESSAGE_TOO_LONG');
  }
}

export async function fetchLotProgressSnapshot(client, { actor, cells, sector, selection } = {}) {
  const allowed = requestedCells(cells);
  if (!identifier(actor) || !identifier(sector?.id) || !object(selection)
    || ['profileId', 'contactId'].some(key => selection[key] != null && !identifier(selection[key]))
    || Boolean(identifier(selection.profileId)) === Boolean(identifier(selection.contactId))) fail('REPORT_RECIPIENT_DENIED');
  let response;
  try {
    response = await client.rpc('report_recipient_lot_progress_v1', { p_actor: actor, p_sector: sector.id,
      p_profile: selection.profileId || null, p_contact: selection.contactId || null, p_cells: allowed });
  } catch { fail(); }
  if (!object(response)) fail();
  const { data, error } = response;
  if (error) fail(typeof error.message === 'string' && /^(?:REPORT|WORKSPACE)_[A-Z_]{1,70}$/.test(error.message) ? error.message : 'REPORT_QUERY_INCOMPLETE');
  return data;
}

export async function fetchLotProgressMessage(client, options = {}) {
  return formatCometaProgressMessage(await fetchLotProgressSnapshot(client, options), { cells: requestedCells(options.cells), sector: options.sector });
}
