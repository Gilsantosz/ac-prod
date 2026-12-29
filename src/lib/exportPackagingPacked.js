import { downloadBlob } from '@/lib/reportBranding';
import { beginWorkspaceExport } from '@/lib/workspaceExportGuard';
import { REWORK_KINDS } from '@/lib/pcpRework.mjs';
import { stageCode, stageLabel } from '@/lib/collectionBlockedFlow';
import { dateTime, number, openPackagingPdf, pieceRow, plural, reportFilename, shortDateTime, text, TONES } from '@/lib/packagingPdf';

const ORIGINS = { promob: 'Arquivo do Promob', encerramento: 'Encerramento do lote' };
const percent = (part, total) => total > 0 ? Math.floor(part * 100 / total) : 0;
const loadName = code => code ? `Carga ${code}` : 'Sem carga vinculada';
const situation = row => row.packed >= row.pieces ? 'Tudo embalado' : row.packed > 0 ? `${percent(row.packed, row.pieces)}% embalado` : 'Nada embalado';

const missingStage = stage => !stage ? 'Sem etapa definida' : ['concluida', 'completed'].includes(stageCode(stage)) ? 'Produzida, sem leitura na Embalagem' : stageLabel(stage);

/** Peças, área e período de cada operador; baixas sem leitura entram pela origem. */
function summarizePackers(items) {
  const packers = new Map();
  for (const item of items) {
    const name = ORIGINS[item.source] || text(item.packed_by) || 'Leitura sem operador', at = item.packed_at ? new Date(item.packed_at).getTime() : null;
    const packer = packers.get(name) || { name, reading: !ORIGINS[item.source], pieces: 0, area: 0, first: null, last: null };
    packer.pieces += 1;
    packer.area += (Number(item.length) || 0) * (Number(item.width) || 0) * (Number(item.quantity) || 1) / 1e6;
    if (at != null) { packer.first = Math.min(packer.first ?? at, at); packer.last = Math.max(packer.last ?? at, at); }
    packers.set(name, packer);
  }
  return [...packers.values()].sort((a, b) => b.pieces - a.pieces || a.name.localeCompare(b.name, 'pt-BR'));
}

// `loaded` conta só peça embalada que já saiu; a que saiu sem leitura na Embalagem vem em `loaded_unpacked`.
export function buildPackagingPackedReport(data, { sector, generatedAt = new Date() } = {}) {
  if (!data?.batch_id || !Array.isArray(data.orders) || !data.totals) throw new Error('O servidor não confirmou os dados da embalagem.');
  const count = key => Number(data.totals[key]) || 0;
  const pieces = count('pieces'), packed = count('packed'), loaded = count('loaded'), whole = data.whole_lot === true;
  if (!packed) throw new Error(whole ? 'Nenhuma peça deste lote foi embalada ainda.' : 'Nenhuma peça desta carga foi embalada ainda.');
  const orders = data.orders.map(order => ({
    load: text(order.load_code), code: text(order.order), customer: text(order.customer) || 'Cliente não informado',
    pieces: Number(order.pieces) || 0, packed: Number(order.packed) || 0, loaded: Number(order.loaded) || 0, area: Number(order.area_m2) || 0, items: (order.items || []).map(pieceRow),
  }));
  const packers = summarizePackers(data.orders.flatMap(order => order.items || []));
  const times = packers.flatMap(packer => [packer.first, packer.last]).filter(value => value != null);
  const loads = new Map();
  for (const order of orders) {
    const load = loads.get(order.load) || { code: order.load, orders: 0, pieces: 0, packed: 0, loaded: 0, area: 0 };
    load.orders += 1; load.pieces += order.pieces; load.packed += order.packed; load.loaded += order.loaded; load.area += order.area;
    loads.set(order.load, load);
  }
  const lot = text(data.lot), loadCode = text(data.load_code), done = packed >= pieces;
  return {
    lot, loadCode, whole, title: loadCode ? `Carga ${loadCode}` : `Lote ${lot}`,
    scope: loadCode || (loads.size > 1 ? `Todas (${number(loads.size)})` : whole && [...loads.keys()][0] || 'Sem carga vinculada'),
    status: done ? { label: 'EMBALAGEM CONCLUÍDA', fill: TONES.done } : { label: 'EMBALAGEM EM ANDAMENTO', fill: TONES.attention },
    percent: percent(packed, pieces),
    rework: REWORK_KINDS[data.kind] ? { label: REWORK_KINDS[data.kind].short, original: text(data.original_lot) } : null,
    sector: text(sector?.name || sector?.display_name), generatedAt: generatedAt instanceof Date ? generatedAt : new Date(generatedAt),
    first: times.length ? Math.min(...times) : null, last: times.length ? Math.max(...times) : null,
    totals: { orders: count('orders'), customers: count('customers'), pieces, packed, loaded, dock: packed - loaded, missing: pieces - packed, area: count('area_m2'), loadedUnpacked: count('loaded_unpacked') },
    packers, orders, loads: loads.size > 1 ? [...loads.values()] : [],
    missingStages: (data.missing_stages || []).map(row => ({ stage: missingStage(row.stage), pieces: Number(row.pieces) || 0 })),
    filename: reportFilename(['embalagem', lot, loadCode ? `carga-${loadCode}` : !whole && 'sem-carga']),
  };
}

export async function createPackagingPackedPdf(report, options = {}) {
  const { totals } = report, operators = report.packers.filter(packer => packer.reading);
  const pdf = await openPackagingPdf({
    heading: 'RELATÓRIO DE EMBALAGEM', documentTitle: `Relatório de embalagem - ${report.title}`,
    running: `Relatório de embalagem | ${report.title}${report.loadCode ? ` | Lote ${report.lot}` : ''}`,
    status: report.status, statusNote: `${number(totals.packed)} de ${plural(totals.pieces, 'peça', 'peças')} | ${report.percent}%`,
    sector: report.sector, generatedAt: report.generatedAt,
  }, options);
  pdf.fields([
    ['Lote', report.lot], ['Carga', report.scope], ['Origem', report.rework ? `${report.rework.label} do lote ${report.rework.original}` : 'Produção do lote'],
    ['Início da embalagem', dateTime(report.first)], ['Última embalagem', dateTime(report.last)],
    ['Embalado por', operators.length > 1 ? `${number(operators.length)} operadores` : operators[0]?.name || report.packers[0].name],
    // Sem registro no sistema: espaço para preencher à mão.
    ['Volumes fechados', ''], ['Local de armazenagem / doca', ''], ['Conferido em', ''],
  ], 3);
  pdf.space(4);
  pdf.cards([['Pedidos', number(totals.orders)], ['Clientes', number(totals.customers)], ['Peças embaladas', number(totals.packed)],
    ['Faltam embalar', number(totals.missing), totals.missing > 0], ['Área embalada', `${number(totals.area, 2)} m²`]]);
  pdf.bar([{ label: 'Embaladas, já carregadas', value: totals.loaded, fill: TONES.done }, { label: 'Embaladas, na doca', value: totals.dock, fill: TONES.dock }, { label: 'Faltam embalar', value: totals.missing, fill: [203, 213, 225] }]);
  if (totals.loadedUnpacked > 0) {
    pdf.paragraph(`${plural(totals.loadedUnpacked, 'peça saiu', 'peças saíram')} no caminhão sem leitura na Embalagem e ${totals.loadedUnpacked === 1 ? 'conta' : 'contam'} aqui como não ${totals.loadedUnpacked === 1 ? 'embalada' : 'embaladas'}.`, { warning: true });
    pdf.space(3);
  }

  if (report.loads.length) {
    pdf.title('Resumo por carga');
    await pdf.table([
      { key: 'name', label: 'Carga', width: pdf.width - 20 - 21 - 22 - 20 - 24 - 32, bold: true }, { key: 'orders', label: 'Pedidos', width: 20, align: 'right' }, { key: 'pieces', label: 'Previstas', width: 21, align: 'right' },
      { key: 'packed', label: 'Embaladas', width: 22, align: 'right', bold: true }, { key: 'missing', label: 'Faltam', width: 20, align: 'right' }, { key: 'dock', label: 'Na doca', width: 24, align: 'right' }, { key: 'situation', label: 'Situação', width: 32 },
    ], report.loads.map(load => ({ name: loadName(load.code), orders: number(load.orders), pieces: number(load.pieces), packed: number(load.packed), missing: number(load.pieces - load.packed), dock: number(load.packed - load.loaded), situation: situation(load) })), { size: 8 });
    pdf.space(6);
  }
  pdf.title('Quem embalou');
  await pdf.table([
    { key: 'name', label: 'Operador ou origem da baixa', width: pdf.width - 22 - 26 - 32 - 32, bold: true }, { key: 'pieces', label: 'Peças', width: 22, align: 'right', bold: true },
    { key: 'area', label: 'Área m²', width: 26, align: 'right' }, { key: 'first', label: 'Primeira', width: 32, align: 'right' }, { key: 'last', label: 'Última', width: 32, align: 'right' },
  ], report.packers.map(packer => ({ name: packer.name, pieces: number(packer.pieces), area: number(packer.area, 2), first: shortDateTime(packer.first), last: shortDateTime(packer.last) })), { size: 8 });
  pdf.space(6);

  const showLoad = report.loads.length > 0;
  pdf.title('Resumo por pedido');
  await pdf.table([
    { key: 'code', label: 'Pedido', width: 28, bold: true }, ...(showLoad ? [{ key: 'load', label: 'Carga', width: 22 }] : []),
    { key: 'customer', label: 'Cliente', width: pdf.width - 28 - (showLoad ? 22 : 0) - 17 - 19 - 15 - 19 - 27 }, { key: 'pieces', label: 'Previstas', width: 17, align: 'right' },
    { key: 'packed', label: 'Embaladas', width: 19, align: 'right', bold: true }, { key: 'missing', label: 'Faltam', width: 15, align: 'right' }, { key: 'area', label: 'Área m²', width: 19, align: 'right' }, { key: 'situation', label: 'Situação', width: 27 },
  ], report.orders.map(order => ({ code: order.code, load: order.load || '-', customer: order.customer, pieces: number(order.pieces), packed: number(order.packed), missing: number(order.pieces - order.packed), area: number(order.area, 2), situation: situation(order) })), { size: 7.8 });
  pdf.space(6);

  if (totals.missing > 0) {
    pdf.title(`Faltam embalar: ${plural(totals.missing, 'peça', 'peças')}`, 'A lista peça a peça está na prévia do carregamento');
    await pdf.table([{ key: 'stage', label: 'Próxima etapa da peça', width: pdf.width - 30, bold: true }, { key: 'pieces', label: 'Peças', width: 30, align: 'right' }],
      [...report.missingStages, ...(totals.loadedUnpacked ? [{ stage: 'Saiu no caminhão sem leitura na Embalagem', pieces: totals.loadedUnpacked }] : [])].map(row => ({ stage: row.stage, pieces: number(row.pieces) })), { size: 8, headFill: TONES.attention });
    pdf.space(6);
  }
  await pdf.pieces(report.orders.filter(order => order.items.length), 'Peças embaladas');
  pdf.signatures('Conferência da embalagem', ['Responsável pela Embalagem', 'Conferente', 'Recebido pela Expedição']);
  return pdf.finish();
}

export async function exportPackagingPackedPdf(data, options = {}) {
  const assertWorkspace = beginWorkspaceExport();
  const report = buildPackagingPackedReport(data, options);
  const doc = await createPackagingPackedPdf(report, options);
  const blob = doc.output('blob');
  assertWorkspace();
  downloadBlob(blob, report.filename);
  return { filename: report.filename, pieces: report.totals.packed };
}
