import { beforeEach, describe, expect, it, vi } from 'vitest';
const mocks = vi.hoisted(() => ({ canonical: vi.fn(), sources: vi.fn(), draw: vi.fn(), pdf: vi.fn(), record: vi.fn(), retain: vi.fn(), bitmaps: vi.fn(), pages: vi.fn() }));
vi.mock('./replacementCanonicalService', () => ({ getCanonicalReplacementOrder: mocks.canonical }));
vi.mock('./replacementPieceDrawingService', () => ({ loadReplacementLabelSources: mocks.sources }));
vi.mock('./pieceLabelDrawingService', () => ({ loadPieceLabelDrawings: mocks.draw }));
vi.mock('./orderConsultationService', () => ({ loadPieceLabelSources: vi.fn() }));
vi.mock('./exportPieceLabels', () => ({ createPieceLabelsPdf: mocks.pdf, createPieceLabelBitmaps: mocks.bitmaps, createPieceLabelPrintPages: mocks.pages }));
vi.mock('./replacementLabelService', () => ({ recordReplacementLabelPrint: mocks.record }));
vi.mock('./pieceLabelPrint.mjs', () => ({ retainPieceLabelPdf: mocks.retain }));
import { prepareReplacementLabels, exportReplacementLabels, printReplacementLabelsDirect } from './exportReplacementLabels';
const order = { id: 'o1', replacement_code: 'REP-1', status: 'released', canonical_barcode: '10093116', general_lot_code: '15921', order_number: '146390', route_steps: ['cut','separation'], original_piece: { id: 'p1', traceability_code: '10093116', piece_code: 'ITEM-N', machining_code: 'FUN01023A', machining_side_a: 'FUN01023A', machining_side_b: 'FUN01023B', piece_name: 'FUNDO', length: 2500, width: 986.5, thickness: 6, quantity: 1, material: 'MDF OFF WHITE 2750X1850X6MM', pcp_import_batch_id: 'batch1' } };
let viewer;
beforeEach(() => {
  mocks.canonical.mockResolvedValue(order); mocks.sources.mockResolvedValue([]); mocks.draw.mockResolvedValue({ warnings: [] });
  mocks.pdf.mockResolvedValue({ output: () => new Blob(['PDF']) }); mocks.record.mockReset().mockResolvedValue({ copy_number: 2 });
  mocks.bitmaps.mockReset().mockImplementation(async labels => labels.map(() => ({ width: 840, height: 720, bits: new Uint8Array(840 * 720) })));
  mocks.pages.mockReset().mockImplementation(async labels => labels.map((_, index) => `svg-${index + 1}`));
  viewer = { document: { body: {} }, location: { replace: vi.fn() }, closed: false, close: vi.fn() };
  vi.spyOn(window,'open').mockReturnValue(viewer);
  vi.stubGlobal('URL', { createObjectURL: vi.fn(() => 'blob:label'), revokeObjectURL: vi.fn() });
});
describe('PDF auditado de reposição', () => {
  it('usa o barcode aceito no posto e mantém o código de usinagem, lote e dados dimensionais', async () => {
    const result = await prepareReplacementLabels([order]);
    expect(result.labels[0]).toMatchObject({ RASTREABILIDADE: '10093116', USINAGEM: 'FUN01023A', LOTE: '15921', PEDIDO: '146390', MEDIDAS_MM: { C: 2500, L: 986.5, E: 6 } });
    expect(mocks.record).not.toHaveBeenCalled();
  });
  it('preserva peças só com usinagem sem inventar código físico para rastreio', async () => {
    mocks.canonical.mockResolvedValue({ ...order, canonical_barcode: 'PAI01', original_piece: { ...order.original_piece, traceability_code: null, piece_code: 'ITEM-N', machining_code: 'PAI01', machining_side_a: 'PAI01', machining_side_b: null } });
    const result = await prepareReplacementLabels([order]);
    expect(result.labels[0]).toMatchObject({ RASTREABILIDADE: '', USINAGEM: 'PAI01' });
    mocks.canonical.mockResolvedValue({ ...order, canonical_barcode: 'PCP-SEM-ETIQUETA-1' });
    const internal = await prepareReplacementLabels([order]);
    expect(internal.labels[0]).toMatchObject({ RASTREABILIDADE: '', IDENTIFICACAO_INTERNA: 'PCP-SEM-ETIQUETA-1' });
  });
  it('omite a observação de reposição na prévia e no PDF real, mantendo códigos e data', async () => {
    const { labels } = await prepareReplacementLabels([order], { generatedAt: new Date('2026-10-18T12:00:00Z') });
    expect(labels[0].OBS).toBe('—');
    const { createPieceLabelsPdf } = await vi.importActual('./exportPieceLabels');
    const doc = await createPieceLabelsPdf(labels);
    const unicode = doc.getFont('ArialBlack','bold').metadata.toUnicode;
    const page = doc.internal.pages[1].join('\n').replace(/<([0-9a-f]+)> Tj/gi,(_,hex)=>`(${hex.match(/.{4}/g).map(id=>String.fromCodePoint(unicode[parseInt(id,16)])).join('')}) Tj`);
    expect(page).not.toMatch(/REPOSI|REP-1|Obs\./i);
    expect(page).toContain('(10093116) Tj');
    expect(page).toContain('(FUN01023A) Tj');
    expect(page).toContain('(18/10/2026) Tj');
    expect(page).toContain('(09:00:00) Tj');
    expect(doc.internal.pageSize.getWidth()).toBeCloseTo(105, 3);
    expect(doc.internal.pageSize.getHeight()).toBeCloseTo(90, 3);
  });
  it('preserva o aviso real de bloqueio sem substituí-lo por identificação de reposição', async () => {
    mocks.canonical.mockResolvedValue({ ...order, original_piece: { ...order.original_piece, is_blocked: true, block_reason: 'Conferir material' } });
    const prepared = await prepareReplacementLabels([order]);
    expect(prepared.labels[0].OBS).toBe('BLOQUEADA: Conferir material');
  });
  it('valida o PDF antes de registrar a via e abre o arquivo sem download intermediário', async () => {
    const sequence = [];
    mocks.pdf.mockImplementation(async () => { sequence.push('pdf'); return { output: () => new Blob(['PDF']) }; });
    mocks.record.mockImplementation(async () => { sequence.push('record'); return { copy_number: 2 }; });
    await exportReplacementLabels([order], { reprintReason: 'Etiqueta danificada' });
    expect(sequence).toEqual(['pdf','record','pdf']);
    expect(mocks.record).toHaveBeenCalledWith(expect.objectContaining({ replacementOrderId: 'o1', reprintReason: 'Etiqueta danificada' }));
    expect(viewer.location.replace).toHaveBeenCalledWith('blob:label');
    expect(mocks.pdf.mock.lastCall[0][0].OBS).toBe('—');
    expect(mocks.pdf.mock.lastCall[0][0].OBS).not.toMatch(/reposi|REP-1|via/i);
  });
  it('não registra vias se o PDF não couber ou se a ordem estiver cancelada', async () => {
    mocks.pdf.mockRejectedValueOnce(new Error('Código não cabe'));
    await expect(exportReplacementLabels([order])).rejects.toThrow('Código não cabe');
    expect(mocks.record).not.toHaveBeenCalled();
    mocks.canonical.mockResolvedValue({ ...order, status: 'cancelled' });
    await expect(exportReplacementLabels([order])).rejects.toThrow('cancelada');
    expect(mocks.record).not.toHaveBeenCalled();
  });
  it('não inicia consulta nem auditoria com popup bloqueado', async () => {
    window.open.mockReturnValue(null);
    await expect(exportReplacementLabels([order])).rejects.toThrow('Permita a nova aba');
    expect(mocks.canonical).not.toHaveBeenCalled();
    expect(mocks.record).not.toHaveBeenCalled();
  });
});
const zebra = { name: 'ZD230', uid: 'usb-1', connection: 'usb' };
const ready = ['030,0,0,0720,000,0,0,0,000,0,0,0', '001,0,0,0,0,2,6,0,00000000,1,000', '1234,0'].map(p => `\u0002${p}\u0003`).join('');
const fakeZebra = (sequence = [], status = ready) => ({
  hostStatus: vi.fn(async () => { sequence.push('check'); return status; }),
  write: vi.fn(async () => { sequence.push('send'); }),
});
describe('impressão direta na Zebra da estação', () => {
  it('gera a mesma etiqueta no sentido do rolo, confere a Zebra, registra com o nome real e envia sem abrir aba', async () => {
    const sequence = [];
    mocks.record.mockImplementation(async args => { sequence.push(`record:${args.printerName}`); return { copy_number: 1 }; });
    const client = fakeZebra(sequence);
    const result = await printReplacementLabelsDirect([order], { choice: { device: zebra, feedOrientation: 'tall', offsetXmm: 0, offsetYmm: 0 }, client });
    expect(mocks.bitmaps).toHaveBeenCalledWith([expect.objectContaining({ RASTREABILIDADE: '10093116', USINAGEM: 'FUN01023A' })], { feedOrientation: 'tall' });
    expect(sequence).toEqual(['check', 'record:ZD230 · USB · impressão direta', 'send']);
    expect(client.write.mock.lastCall[1]).toMatch(/^\^XA\^PW832\^LL720/);
    expect(window.open).not.toHaveBeenCalled();
    expect(mocks.pdf).not.toHaveBeenCalled();
    expect(result).toMatchObject({ records: 1, printerName: 'ZD230 · USB · impressão direta' });
  });
  it('não registra nem envia com a Zebra sem etiqueta, nem para ordem cancelada', async () => {
    const client = fakeZebra([], ready.replace('030,0,0', '030,1,0'));
    await expect(printReplacementLabelsDirect([order], { choice: { device: zebra }, client })).rejects.toThrow('Sem etiqueta');
    mocks.canonical.mockResolvedValue({ ...order, status: 'cancelled' });
    await expect(printReplacementLabelsDirect([order], { choice: { device: zebra }, client })).rejects.toThrow('cancelada');
    expect(mocks.record).not.toHaveBeenCalled();
    expect(client.write).not.toHaveBeenCalled();
  });
  it('repassa o motivo da 2ª via e a recusa do servidor sem enviar nada', async () => {
    const client = fakeZebra();
    mocks.record.mockResolvedValueOnce({ copy_number: 2 });
    await printReplacementLabelsDirect([order], { choice: { device: zebra }, client, reprintReason: 'Etiqueta danificada ou ilegível', reprintReasonDetails: 'molhou' });
    expect(mocks.record).toHaveBeenCalledWith(expect.objectContaining({ reprintReason: 'Etiqueta danificada ou ilegível', reprintReasonDetails: 'molhou' }));
    mocks.record.mockRejectedValueOnce(new Error('Toda reimpressao (2a via em diante) exige motivo obrigatorio.'));
    await expect(printReplacementLabelsDirect([order], { choice: { device: zebra }, client })).rejects.toThrow('exige motivo');
    expect(client.write).toHaveBeenCalledTimes(1);
  });
  it('em lote, se uma via for recusada no meio, avisa quantas já foram registradas e não envia nada', async () => {
    const second = { ...order, id: 'o2' };
    mocks.canonical.mockImplementation(async id => id === 'o2' ? second : order);
    mocks.record.mockResolvedValueOnce({ copy_number: 1 }).mockRejectedValueOnce(new Error('Sem autorização.'));
    const client = fakeZebra();
    await expect(printReplacementLabelsDirect([order, second], { choice: { device: zebra }, client })).rejects.toThrow('Sem autorização. 1 via(s) já registrada(s); nada foi enviado à impressora.');
    expect(client.write).not.toHaveBeenCalled();
  });
  it('exige a impressora escolhida', async () => {
    await expect(printReplacementLabelsDirect([order], {})).rejects.toThrow('Escolha a impressora desta estação');
  });
});
describe('impressão automática do Chrome na estação', () => {
  const chrome = { method: 'chrome', name: 'Zebra padrão do Windows', feedOrientation: 'tall', offsetXmm: 1, offsetYmm: 0 };
  it('registra com o nome da estação e imprime a mesma etiqueta vetorial, sem Browser Print nem aba', async () => {
    const sequence = [];
    mocks.record.mockImplementation(async args => { sequence.push(`record:${args.printerName}`); return { copy_number: 1 }; });
    const printPages = vi.fn(async () => { sequence.push('print'); });
    const client = fakeZebra(sequence);
    const result = await printReplacementLabelsDirect([order], { choice: chrome, client, printPages });
    expect(mocks.pages).toHaveBeenCalledWith([expect.objectContaining({ RASTREABILIDADE: '10093116', USINAGEM: 'FUN01023A' })], document);
    expect(printPages).toHaveBeenCalledWith(['svg-1'], chrome);
    expect(sequence).toEqual(['record:Zebra padrão do Windows · impressão automática do Chrome', 'print']);
    expect(client.hostStatus).not.toHaveBeenCalled();
    expect(mocks.bitmaps).not.toHaveBeenCalled();
    expect(window.open).not.toHaveBeenCalled();
    expect(result).toMatchObject({ records: 1, printerName: 'Zebra padrão do Windows · impressão automática do Chrome' });
  });
  it('em lote, uma página por etiqueta num só trabalho; recusa no meio não imprime nada', async () => {
    const second = { ...order, id: 'o2' };
    mocks.canonical.mockImplementation(async id => id === 'o2' ? second : order);
    const printPages = vi.fn();
    await printReplacementLabelsDirect([order, second], { choice: chrome, printPages });
    expect(printPages).toHaveBeenCalledWith(['svg-1', 'svg-2'], chrome);
    printPages.mockClear();
    mocks.record.mockResolvedValueOnce({ copy_number: 1 }).mockRejectedValueOnce(new Error('Sem autorização.'));
    await expect(printReplacementLabelsDirect([order, second], { choice: chrome, printPages })).rejects.toThrow('Sem autorização. 1 via(s) já registrada(s); nada foi enviado à impressora.');
    expect(printPages).not.toHaveBeenCalled();
  });
  it('falha do Chrome depois do registro deixa a via marcada para reimpressão com motivo', async () => {
    const error = await printReplacementLabelsDirect([order], { choice: chrome, printPages: async () => { throw new Error('O Chrome não preparou a etiqueta para imprimir.'); } }).catch(e => e);
    expect(error.registeredBeforeFailure).toBe(true);
    expect(mocks.record).toHaveBeenCalledTimes(1);
  });
});
