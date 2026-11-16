// The caller must supply its existing authorized sector client. Batch-wide
// tracking RPCs deliberately stay out of this report: their totals span cells.
const PAGE_SIZE = 200;
const ROW_LIMIT = 1000;
const LOT_LIMIT = 20;
const LOT_COLUMNS = 'id,lot_code,current_cell,current_stage,status,planned_quantity,updated_at';
const FACT_COLUMNS = 'reading_id,lot_id,cell_name,step_code_canonico,quantity,unit_of_measure,read_at,status';
const statusLabels = { planned: 'Planejado', released: 'Liberado', in_progress: 'Em andamento', in_production: 'Em produção', blocked: 'Bloqueado', partial: 'Parcial', ready_to_pack: 'Pronto para embalar', packaging: 'Em embalagem', packed: 'Embalado', waiting_shipping: 'Aguardando expedição' };
const stageLabels = { imported: 'Importado', planned: 'Planejamento', cut: 'Corte', cutting: 'Corte', edge: 'Borda', edging: 'Borda', drill: 'Furação', drilling: 'Furação', cnc: 'Usinagem CNC', joinery: 'Marcenaria', separation: 'Separação', packaging: 'Embalagem', shipping: 'Expedição', completed: 'Concluído' };
const terminal = new Set(['cancelled', 'canceled', 'shipped', 'completed']);
const text = (value, max = 80) => String(value ?? '').replace(/[\u0000-\u001f\u007f*`_]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
const stage = value => stageLabels[value] || text(value, 45) || 'Não informada';
const number = value => new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 3 }).format(value);
const unit = value => ({ pecas: 'peças', peças: 'peças', pieces: 'peças', chapas: 'chapas', sheets: 'chapas', m2: 'm²', 'm²': 'm²', metros: 'metros', m: 'metros', un: 'unidades', unidades: 'unidades' }[value] || text(value, 24) || 'unidade não informada');
const compare = (a, b) => a < b ? -1 : a > b ? 1 : 0;
const validTime = value => typeof value === 'string' && /(Z|[+-]\d{2}:\d{2})$/.test(value) && Number.isFinite(Date.parse(value)) ? Date.parse(value) : null;
const timestamp = instant => new Intl.DateTimeFormat('pt-BR', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }).format(new Date(instant));

async function boundedRows(factory, identity) {
  const rows = []; const ids = new Set(); let total = null;
  for (let offset = 0; offset <= ROW_LIMIT; offset += PAGE_SIZE) {
    // One sentinel distinguishes a complete 1,000-row result from truncation.
    const end = offset === ROW_LIMIT ? offset : offset + PAGE_SIZE - 1;
    const { data, error, count } = await factory().range(offset, end);
    if (error || !Array.isArray(data) || data.length > end - offset + 1) throw new Error('REPORT_QUERY_INCOMPLETE');
    if (Number.isSafeInteger(count) && count >= 0) {
      if (total !== null && total !== count) throw new Error('REPORT_SOURCE_CHANGED');
      total = count;
    }
    if (offset === ROW_LIMIT) {
      if (total !== null && (data.length ? total <= rows.length : total !== rows.length)) throw new Error('REPORT_QUERY_INCOMPLETE');
      return { rows, truncated: data.length > 0, total: total ?? (data.length ? null : rows.length) };
    }
    for (const row of data) {
      if (!row || typeof row[identity] !== 'string' || !row[identity] || ids.has(row[identity])) throw new Error('REPORT_QUERY_INCOMPLETE');
      ids.add(row[identity]); rows.push(row);
    }
    if (data.length < PAGE_SIZE) {
      if (total !== null && total !== rows.length) throw new Error('REPORT_QUERY_INCOMPLETE');
      return { rows, truncated: false, total: rows.length };
    }
  }
  throw new Error('REPORT_QUERY_INCOMPLETE');
}

/** Current operational status, never a historical snapshot or a whole-lot %.
 * Quantities are approved reading volumes by authorized stage/cell/unit; repeat
 * production cycles are not presented as unique completed pieces.
 */
export async function fetchLotProgressMessage(client, { cells, sector, reference: _reference } = {}) {
  if (!Array.isArray(cells) || !cells.length || cells.some(cell => typeof cell !== 'string' || !cell.trim())) throw new Error('REPORT_RECIPIENT_CELL_DENIED');
  const allowed = [...new Set(cells)].sort(); const allowedSet = new Set(allowed);
  const lots = await boundedRows(() => client.from('production_lots').select(LOT_COLUMNS, { count: 'exact' })
    .in('current_cell', allowed).not('status', 'in', '(cancelled,canceled,shipped,completed)').order('lot_code').order('id'), 'id');
  if (lots.rows.some(row => !allowedSet.has(row.current_cell) || terminal.has(row.status))) throw new Error('REPORT_CELL_DENIED');
  const selected = [...lots.rows].sort((a, b) => compare(String(a.lot_code), String(b.lot_code)) || compare(a.id, b.id)).slice(0, LOT_LIMIT);
  const title = ['LeoFlow — Andamento dos lotes', ...(sector?.name ? [`Setor: ${text(sector.name, 100)}`] : []), 'Situação atual • recorte parcial pelas células autorizadas'];
  if (!selected.length) return { reportType: 'lot_progress', text: [...title, 'Nenhum lote ativo com célula atual neste recorte.'].join('\n'), hasProduction: false };
  const selectedIds = new Set(selected.map(row => row.id));
  const facts = await boundedRows(() => client.from('collection_stage_facts').select(FACT_COLUMNS, { count: 'exact' })
    .in('lot_id', [...selectedIds]).in('cell_name', allowed).eq('status', 'approved').order('reading_id'), 'reading_id');
  if (facts.rows.some(row => !selectedIds.has(row.lot_id) || !allowedSet.has(row.cell_name) || row.status !== 'approved')) throw new Error('REPORT_CELL_DENIED');
  const aggregates = new Map(); const invalidLots = new Set();
  for (const row of facts.rows) {
    const quantity = typeof row.quantity === 'number' ? row.quantity : typeof row.quantity === 'string' && row.quantity.trim() ? Number(row.quantity) : NaN;
    if (!Number.isFinite(quantity) || quantity <= 0 || !row.unit_of_measure) { invalidLots.add(row.lot_id); continue; }
    const key = JSON.stringify([row.lot_id, row.cell_name, row.step_code_canonico || '', row.unit_of_measure]);
    const aggregate = aggregates.get(key) || { lot: row.lot_id, cell: row.cell_name, stage: row.step_code_canonico, unit: row.unit_of_measure, quantity: 0 };
    aggregate.quantity += quantity;
    if (!Number.isFinite(aggregate.quantity)) invalidLots.add(row.lot_id);
    aggregates.set(key, aggregate);
  }
  const times = [...selected.map(row => row.updated_at), ...facts.rows.map(row => row.read_at)].map(validTime).filter(value => value !== null);
  if (times.length) title.push(`Última atualização nos registros consultados: ${timestamp(Math.max(...times))} (São Paulo).`);
  title.push('Volumes de leituras aprovadas acumuladas; não representam peças únicas nem avanço completo do lote.');
  if (facts.truncated) title.push('Consulta parcial: mais de 1.000 leituras; totais por etapa não exibidos.');
  const blocks = [];
  for (const lot of selected) {
    const block = [`Lote ${text(lot.lot_code) || 'sem código'} • ${statusLabels[lot.status] || 'Situação não informada'}`,
      `Célula atual: ${text(lot.current_cell)} • Etapa: ${stage(lot.current_stage)}`];
    const planned = Number(lot.planned_quantity);
    if (lot.planned_quantity !== null && lot.planned_quantity !== undefined && Number.isSafeInteger(planned) && planned > 0) block.push(`Quantidade planejada no cadastro: ${number(planned)} unidades.`);
    const rows = [...aggregates.values()].filter(row => row.lot === lot.id).sort((a, b) => compare(a.cell, b.cell) || compare(String(a.stage), String(b.stage)) || compare(a.unit, b.unit));
    if (!facts.truncated && !invalidLots.has(lot.id)) {
      for (const row of rows.slice(0, 2)) block.push(`Leituras aprovadas • ${text(row.cell, 60)} / ${stage(row.stage)}: ${number(row.quantity)} ${unit(row.unit)}.`);
      if (rows.length > 2) block.push(`Mais ${rows.length - 2} combinações de etapa/unidade no recorte.`);
      if (!rows.length) block.push('Sem leituras aprovadas disponíveis no recorte.');
    } else if (invalidLots.has(lot.id)) block.push('Volume indisponível: há leituras sem quantidade/unidade válida.');
    const candidate = block.join('\n');
    if ([...title, ...blocks, candidate].join('\n\n').length > 11_300) break;
    blocks.push(candidate);
  }
  const footer = [];
  if (lots.total !== null && lots.total > blocks.length) footer.push(`Exibidos ${blocks.length} de ${number(lots.total)} lotes ativos no recorte; ${number(lots.total - blocks.length)} não exibidos.`);
  else if (lots.truncated) footer.push(`Exibidos ${blocks.length} lotes; pelo menos ${number(lots.rows.length + 1 - blocks.length)} outros não exibidos. Total exato indisponível.`);
  if (lots.truncated) footer.push('Consulta limitada aos primeiros 1.000 lotes; há outros lotes além desse limite.');
  footer.push('Progresso global não calculado: outras células e etapas podem estar fora deste recorte.');
  return { reportType: 'lot_progress', text: [...title, '', ...blocks.flatMap(block => [block, '']), ...footer].join('\n'), hasProduction: blocks.length > 0 };
}
