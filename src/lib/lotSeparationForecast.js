// Previsão de qual pedido do lote fica pronto primeiro para a separação.
//
// Cada pedido traz, por etapa produtiva, as peças restantes e os minutos
// estimados (modelo aprendido/base do acompanhamento). Como as células são
// compartilhadas entre os pedidos, a previsão simula uma fila por célula:
// os pedidos com menos trabalho restante passam primeiro (menor tempo restante),
// e a peça só termina a etapa seguinte depois da anterior do mesmo pedido.
// Peças especiais (marcenaria, réguas, pivotantes, grandes…) entram pela etapa
// de marcenaria e pela contagem da Consulta; no modo "só normais" a marcenaria
// sai da conta e o pedido conta como pronto quando as peças normais terminam.

const SEPARATION_STAGES = new Set(['separation', 'packaging', 'shipping', 'expedition', 'loading']);
const SPECIAL_STAGES = new Set(['joinery']);
const num = value => {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
};

/** Minutos por peça de cada etapa, a partir dos próprios pedidos do lote (mediana). */
function stageRates(clientLots) {
  const samples = new Map();
  for (const lot of clientLots) for (const stage of lot.stages || []) {
    const remaining = num(stage.remaining_pieces);
    const minutes = num(stage.estimated_remaining_minutes);
    if (!remaining || !minutes) continue;
    if (!samples.has(stage.stage_code)) samples.set(stage.stage_code, []);
    samples.get(stage.stage_code).push(minutes / remaining);
  }
  const rates = new Map();
  for (const [code, values] of samples) {
    values.sort((a, b) => a - b);
    rates.set(code, values[Math.floor(values.length / 2)]);
  }
  return rates;
}

// Tempo base por peça especial na marcenaria quando o lote ainda não tem amostra.
export const DEFAULT_SPECIAL_MINUTES_PER_PIECE = 5;

function pendingStages(lot, rates, { includeSpecial, specialPending = 0 }) {
  const stages = (lot.stages || [])
    .filter(stage => !SEPARATION_STAGES.has(stage.stage_code) && (includeSpecial || !SPECIAL_STAGES.has(stage.stage_code)))
    .map(stage => {
      const remaining = num(stage.remaining_pieces ?? (num(stage.required_pieces) - num(stage.completed_pieces)));
      const rate = rates.get(stage.stage_code) || 1;
      const minutes = remaining ? (num(stage.estimated_remaining_minutes) || remaining * rate) : 0;
      return { code: stage.stage_code, label: stage.stage_label || stage.stage_code, order: Number(stage.stage_order) || 0,
        remaining, minutes, perPiece: remaining ? minutes / remaining : 0 };
    });
  // Especiais pendentes que ainda não chegaram à marcenaria no roteiro (ex.: Sorrento no corte)
  // também vão passar por ela: soma esse trabalho na fila da marcenaria.
  if (includeSpecial && specialPending > 0) {
    const joinery = stages.find(stage => stage.code === 'joinery');
    const extra = specialPending - (joinery?.remaining || 0);
    if (extra > 0) {
      const rate = rates.get('joinery') || DEFAULT_SPECIAL_MINUTES_PER_PIECE;
      if (joinery) {
        joinery.remaining += extra; joinery.minutes += extra * rate; joinery.perPiece = joinery.minutes / joinery.remaining;
      } else {
        const last = Math.max(0, ...stages.map(stage => stage.order));
        stages.push({ code: 'joinery', label: 'Marcenaria (especiais)', order: last + 0.5, remaining: extra, minutes: extra * rate, perPiece: rate });
      }
    }
  }
  return stages.sort((a, b) => a.order - b.order);
}

/**
 * @param {Array} clientLots pedidos do lote geral (acompanhamento)
 * @param {Object} specials resposta de get_lot_special_pieces_v1 (.lots por lot_id)
 * @param {{ includeSpecial?: boolean }} options
 */
export function forecastSeparationOrder(clientLots = [], specials = null, { includeSpecial = true } = {}) {
  const rates = stageRates(clientLots);
  const lots = clientLots.map(lot => {
    const special = specials?.lots?.[lot.lot_id] || null;
    const specialPending = num(special?.special_pending_quantity) + num(special?.replacement_special_pending_quantity);
    const stages = pendingStages(lot, rates, { includeSpecial, specialPending });
    const normalPending = special ? num(special.normal_pending_quantity) : null;
    const productionDone = includeSpecial
      ? (Boolean(lot.ready_for_separation) && !specialPending) || stages.every(stage => !stage.remaining)
      : normalPending === 0 || stages.every(stage => !stage.remaining);
    return {
      lot, special, stages, specialPending, normalPending, productionDone,
      work: stages.reduce((sum, stage) => sum + stage.minutes, 0),
      blocked: num(lot.blocked_pieces), rework: num(lot.rework_pieces),
      replacement: num(lot.replacement_pending_pieces ?? lot.replacement_pieces),
    };
  });

  // Fila por célula: menor trabalho restante primeiro; empate → menos especiais pendentes.
  const queue = lots.filter(item => !item.productionDone)
    .sort((a, b) => a.work - b.work || a.specialPending - b.specialPending || String(a.lot.lot_code).localeCompare(String(b.lot.lot_code)));
  const stageFree = new Map();
  for (const item of queue) {
    let previousEnd = 0;
    let bottleneck = null;
    for (const stage of item.stages) {
      if (!stage.minutes) continue;
      const queued = stageFree.get(stage.code) || 0;
      const end = Math.max(queued + stage.minutes, previousEnd + stage.perPiece);
      stageFree.set(stage.code, queued + stage.minutes);
      // Onde o pedido mais espera na fila de outros pedidos.
      if (!bottleneck || queued > bottleneck.wait) bottleneck = { label: stage.label, wait: queued };
      previousEnd = end;
    }
    item.etaMinutes = previousEnd;
    item.lastStage = [...item.stages].reverse().find(stage => stage.remaining)?.label || null;
    item.waitingAt = bottleneck?.wait > 1 ? bottleneck.label : null;
  }
  for (const item of lots) if (item.productionDone) item.etaMinutes = 0;

  const ranked = lots.sort((a, b) => {
    // Pedido pronto sem pendência de reposição/retrabalho/bloqueio sai antes.
    const issueA = a.blocked + a.rework > 0 ? 1 : 0;
    const issueB = b.blocked + b.rework > 0 ? 1 : 0;
    return a.etaMinutes - b.etaMinutes || issueA - issueB || num(b.lot.progress_percent) - num(a.lot.progress_percent);
  });
  return ranked.map((item, index) => ({
    position: index + 1,
    lotId: item.lot.lot_id,
    lotCode: item.lot.lot_code || item.lot.order_number || '—',
    customer: item.lot.customer_name || '',
    totalPieces: num(item.lot.total_pieces),
    progress: Number(item.lot.progress_percent) || 0,
    etaMinutes: Math.round(item.etaMinutes),
    ready: item.productionDone,
    remainingByStage: item.stages.filter(stage => stage.remaining).map(stage => ({ label: stage.label, pieces: stage.remaining })),
    lastStage: item.lastStage || null,
    waitingAt: item.waitingAt || null,
    specialQuantity: item.special ? num(item.special.special_quantity) : null,
    specialPending: item.special ? item.specialPending : null,
    normalPending: item.normalPending,
    specialCategories: item.special?.categories || {},
    blocked: item.blocked, rework: item.rework, replacement: item.replacement,
  }));
}

function groupForecast(ranked, keyOf, labelOf) {
  const groups = new Map();
  for (const item of ranked) {
    const key = keyOf(item);
    const group = groups.get(key) || { key, label: labelOf(item, key), orders: [], etaMinutes: 0, ready: true,
      specialPending: 0, specialKnown: true, slowest: null };
    group.orders.push(item);
    if (item.etaMinutes >= group.etaMinutes) { group.etaMinutes = item.etaMinutes; if (!item.ready) group.slowest = item; }
    group.ready = group.ready && item.ready;
    if (item.specialPending == null) group.specialKnown = false; else group.specialPending += item.specialPending;
    groups.set(key, group);
  }
  return [...groups.values()];
}

const byReadyThenEta = (a, b) => Number(b.ready) - Number(a.ready) || a.etaMinutes - b.etaMinutes;

/** Capas (cliente): a capa fica pronta quando o último pedido dela fica pronto. */
export function groupForecastByCover(ranked = []) {
  return groupForecast(ranked, item => item.customer || `Pedido ${item.lotCode}`, (item, key) => key)
    .sort((a, b) => byReadyThenEta(a, b) || a.label.localeCompare(b.label, 'pt-BR'));
}

export const NO_LOAD_KEY = '';

/**
 * Cargas do plano de corte: a carga fica completa quando todos os pedidos dela
 * ficam prontos. Pedidos sem carga na planilha ficam juntos no fim.
 * @param {Object<string,string>} loadsByLot código da carga por lot_id
 */
export function groupForecastByLoad(ranked = [], loadsByLot = {}) {
  return groupForecast(ranked, item => String(loadsByLot?.[item.lotId] || NO_LOAD_KEY),
    (item, key) => (key ? `Carga ${key}` : 'Sem carga na planilha'))
    .sort((a, b) => Number(!a.key) - Number(!b.key) || byReadyThenEta(a, b)
      || a.key.localeCompare(b.key, 'pt-BR', { numeric: true }));
}

export const SPECIAL_CATEGORY_LABELS = {
  joinery: 'Marcenaria especial', regua: 'Réguas', sorrento: 'Sorrento', pivotante: 'Pivotante', gallardo: 'Gallardo',
  maranello: 'Maranelo', tamburato: 'Tamburato', paileo: 'Paileo', painel_edi: 'Painel EDI', mao_amiga: 'Mão amiga',
  mao_francesa: 'Mão francesa', filete_miranda: 'Filete Miranda', large: 'Peças grandes', borda_curva: 'Borda curva',
};

/** Lista "Réguas 14 (2 pend.)" ordenada pela quantidade. Marcenaria especial é o total e fica à parte. */
export function specialCategoryItems(categories = {}) {
  return Object.entries(categories || {})
    .filter(([code, value]) => code !== 'joinery' && num(value?.quantity) > 0)
    .map(([code, value]) => ({ code, label: SPECIAL_CATEGORY_LABELS[code] || code, quantity: num(value.quantity), pending: num(value.pending) }))
    .sort((a, b) => b.quantity - a.quantity);
}
