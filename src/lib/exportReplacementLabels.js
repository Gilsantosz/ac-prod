import { getCanonicalReplacementOrder } from './replacementCanonicalService';
import { replacementDisplayPiece } from './replacementPieceModel';
import { buildPieceLabelData } from './pieceLabelModel';
import { createPieceLabelBitmaps, createPieceLabelPrintPages, createPieceLabelsPdf } from './exportPieceLabels';
import { isChromePrinting, labelsToZpl, printDirect, stationPrinterLabel } from './labelPrinting/stationPrinter.js';
import { stationPrintClient } from './labelPrinting/directPrint.js';
import { printLabelsSilently, printWithChrome } from './labelPrinting/chromePrint.js';
import { loadReplacementLabelSources } from './replacementPieceDrawingService';
import { loadPieceLabelDrawings } from './pieceLabelDrawingService';
import { recordReplacementLabelPrint } from './replacementLabelService';
import { beginWorkspaceExport } from './workspaceExportGuard';
import { retainPieceLabelPdf } from './pieceLabelPrint.mjs';
import { pieceLabelPageFormat } from './pieceLabelFormat.mjs';

export async function prepareReplacementLabels(orders, { generatedAt = new Date() } = {}) {
  const assertWorkspace = beginWorkspaceExport();
  if (!orders?.length || orders.length > 200) throw new Error('Selecione entre 1 e 200 reposições.');
  if (new Set(orders.map(order => order.id)).size !== orders.length) throw new Error('A mesma reposição foi selecionada mais de uma vez.');
  const canonical = [];
  for (const order of orders) {
    const current = await getCanonicalReplacementOrder(order.id);
    assertWorkspace();
    if (current.status === 'cancelled') throw new Error('Ordem cancelada: impressão bloqueada.');
    const piece = replacementDisplayPiece(current);
    if (!piece.traceability_code && !piece.machining_code) throw new Error('A reposição não possui código de rastreabilidade nem usinagem. Confira o cadastro.');
    canonical.push(current);
  }
  const warnings = [];
  let sources = [];
  try { sources = await loadReplacementLabelSources(canonical); }
  catch { warnings.push('Origem PCP indisponível. As etiquetas usam os dados cadastrados e um esquema não oficial.'); }
  assertWorkspace();
  const pieces = canonical.map(order => {
    const p = replacementDisplayPiece(order);
    return { ...p, id: order.original_piece.id, pcp_import_batch_id: order.original_piece.pcp_import_batch_id,
      traceability_code: order.original_piece.traceability_code, is_replacement: true };
  });
  const labels = buildPieceLabelData({ pieces, generatedAt, start: 1, total: pieces.length }, sources);
  labels.forEach((label,index) => {
    const trace = replacementDisplayPiece(canonical[index]).traceability_code;
    const physical = Boolean(trace) && !/^(MARCENARIA-|PCP-SEM-ETIQUETA-)/.test(trace);
    label.RASTREABILIDADE = physical ? trace : '';
    label.IDENTIFICACAO_INTERNA = physical ? '' : trace;
  });
  const drawings = await loadPieceLabelDrawings(labels, assertWorkspace);
  assertWorkspace();
  return { labels, orders: canonical, warnings: [...warnings,...drawings.warnings] };
}

/**
 * Impressão direta da estação (sem PDF). Mesma etiqueta e mesmo registro
 * autorizado do PDF. Zebra Browser Print: conferir a impressora, registrar cada
 * via e só então enviar a ZPL. Impressão automática do Chrome: registrar e
 * imprimir a etiqueta vetorial na impressora padrão do Windows.
 */
export async function printReplacementLabelsDirect(orders, {
  choice, client = stationPrintClient(), reprintReason = null, reprintReasonDetails = null, onStep, printPages = printLabelsSilently,
} = {}) {
  const chrome = isChromePrinting(choice);
  if (!chrome && !choice?.device) throw new Error('Escolha a impressora desta estação antes de imprimir direto.');
  const assertWorkspace = beginWorkspaceExport();
  const prepared = await prepareReplacementLabels(orders);
  const artwork = chrome
    ? await createPieceLabelPrintPages(prepared.labels, globalThis.document)
    : labelsToZpl(await createPieceLabelBitmaps(prepared.labels, { feedOrientation: choice.feedOrientation }), choice);
  assertWorkspace();
  const receipts = [];
  const register = async printerName => {
    for (const order of prepared.orders) {
      assertWorkspace();
      receipts.push(await recordReplacementLabelPrint({ replacementOrderId: order.id, reprintReason, reprintReasonDetails, printerName }));
    }
  };
  try {
    if (chrome) await printWithChrome({ choice, pages: artwork, register, print: printPages, onStep });
    else await printDirect({ client, choice, zpl: artwork, onStep, register });
  } catch (error) {
    if (receipts.length && !error.registeredBeforeFailure) {
      const partial = new Error(`${error.message} ${receipts.length} via(s) já registrada(s); nada foi enviado à impressora. Confira o histórico antes de tentar novamente.`);
      partial.registeredBeforeFailure = false;
      throw partial;
    }
    throw error;
  }
  return { records: prepared.labels.length, warnings: prepared.warnings, receipts, printerName: stationPrinterLabel(choice) };
}

/** Same physical PDF renderer as Consultation, with a separately authorized replacement print ledger. */
export async function exportReplacementLabels(orders, { feedOrientation = 'wide', reprintReason = null, reprintReasonDetails = null } = {}) {
  const assertWorkspace = beginWorkspaceExport();
  const viewer = window.open('about:blank', '_blank');
  if (!viewer) throw new Error('Permita a nova aba de PDF para escolher a impressora. Nenhum arquivo foi baixado.');
  viewer.opener = null;
  viewer.document.title = 'Preparando etiquetas de reposição';
  viewer.document.body.textContent = 'Preparando etiquetas com dados reais e códigos vetoriais…';
  let registered = 0;
  try {
    const prepared = await prepareReplacementLabels(orders);
    // Preflight every barcode/page before writing the internal print ledger.
    await createPieceLabelsPdf(prepared.labels, { feedOrientation });
    assertWorkspace();
    if (viewer.closed) throw new Error('A aba do PDF foi fechada. Nenhuma via foi registrada.');
    const receipts = [];
    for (let index = 0; index < prepared.orders.length; index++) {
      assertWorkspace();
      const receipt = await recordReplacementLabelPrint({ replacementOrderId: prepared.orders[index].id,
        reprintReason, reprintReasonDetails, printerName: 'PDF 105 × 90 mm / seleção no visualizador' });
      registered++;
      receipts.push(receipt);
    }
    const doc = await createPieceLabelsPdf(prepared.labels, { feedOrientation });
    assertWorkspace();
    if (viewer.closed) throw new Error('A aba do PDF foi fechada antes de abrir as etiquetas.');
    const url = URL.createObjectURL(doc.output('blob'));
    try { viewer.location.replace(url); } catch (error) { URL.revokeObjectURL(url); throw error; }
    retainPieceLabelPdf(viewer, url);
    return { records: prepared.labels.length, warnings: prepared.warnings, receipts, pageFormat: pieceLabelPageFormat(feedOrientation) };
  } catch (error) {
    if (!viewer.closed) viewer.close();
    if (registered) throw new Error(`${error.message} ${registered} via(s) já registrada(s); o PDF não foi aberto. Confira o histórico antes de tentar novamente.`);
    throw error;
  }
}
