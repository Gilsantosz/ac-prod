import { downloadBlob } from '@/lib/reportBranding';
import { beginWorkspaceExport } from '@/lib/workspaceExportGuard';
import { REWORK_KINDS } from '@/lib/pcpRework.mjs';
import { dateTime, dimensions, labelCode, number, openPackagingPdf, pieceRow, plural, reportFilename, text, TONES } from '@/lib/packagingPdf';

const STATUS = {
  concluido: { label: 'CARREGAMENTO CONCLUÍDO', fill: TONES.done },
  parcial: { label: 'CARREGAMENTO CONCLUÍDO - PARCIAL', fill: TONES.attention },
  reaberto: { label: 'CARREGAMENTO REABERTO', fill: TONES.neutral },
  previa: { label: 'PRÉVIA - NÃO CONCLUÍDO', fill: TONES.neutral },
};

export function buildPackagingLoadReport(data, { sector, generatedAt = new Date() } = {}) {
  if (!data?.batch_id || !Array.isArray(data.orders) || !data.totals) throw new Error('O servidor não confirmou os dados do carregamento.');
  const status = STATUS[data.status] ? data.status : 'previa';
  const title = data.load_code ? `Carga ${text(data.load_code)}` : `Lote ${text(data.lot)}`;
  const orders = data.orders.map(order => ({
    code: text(order.order), customer: text(order.customer) || 'Cliente não informado', place: text(order.place),
    pieces: Number(order.pieces) || 0, loaded: Number(order.loaded) || 0, area: Number(order.area_m2) || 0,
    items: (order.items || []).map(pieceRow),
    missing: (order.missing || []).map(item => ({ code: labelCode(text(item.code)), name: text(item.name), dimensions: dimensions(item),
      place: text(item.environment), situation: item.packed ? 'Embalada, não carregada' : 'Falta embalar' })),
  }));
  return {
    status, statusLabel: STATUS[status].label, title, lot: text(data.lot), loadCode: text(data.load_code), trip: Number(data.trip) || null,
    rework: REWORK_KINDS[data.kind] ? { label: REWORK_KINDS[data.kind].short, original: text(data.original_lot) } : null,
    sector: text(sector?.name || sector?.display_name), generatedAt: generatedAt instanceof Date ? generatedAt : new Date(generatedAt),
    completedAt: data.completed_at || null, completedBy: text(data.completed_by),
    transport: { carrier: text(data.carrier), driver: text(data.driver), plate: text(data.plate), seal: text(data.seal),
      volumes: data.volumes ? number(data.volumes) : '', weight: data.weight_kg ? `${number(data.weight_kg, Number(data.weight_kg) % 1 ? 1 : 0)} kg` : '' },
    notes: text(data.notes), reopened: data.reopened_at ? { at: data.reopened_at, reason: text(data.reopened_reason) } : null,
    previous: { trips: Number(data.previous_trips) || 0, pieces: Number(data.previously_loaded) || 0 },
    totals: { orders: Number(data.totals.orders) || 0, customers: Number(data.totals.customers) || 0, pieces: Number(data.totals.pieces) || 0,
      loaded: Number(data.totals.loaded) || 0, missing: Number(data.totals.missing) || 0, area: Number(data.totals.area_m2) || 0, unpacked: Number(data.totals.unpacked) || 0 },
    orders,
    filename: reportFilename(['carregamento', data.lot, data.load_code && `carga-${data.load_code}`, data.trip > 1 && `viagem-${data.trip}`, status === 'previa' && 'previa']),
  };
}

export async function createPackagingLoadPdf(report, options = {}) {
  const preview = report.status === 'previa', { totals } = report;
  const pdf = await openPackagingPdf({
    heading: 'RELATÓRIO DE CARREGAMENTO', documentTitle: `Relatório de carregamento - ${report.title}`,
    running: `Relatório de carregamento | ${report.title}${report.loadCode ? ` | Lote ${report.lot}` : ''}`,
    status: STATUS[report.status], sector: report.sector, generatedAt: report.generatedAt,
    statusNote: report.completedAt ? [dateTime(report.completedAt), report.completedBy].filter(Boolean).join(' | ') : '',
  }, options);
  pdf.fields([
    ['Carga', report.loadCode || 'Lote inteiro'], ['Lote', report.lot],
    ['Viagem', report.trip ? `${report.trip}ª${report.previous.trips ? ` (${plural(report.previous.pieces, 'peça já saiu', 'peças já saíram')})` : ''}` : 'Ainda não concluída'],
    ['Origem', report.rework ? `${report.rework.label} do lote ${report.rework.original}` : 'Produção do lote'],
  ], 4, { valueSize: 9 });
  // Em branco no sistema = espaço para preencher à mão na doca.
  pdf.fields([['Transportadora', report.transport.carrier], ['Motorista', report.transport.driver], ['Placa do veículo', report.transport.plate],
    ['Lacre', report.transport.seal], ['Volumes', report.transport.volumes], ['Peso total', report.transport.weight]], 3);
  pdf.space(4);
  pdf.cards([['Pedidos', number(totals.orders)], ['Clientes', number(totals.customers)], [preview ? 'Peças embaladas' : 'Peças carregadas', number(totals.loaded)],
    ['Peças faltando', number(totals.missing), totals.missing > 0], [preview ? 'Área embalada' : 'Área carregada', `${number(totals.area, 2)} m²`]]);
  if (report.reopened) {
    pdf.paragraph(`Reaberto em ${dateTime(report.reopened.at)}. Motivo: ${report.reopened.reason}. Este documento não vale como carregamento concluído.`, { bold: true, warning: true });
    pdf.space(2);
  }
  if (totals.unpacked > 0) {
    pdf.paragraph(`${plural(totals.unpacked, 'peça seguiu', 'peças seguiram')} sem leitura na Embalagem, por decisão de quem concluiu a carga.`, { warning: true });
    pdf.space(2);
  }

  pdf.title('Resumo por pedido');
  const hasPlace = report.orders.some(order => order.place);
  await pdf.table([
    { key: 'code', label: 'Pedido', width: 30, bold: true }, { key: 'customer', label: 'Cliente', width: hasPlace ? 52 : pdf.width - 30 - 76 },
    ...(hasPlace ? [{ key: 'place', label: 'Destino', width: pdf.width - 30 - 52 - 76 }] : []),
    { key: 'pieces', label: 'Previstas', width: 18, align: 'right' }, { key: 'loaded', label: preview ? 'Embaladas' : 'Carregadas', width: 20, align: 'right', bold: true },
    { key: 'missing', label: 'Faltam', width: 17, align: 'right' }, { key: 'area', label: 'Área m²', width: 21, align: 'right' },
  ], report.orders.map(order => ({ ...order, pieces: number(order.pieces), loaded: number(order.loaded), missing: number(order.pieces - order.loaded), area: number(order.area, 2) })), { size: 8 });
  pdf.space(6);

  const loadedOrders = report.orders.filter(order => order.items.length);
  if (loadedOrders.length) await pdf.pieces(loadedOrders, preview ? 'Peças embaladas' : 'Peças carregadas');

  const missing = report.orders.flatMap(order => order.missing.map(item => ({ ...item, order: order.code })));
  if (missing.length) {
    pdf.space(2);
    pdf.title(preview ? `Peças que ainda faltam (${number(missing.length)})` : `Peças que não foram carregadas (${number(missing.length)})`, preview ? '' : 'Ficam para a próxima viagem');
    await pdf.table([
      { key: 'order', label: 'Pedido', width: 28, bold: true }, { key: 'code', label: 'Código', width: 25 }, { key: 'name', label: 'Peça', width: pdf.width - 28 - 25 - 30 - 28 - 32 },
      { key: 'place', label: 'Ambiente', width: 30 }, { key: 'dimensions', label: 'Medidas', width: 28 }, { key: 'situation', label: 'Situação', width: 32 },
    ], missing, { headFill: TONES.attention });
    pdf.space(4);
  }
  if (report.notes) { pdf.title('Observações'); pdf.paragraph(report.notes, { size: 8.5 }); pdf.space(3); }
  pdf.signatures('Conferência e entrega da carga', ['Conferente da Embalagem', 'Responsável pela Expedição', 'Motorista / Transportadora']);
  return pdf.finish();
}

export async function exportPackagingLoadPdf(data, options = {}) {
  const assertWorkspace = beginWorkspaceExport();
  const report = buildPackagingLoadReport(data, options);
  const doc = await createPackagingLoadPdf(report, options);
  const blob = doc.output('blob');
  assertWorkspace();
  downloadBlob(blob, report.filename);
  return { filename: report.filename, pieces: report.totals.loaded };
}
