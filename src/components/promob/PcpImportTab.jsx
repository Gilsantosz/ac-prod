import { formatLotDisplayText } from '@/lib/lotDisplayText';
import PcpLoadWorkbookField from './PcpLoadWorkbookField';
import { matchPcpLoadRows } from '@/lib/pcpLoadWorkbook';
import './pcpDesignRevision.css';
import { ReferenceMetric } from '@/components/design/ReferencePage';
import { useState, useRef, useCallback, useEffect, useMemo } from 'react';
import { toast } from 'sonner';
import { useQueryClient } from '@tanstack/react-query';
import { notifyPcpImagesSaved } from '@/lib/pcpImageHistoryQuery';
import { supabase } from '@/lib/supabaseClient';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Card } from '@/components/ui/card';
import {
  Upload, FileText, CheckCircle, RefreshCw, X, ChevronDown, Info, AlertCircle
} from 'lucide-react';
import { pcpRowIdentity } from '@/lib/pcpImportIdentity.mjs';
import { isReworkMode, parseReworkCode, REWORK_KINDS, reworkLoadRows, reworkPreview } from '@/lib/pcpRework.mjs';
import { ReworkPreviewNotice, ReworkReasonField, KnownPiecesNotice } from './PcpReworkNotices';
import PcpImagesPanel from './PcpImagesPanel';
import { imageFileKey } from '@/lib/pcpImageMatching.mjs';
import { PCP_UPLOAD_ACCEPT, splitPcpUploadFiles } from '@/lib/pcpUploadSelection.mjs';
import { copyPcpUiFiles, mergePcpUiImages } from '@/lib/pcpImageUiPreparation.mjs';
import { usePcpImageUiMatches } from '@/hooks/usePcpImageUiMatches';
import UploadProgress from '@/components/ui/UploadProgress';
import { notifyPcpImportComplete } from '@/lib/pcpImportNotifications';
import { usePcpImportSession } from '@/hooks/usePcpImportSession';
import { sectorRuntime } from '@/lib/sectorWorkspaceRuntime.mjs';
import { assertPcpParsingActive, parsePcpImportFile, pcpParsingAborted, yieldPcpParsing } from '@/lib/pcpFileParserClient';

// Pending previews can resume after route navigation; committed jobs remain owned by the session runner.
const pendingPreviews = new WeakMap();
const parsingOperations = new WeakMap();
const EMPTY_ROWS = [];

function CompletedImportBatches({ batches, onPlanImport }) {
  const [requestedPage, setPage] = useState(0);
  const available = useMemo(() => batches.filter(batch => batch.id), [batches]);
  const page = Math.min(requestedPage, Math.max(0, Math.ceil(available.length / 20) - 1));
  return <>{available.slice(page * 20, (page + 1) * 20).map(batch => <Button key={batch.id} size="sm" variant="outline" onClick={() => onPlanImport(batch.id)}>Planejar {batch.name}</Button>)}
    {available.length > 20 && <div className="flex items-center gap-2"><Button size="sm" variant="outline" disabled={!page} onClick={() => setPage(page - 1)}>Importações anteriores</Button><span>{page + 1} / {Math.ceil(available.length / 20)}</span><Button size="sm" variant="outline" disabled={(page + 1) * 20 >= available.length} onClick={() => setPage(page + 1)}>Próximas importações</Button></div>}
  </>;
}

function loadsForPlan(workbook, preview) {
  const orders = preview.validRows.filter(row => row.generalLotCode === preview.general_lot_code).map(row => row.orderCode);
  // Na assistência a planilha continua com o lote e os pedidos originais.
  return matchPcpLoadRows(reworkLoadRows(workbook.rows, preview.rework), preview.general_lot_code, orders).matched;
}

export default function PcpImportTab({ preselectedFile, preselectedImport, clearPreselected, onPlanImport }) {
  const { session, state, scope } = usePcpImportSession();
  const imageUpload = usePcpImportSession({ imagesOnly: true });
  const { files, images, fileItems, activeFileIndex, importing, importProgress } = state;
  const queryClient = useQueryClient();
  const loading = state.loading || state.restoring;
  const lockedSelection = importing || (fileItems.length > 0 && ['paused', 'failed'].includes(state.status))
    || imageUpload.state.importing || (imageUpload.state.fileItems.length > 0 && ['paused','failed'].includes(imageUpload.state.status));
  const setFiles = value => session.set('files', value);
  const setImages = value => session.set('images', value);
  const setFileItems = value => session.set('fileItems', value);
  const setActiveFileIndex = value => session.set('activeFileIndex', value);
  const setLoading = value => session.set('loading', value);
  const hasPendingWork = fileItems.some(item => item.preview?.validRows?.length
    && (!item.preview.committed || (images.length && !item.preview.image_upload_complete)
      || (item.preview.loadRows?.length && !item.preview.load_upload_complete)));
  const [localImageBusy, setImageBusy] = useState(false);
  const imageBusy = localImageBusy || imageUpload.state.importing;
  const restoredKind = fileItems.find(item => item.preview?.rework)?.preview.rework.kind || null;
  const [selectionMode, setSelectionMode] = useState(() => restoredKind || pendingPreviews.get(session)?.reworkKind || 'current');
  const planMode = selectionMode !== 'existing';
  const [reworkReason, setReworkReason] = useState('');
  // Uma assistência preservada neste navegador volta no mesmo modo em que foi iniciada.
  useEffect(() => { if (restoredKind) setSelectionMode(mode => mode === 'current' ? restoredKind : mode); }, [restoredKind]);
  const [loadWorkbook, setLoadWorkbook] = useState(null);
  const [readingLoadWorkbook, setReadingLoadWorkbook] = useState(false);
  useEffect(() => { setReadingLoadWorkbook(false); }, [selectionMode]);
  useEffect(() => { setLoadWorkbook(null); setReadingLoadWorkbook(false); }, [scope.accountId, scope.sectorId, scope.generation]);
  const [dragging, setDragging] = useState(false);
  const [selectionProgress, setSelectionProgress] = useState(null);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [filePage, setFilePage] = useState(0);
  const [planDetailsOpen, setPlanDetailsOpen] = useState(false);
  const [groupPage, setGroupPage] = useState(0);
  const [errorPage, setErrorPage] = useState(0);
  const selectionRequest = useRef(null);
  const selectionRowsCache = useRef({ sources: [], rows: EMPTY_ROWS });
  const fileRef = useRef(null);
  const onImagesSaved = useCallback(batchId => notifyPcpImagesSaved({ accountId: scope.accountId, sectorId: scope.sectorId, generation: scope.generation, batchId }, queryClient), [scope.accountId, scope.sectorId, scope.generation, queryClient]);
  const parsing = useRef(null);
  parsing.current = parsingOperations.get(session) || null;
  const parsingScope = JSON.stringify([scope.accountId, scope.sectorId, scope.generation]);
  const currentParsingScope = useRef(parsingScope);
  currentParsingScope.current = parsingScope;
  useEffect(() => {
    const input = fileRef.current, cancel = () => setPickerOpen(false);
    input?.addEventListener('cancel', cancel);
    return () => input?.removeEventListener('cancel', cancel);
  }, []);

  useEffect(() => {
    const operation = parsingOperations.get(session);
    if (operation && operation.scope !== parsingScope) operation.controller.abort();
    // Ordinary SPA navigation does not own or cancel session preparation.
    return () => {
      const current = sectorRuntime.snapshot();
      const pending = parsingOperations.get(session);
      if (pending && scope.sectorId !== 'legacy' && (!current.enabled || current.context?.id !== scope.sectorId
        || current.context?.generation !== scope.generation || current.context?.accountId !== scope.accountId)) pending.controller.abort();
    };
  }, [session, scope.generation, parsingScope]);

  const cleanCell = (val) => {
    if (val === undefined || val === null) return "";
    let s = String(val).trim();
    if (s.startsWith('"') && s.endsWith('"')) {
      s = s.substring(1, s.length - 1).trim();
    }
    return s;
  };

  // Processa um único arquivo e retorna seu preview
  const validateKnownImport = known => {
    if (!known) return;
    const current = sectorRuntime.snapshot();
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(known.batchId || '')
      || !known.rawXmlStoragePath || known.accountId !== scope.accountId || known.sectorId !== scope.sectorId
      || known.generation !== scope.generation || (known.sectorId !== 'legacy' && (!current.enabled || current.context?.id !== known.sectorId
        || current.context?.accountId !== known.accountId || current.context?.generation !== known.generation))) {
      throw new Error('A importação selecionada não pertence à sessão e ao setor atuais. Abra o Histórico novamente.');
    }
  };
  const parseSingleFile = async (selectedFile, knownImport, signal, assertCurrent, publishPhase, reworkKind = null) => {
    validateKnownImport(knownImport);
    publishPhase({ phase: 'reading', completed: 0, total: 0 });
    const { extension, rawRows } = await parsePcpImportFile(selectedFile, { signal });
    assertCurrent();
    publishPhase({ phase: 'normalizing', completed: 0, total: rawRows.length });

    const validRows = [];
    const errorRows = [];
    const groupMap = new Map();
    const validCustomers = new Set();
    const emptyCustomerLots = new Set();
    const customerNames = new Set();
    const clientLots = new Set();
    let unlabelledRoutedLines = 0;
    let manualJoineryLines = 0;
    let knownLines = 0;
    const seenBarcodes = new Set();
    const clientLotCustomers = new Map();

    // Normalize identifiers once, yielding between blocks instead of monopolizing the UI thread.
    const preparedRows = [];
    const fileBarcodeSet = new Set();
    for (let index = 0; index < rawRows.length; index++) {
      if (index % 250 === 0) { publishPhase({ phase: 'normalizing', completed: index, total: rawRows.length }); await yieldPcpParsing(signal); assertCurrent(); }
      const colsClean = rawRows[index].map(cleanCell);
      const identity = pcpRowIdentity(colsClean, index + 1);
      preparedRows.push({ colsClean, identity });
      for (const code of [identity.traceabilityCode, identity.legacyTraceabilityCode]) {
        if (code) fileBarcodeSet.add(code);
      }
    }
    const fileBarcodes = [...fileBarcodeSet];

    const dbBarcodes = new Set();
    // Assistência/complemento: o código já existe no sistema de propósito. Só impede a linha a peça
    // que ainda está em outra assistência aberta.
    let rework = null;
    const openRework = new Map();
    const firstCell = column => preparedRows.find(row => row.colsClean[column])?.colsClean[column] || '';
    const resumedRework = knownImport ? parseReworkCode(knownImport.generalLotCode) : null;
    publishPhase({ phase: 'duplicates', completed: 0, total: fileBarcodes.length });
    if (resumedRework && resumedRework.original === firstCell(25)) rework = resumedRework;
    else if (reworkKind && fileBarcodes.length > 0) {
      let prepareRequest = supabase.rpc('prepare_pcp_rework_v1', {
        p_kind: reworkKind, p_lot: firstCell(25) || selectedFile.name.replace(/\.[^.]+$/, ''),
        p_orders: [...new Set(preparedRows.map(row => row.colsClean[28]).filter(Boolean))],
        p_codes: [...new Set(preparedRows.map(row => row.identity.traceabilityCode))],
      });
      if (prepareRequest.abortSignal) prepareRequest = prepareRequest.abortSignal(signal);
      const { data: prepared, error: prepareError } = await prepareRequest;
      assertCurrent();
      if (prepareError) throw new Error(`Não foi possível preparar ${reworkKind === 'assistencia' ? 'a assistência' : 'o complemento'}: ${prepareError.message}`);
      if (!parseReworkCode(`X-${prepared?.suffix}`)) throw new Error('O servidor não confirmou a identificação desta ordem. Selecione o arquivo novamente.');
      rework = { kind: reworkKind, suffix: prepared.suffix, known: prepared.known || 0, in_production: prepared.in_production || 0, original_lots: prepared.original_lots || [] };
      for (const item of prepared.open || []) openRework.set(item.code, item.lot);
    }
    if (fileBarcodes.length > 0 && !(rework && !knownImport)) {
      const chunkSize = 500;
      for (let i = 0; i < fileBarcodes.length; i += chunkSize) {
        assertCurrent();
        const chunk = fileBarcodes.slice(i, i + chunkSize).map(code => rework ? `${code}-${rework.suffix}` : code);
        let duplicateRequest = supabase
          .from("production_pieces")
          .select("piece_uid,pcp_import_batch_id")
          .in("piece_uid", chunk);
        if (duplicateRequest.abortSignal) duplicateRequest = duplicateRequest.abortSignal(signal);
        const { data: dbPieces, error: duplicateError } = await duplicateRequest;
        assertCurrent();

        if (duplicateError) throw new Error(`Não foi possível conferir peças já importadas: ${duplicateError.message}`);
        if (dbPieces) {
          dbPieces.forEach(p => { if (!knownImport || p.pcp_import_batch_id !== knownImport.batchId) dbBarcodes.add(rework ? parseReworkCode(p.piece_uid)?.original : p.piece_uid); });
        }
        publishPhase({ phase: 'duplicates', completed: Math.min(i + chunkSize, fileBarcodes.length), total: fileBarcodes.length });
      }
    }

    let orderCode = "";
    let generalLotCode = "";
    let customer = "";
    let projectName = "";

    publishPhase({ phase: 'validating', completed: 0, total: rawRows.length });
    for (let i = 0; i < rawRows.length; i++) {
      if (i % 250 === 0) { publishPhase({ phase: 'validating', completed: i, total: rawRows.length }); await yieldPcpParsing(signal); assertCurrent(); }
      const cols = rawRows[i];
      const rowNum = i + 1;
      const { colsClean, identity } = preparedRows[i];
      const { physicalBarcode, pieceCode, machiningCode, machiningSideA, machiningSideB, manualJoinery, traceabilityCode, routedWithoutLabel } = identity;
      const checkBarcode = colsClean[24] || "";
      const route = colsClean[26] || "";
      const rowGeneralLotCode = colsClean[25] || "";
      const rowClientLotCode = colsClean[28] || "";

      if (orderCode === "" && rowClientLotCode !== "") orderCode = rowClientLotCode;
      if (generalLotCode === "" && rowGeneralLotCode !== "") generalLotCode = rowGeneralLotCode;
      if (customer === "" && colsClean[2] !== "") customer = colsClean[2];
      if (projectName === "" && colsClean[1] !== "") projectName = colsClean[1];

      const rowPayload = {
        row_number: rowNum,
        raw_cells: cols,
        generalLotCode: rowGeneralLotCode,
        clientLotCode: rowClientLotCode,
        orderCode: rowClientLotCode,
        customer: colsClean[2] || "",
        projectName: colsClean[1] || "",
        environmentName: colsClean[1] || "",
        moduleName: colsClean[15] || colsClean[16] || "",
        pieceCode: pieceCode || traceabilityCode,
        machiningCode,
        machiningSideA,
        machiningSideB,
        machiningSource: 'pcp:P/Q',
        imageFileName: imageFileKey(colsClean[23]),
        noPhysicalBarcode: !physicalBarcode,
        routedWithoutLabel,
        pieceName: colsClean[11] || "",
        materialCode: colsClean[8] || "",
        material: colsClean[10] || "",
        color: colsClean[21] || colsClean[32] || "",
        thickness: colsClean[7] || "",
        width: colsClean[5] || "",
        height: colsClean[6] || "",
        quantity: 1,
        manualJoinery,
        manualJoineryReason: manualJoinery ? 'Peça especial sem código de barras — baixa manual na Marcenaria' : '',
        sourceGroup: colsClean[0] || "",
        lineSequence: colsClean[12] || "",
        barcode: traceabilityCode,
        physicalBarcode,
        checkBarcode: checkBarcode,
        route: route,
        sourceFormat: extension,
      };

      const errors = [...identity.errors];

      if (!rowPayload.generalLotCode) {
        errors.push('Lote PCP (campo 26) não informado.');
      } else if (generalLotCode && rowPayload.generalLotCode !== generalLotCode) {
        errors.push(`Lote divergente: esperado ${generalLotCode}, recebido ${rowPayload.generalLotCode}.`);
      }

      if (!rowPayload.clientLotCode) {
        errors.push('Pedido não informado.');
      } else if (!rowPayload.customer) {
        errors.push(`Cliente não informado para o lote ${rowPayload.clientLotCode}.`);
      } else {
        const normalizedCustomer = rowPayload.customer.trim().toUpperCase();
        const existingCustomer = clientLotCustomers.get(rowPayload.clientLotCode);
        if (existingCustomer && existingCustomer !== normalizedCustomer) {
          errors.push(`Pedido ${rowPayload.clientLotCode} possui clientes diferentes no arquivo.`);
        } else {
          clientLotCustomers.set(rowPayload.clientLotCode, normalizedCustomer);
        }
      }

      if (!physicalBarcode && !manualJoinery && !routedWithoutLabel) {
        errors.push("Linha sem código de barras e sem código de peça para identificação manual.");
      } else {
        if (physicalBarcode && physicalBarcode !== checkBarcode) {
          errors.push(`Código de barras O (${physicalBarcode}) divergente de Y (${checkBarcode}).`);
        }
        if (seenBarcodes.has(traceabilityCode)) {
          errors.push(`Identificação de peça duplicada no arquivo: ${traceabilityCode}.`);
        } else {
          seenBarcodes.add(traceabilityCode);
        }
        const openLot = openRework.get(String(traceabilityCode || '').toUpperCase());
        if (openLot) errors.push(`Peça ${traceabilityCode} já está em andamento no lote ${openLot}. Conclua ou exclua essa importação antes de carregar de novo.`);
        const collisions = [traceabilityCode, identity.legacyTraceabilityCode].filter(code => code && dbBarcodes.has(code));
        if (collisions.length > 0) {
          knownLines++;
          errors.push(`Código(s) já cadastrado(s) no banco: ${collisions.slice(0, 5).join(', ')}${collisions.length > 5 ? '…' : ''}.`);
        }
      }

      if (errors.length > 0) {
        errorRows.push({
          row_number: rowNum,
          errors: errors,
          payload: rowPayload,
        });
      } else {
        validRows.push(rowPayload);
      }
      const key = rowPayload.clientLotCode || `linha-sem-lote-${rowNum}`;
      const group = groupMap.get(key) || {
        generalLotCode: rowPayload.generalLotCode || 'Sem lote',
        clientLotCode: rowPayload.clientLotCode || 'Sem pedido',
        orderCode: rowPayload.orderCode || 'Sem pedido',
        customer: rowPayload.customer || 'Cliente não informado',
        pieces: 0, validPieces: 0, manualJoineryPieces: 0,
      };
      group.pieces++;
      if (!errors.length) group.validPieces++;
      if (manualJoinery) { group.manualJoineryPieces++; manualJoineryLines++; }
      if (routedWithoutLabel) unlabelledRoutedLines++;
      groupMap.set(key, group);
      if (rowPayload.clientLotCode) clientLots.add(rowPayload.clientLotCode);
      if (rowPayload.customer) customerNames.add(rowPayload.customer);
      const customerClean = rowPayload.customer.trim();
      if (!customerClean || customerClean === 'Cliente não informado') {
        if (rowPayload.clientLotCode) emptyCustomerLots.add(rowPayload.clientLotCode);
      } else validCustomers.add(customerClean);
    }

    const groups = [...groupMap.values()].sort((a, b) => b.pieces - a.pieces);
    publishPhase({ phase: 'validating', completed: rawRows.length, total: rawRows.length });

    assertCurrent();
    validateKnownImport(knownImport);
    const preview = {
      file_name: selectedFile.name,
      file_size: selectedFile.size,
      general_lot_code: generalLotCode || selectedFile.name.replace(/\.[^.]+$/, ''),
      total_lines: rawRows.length,
      valid_lines: validRows.length,
      total_pieces: rawRows.length,
      valid_pieces: validRows.length,
      error_lines: errorRows.length,
      unlabelled_routed_lines: unlabelledRoutedLines,
      manual_joinery_lines: manualJoineryLines,
      errors: errorRows,
      lot_code: generalLotCode,
      order_code: orderCode,
      customer: customer,
      project_name: projectName,
      validRows: validRows,
      groups,
      lots_count: clientLots.size,
      orders_count: clientLots.size,
      customers_count: customerNames.size,
      covers_count: validCustomers.size + emptyCustomerLots.size,
      known_lines: knownLines,
      ...(knownImport ? { import_batch_id: knownImport.batchId, raw_xml_storage_path: knownImport.rawXmlStoragePath,
        retention_until: knownImport.retentionUntil, processed_rows: 0 } : {}),
    };
    if (!rework) return preview;
    const { original: _original, ...identification } = rework;
    return reworkPreview(preview, identification);
  };

  // Atualiza e analisa a lista de arquivos selecionados
  const processFileList = async (newFileList, knownImport = null, mode = selectionMode) => {
    const reworkKind = !knownImport && isReworkMode(mode) ? mode : null;
    parsing.current?.controller.abort();
    const operation = { controller: new AbortController(), session, scope: parsingScope };
    parsing.current = operation;
    parsingOperations.set(session, operation);
    const { signal } = operation.controller;
    const assertCurrent = () => {
      assertPcpParsingActive(signal);
      const current = sectorRuntime.snapshot();
      if (parsingOperations.get(session) !== operation || currentParsingScope.current !== operation.scope
        || scope.sectorId !== 'legacy' && (!current.enabled || current.context?.id !== scope.sectorId
          || current.context?.generation !== scope.generation || current.context?.accountId !== scope.accountId)) throw pcpParsingAborted();
    };
    if (!newFileList?.length) {
      pendingPreviews.delete(session);
      setFiles([]);
      setFileItems([]);
      setLoading(false);
      session.set('preparationProgress', null);
      parsing.current = null;
      if (parsingOperations.get(session) === operation) parsingOperations.delete(session);
      return;
    }

    setLoading(true);
    session.set('preparationProgress', { phase: 'reading', completed: 0, total: 0 });
    const uniqueFiles = [...newFileList.reduce((byName, file) => {
      if (!byName.has(file.name)) byName.set(file.name, file);
      return byName;
    }, new Map()).values()];
    const intent = { files: uniqueFiles, knownImport, reworkKind };
    pendingPreviews.set(session, intent);
    setFiles(uniqueFiles);

    try {
      const items = [];
      const retainedByFile = new Map(fileItems.filter(item => item.preview).map(item => [item.file, item]));
      for (const file of uniqueFiles) {
        assertCurrent();
        try {
          const previous = !knownImport && retainedByFile.get(file);
          const retained = previous && (previous.preview.rework?.kind || null) === reworkKind ? previous : null;
          if (retained) { items.push(retained); continue; }
          let lastPhase = '', lastPublished = 0, phaseStarted = performance.now();
          const publishPhase = progress => {
            assertCurrent();
            const now = performance.now();
            if (progress.phase !== lastPhase) {
              if (lastPhase) performance.measure?.(`pcp-plan-${lastPhase}`, { start: phaseStarted, end: now });
              phaseStarted = now;
            }
            if (progress.phase !== lastPhase || now - lastPublished >= 100 || progress.completed === progress.total) {
              session.set('preparationProgress', { ...progress, fileName: file.name, fileIndex: items.length + 1, totalFiles: uniqueFiles.length });
              lastPublished = now;
            }
            lastPhase = progress.phase;
          };
          const preview = await parseSingleFile(file, knownImport, signal, assertCurrent, publishPhase, reworkKind);
          performance.measure?.('pcp-plan-validating', { start: phaseStarted, end: performance.now() });
          items.push({ id: file.name, file, preview, error: null });
        } catch (error) {
          assertCurrent(); // Cancellation must not publish a partial preview or an error in another workspace.
          items.push({ id: file.name, file, preview: null, error: error.message });
        }
      }
      assertCurrent();
      setFileItems(items);
      if (pendingPreviews.get(session) === intent) pendingPreviews.delete(session);
      const readableFiles = items.filter(item => !item.error).length;
      const failedFiles = items.length - readableFiles;
      if (readableFiles) toast.success(`${readableFiles} arquivo(s) lido(s) com sucesso! Analise o preview antes de importar.`);
      if (failedFiles) toast.error(`${failedFiles} arquivo(s) não puderam ser lidos. Confira o erro em cada arquivo e tente novamente.`);
    } catch (error) {
      if (error.name !== 'AbortError') toast.error(formatLotDisplayText(error.message));
    } finally {
      if (parsingOperations.get(session) === operation) {
        parsingOperations.delete(session);
        setLoading(false);
        session.set('preparationProgress', null);
        parsing.current = null;
      }
    }
  };

  useEffect(() => {
    const pending = pendingPreviews.get(session);
    const current = sectorRuntime.snapshot();
    const currentScope = scope.sectorId === 'legacy' || current.enabled && current.context?.id === scope.sectorId
      && current.context?.generation === scope.generation && current.context?.accountId === scope.accountId;
    if (currentScope && !preselectedFile && !state.restoring && !importing && !parsing.current && pending) {
      void processFileList(pending.files, pending.knownImport, pending.reworkKind || 'current');
    }
  }, [session, scope.generation, state.restoring, state.loading]);

  // Se houver um arquivo pré-selecionado (passado por auto-detecção da aba Promob)
  useEffect(() => {
    if (preselectedFile && !importing && !state.restoring) {
      if (lockedSelection) { toast.warning('Retome ou limpe a importação preservada antes de selecionar outro arquivo.'); if (clearPreselected) clearPreselected(); return; }
      processFileList([preselectedFile], preselectedImport, 'current');
      if (clearPreselected) clearPreselected();
    }
  }, [preselectedFile, state.restoring]);

  const acceptFiles = async selectedFiles => {
    setPickerOpen(false);
    if (loading || lockedSelection || imageBusy || selectionProgress || !selectedFiles?.length) return;
    const controller = new AbortController();
    selectionRequest.current?.abort(); selectionRequest.current = controller;
    const selectedScope = parsingScope, started = performance.now();
    setSelectionProgress({ phase: 'indexing', completed: 0, total: selectedFiles.length });
    try {
      const copied = await copyPcpUiFiles(selectedFiles, { signal: controller.signal, onProgress: setSelectionProgress });
      const selected = splitPcpUploadFiles(copied);
      const mergedImages = selected.images.length ? await mergePcpUiImages(images, selected.images, { signal: controller.signal, onProgress: setSelectionProgress }) : images;
      const current = sectorRuntime.snapshot();
      if (controller.signal.aborted || currentParsingScope.current !== selectedScope || scope.sectorId !== 'legacy'
        && (!current.enabled || current.context?.id !== scope.sectorId || current.context?.generation !== scope.generation || current.context?.accountId !== scope.accountId)) return;
      if (selected.images.length) setImages(mergedImages);
      performance.measure?.('pcp-local-file-selection', { start: started, end: performance.now() });
      if (selected.plans.length && selectionMode !== 'existing') void processFileList([...files, ...selected.plans]);
      if (selected.plans.length && selectionMode === 'existing') toast.warning('Para um lote já importado, selecione apenas as imagens. Use Nova importação para carregar outro plano.');
      if (selected.unsupported.length) toast.warning(`${selected.unsupported.length} arquivo(s) em formato não suportado. Selecione um plano de corte ou imagens PNG, JPG, BMP e WebP.`);
    } catch (failure) { if (failure.name !== 'AbortError') toast.error(failure.message); }
    finally { if (selectionRequest.current === controller) { selectionRequest.current = null; setSelectionProgress(null); } }
  };

  const handleDragOver = useCallback(e => { e.preventDefault(); setDragging(true); }, []);

  const handleDrop = useCallback((e) => {
    e.preventDefault();
    setDragging(false);
    // DataTransfer can revoke its FileList as soon as this drop handler returns.
    void acceptFiles(Array.from(e.dataTransfer.files));
  }, [files, images, loading, lockedSelection, imageBusy, selectionMode, selectionProgress]);

  const handleFileChange = useCallback((e) => {
    const input = e.currentTarget;
    void acceptFiles(input.files).finally(() => { input.value = ''; });
  }, [files, images, loading, lockedSelection, imageBusy, selectionMode, selectionProgress]);

  // O mesmo arquivo pode trocar de "nova importação" para assistência ou complemento sem ser escolhido de novo.
  const changeMode = mode => {
    if (mode === selectionMode || loading || lockedSelection || imageBusy || selectionProgress) return;
    setSelectionMode(mode);
    if (mode !== 'existing' && files.length) void processFileList(files, null, mode);
  };

  const handleRemoveFile = (fileName) => {
    const updated = files.filter(f => f.name !== fileName);
    processFileList(updated);
  };

  const handleClearAll = async () => {
    try { await session.clear(); setLoadWorkbook(null); setReworkReason(''); pendingPreviews.delete(session); if (fileRef.current) fileRef.current.value = ''; }
    catch (error) { toast.error(`Não foi possível limpar a retomada local: ${error.message}`); }
  };

  // Métricas agregadas combinadas de todos os arquivos lidos
  const combinedMetrics = useMemo(() => ({
    totalFiles: fileItems.length,
    totalPieces: fileItems.reduce((acc, item) => acc + (item.preview?.total_lines || 0), 0),
    validPieces: fileItems.reduce((acc, item) => acc + (item.preview?.valid_pieces || 0), 0),
    manualJoinery: fileItems.reduce((acc, item) => acc + (item.preview?.manual_joinery_lines || 0), 0),
    errorLines: fileItems.reduce((acc, item) => acc + (item.preview?.error_lines || 0), 0),
    lotsCount: fileItems.reduce((acc, item) => acc + (item.preview?.lots_count || 0), 0),
    coversCount: fileItems.reduce((acc, item) => acc + (item.preview?.covers_count || 0), 0),
    generalLots: [...new Set(fileItems.map(item => item.preview?.general_lot_code).filter(Boolean))],
  }), [fileItems]);

  const matchedLoadOrders = useMemo(() => {
    if (!loadWorkbook) return 0;
    return new Set(fileItems.flatMap(item => item.preview?.validRows?.length
      ? loadsForPlan(loadWorkbook, item.preview).map(row => JSON.stringify([row.lot, row.order])) : [])).size;
  }, [loadWorkbook, fileItems]);

  // The session owns the runner/checkpoints and survives this route unmounting.
  const handleImportCommitAll = async () => {
    if (readingLoadWorkbook) return;
    if (!lockedSelection && (loadWorkbook || fileItems.some(item => item.preview?.rework))) {
      setFileItems(fileItems.map(item => item.preview?.validRows?.length ? {
        ...item,
        preview: { ...item.preview,
          ...(loadWorkbook ? { loadRows: loadsForPlan(loadWorkbook, item.preview) } : {}),
          ...(item.preview.rework ? { rework: { ...item.preview.rework, reason: reworkReason.trim() } } : {}) },
      } : item));
    }
    await session.start(scope, { onImagesSaved, onComplete: notifyPcpImportComplete });
    const finished = session.getSnapshot();
    if (finished.status === 'failed') toast.error(finished.error);
    if (finished.status === 'completed') { setLoadWorkbook(null); setReworkReason(''); }
  };

  const currentPreviewItem = fileItems[activeFileIndex] || fileItems[0];
  const activePreview = currentPreviewItem?.preview;
  const selectionRows = useMemo(() => {
    const sources = fileItems.map(item => item.preview?.validRows || EMPTY_ROWS), previous = selectionRowsCache.current;
    if (sources.length === previous.sources.length && sources.every((rows, index) => rows === previous.sources[index])) return previous.rows;
    const rows = sources.length === 1 ? sources[0] : sources.flat();
    selectionRowsCache.current = { sources, rows };
    return rows;
  }, [fileItems]);
  const preparedMatches = usePcpImageUiMatches(selectionRows, images, EMPTY_ROWS, { enabled: !loading && !selectionProgress, scopeKey: parsingScope });
  const imageMatches = preparedMatches.matches;
  const planFailures = useMemo(() => fileItems.filter(item => item.error).length, [fileItems]);
  const fileItemIndex = useMemo(() => new Map(fileItems.map((item, index) => [item.file.name, index])), [fileItems]);
  const currentFilePage = Math.min(filePage, Math.max(0, Math.ceil(files.length / 20) - 1));
  useEffect(() => { setFilePage(0); }, [files]);
  useEffect(() => { setGroupPage(0); setErrorPage(0); }, [activePreview]);
  const hasWarnings = combinedMetrics.errorLines > 0 || planFailures > 0 || imageMatches.conflicts.length > 0
    || imageMatches.rejected.length > 0 || imageMatches.unmatched.length > 0 && selectionRows.length > 0;
  const isReady = hasPendingWork && !loading && !selectionProgress && preparedMatches.ready && !importing && !imageBusy
    && !(imageUpload.state.fileItems.length > 0 && ['paused','failed'].includes(imageUpload.state.status));
  const confirmedSelection = state.status === 'completed' && !loading && !selectionProgress && !importing
    && !hasPendingWork && (fileItems.length > 0
      ? fileItems.every(item => item.preview?.committed)
      : !files.length && !images.length && Boolean(state.lastCompletion));
  const confirmationStage = importing || ['paused', 'failed'].includes(state.status) || confirmedSelection;
  const currentImportStep = confirmationStage ? 2 : files.length || images.length ? 1 : 0;
  const confirmationCaption = confirmedSelection ? 'Concluída com confirmação da importação'
    : importing ? 'Transferindo e acompanhando o recibo'
    : state.status === 'paused' ? 'Importação preservada · retome para continuar'
    : state.status === 'failed' ? 'Confira o erro e retome a importação'
    : 'Os arquivos são salvos após confirmar';
  const importLabel = importing ? 'Importando para Produção...' : ['paused', 'failed'].includes(state.status)
    ? 'Retomar importação' : `Importar ${combinedMetrics.totalFiles} Arquivo(s) (${combinedMetrics.validPieces} Peças) para Produção`;
  const startupMessage = {
    starting: ['Iniciando importação', 'Preparando a retomada e conferindo a sessão.'],
    archiving: ['Enviando o arquivo original', 'Salvando o plano de corte.'],
    registering: ['Registrando o lote', 'Aguardando a confirmação do servidor.'],
    retrying: ['Retomando automaticamente', 'O servidor demorou a responder. Mantenha esta aba aberta.'],
    receiving: ['Transferindo arquivo e composição', `${importProgress.transferDone || 0} de ${importProgress.transferTotal || 0} blocos confirmados. Aguarde o recibo do servidor antes de fechar a aba.`],
  }[importProgress.phase];

  return <div className="pcp-import-surface">
    <div className="flex items-start gap-3"><Upload className="mt-1 size-7 shrink-0 text-emerald-600" /><div><h3 className="text-base font-bold tracking-tight">Importar plano e imagens</h3><p className="mt-1 text-sm text-muted-foreground">Carregue o plano de corte e as imagens em uma única seleção.</p></div></div>
    <div className="pcp-import-modes" aria-label="Tipo de importação">
      {[['current','Nova importação'],...Object.entries(REWORK_KINDS).map(([value,kind]) => [value,kind.label]),['existing','Lote já importado']].map(([value,label]) => <Button key={value} type="button" variant={selectionMode===value ? 'default' : 'ghost'} className="rounded-full px-4 text-xs sm:px-6 sm:text-sm" aria-pressed={selectionMode===value} disabled={loading || lockedSelection || imageBusy || Boolean(selectionProgress)} onClick={() => changeMode(value)}>{label}</Button>)}
    </div>
    {isReworkMode(selectionMode) && <ReworkReasonField kind={selectionMode} value={reworkReason} onChange={setReworkReason} disabled={loading || lockedSelection} />}
    <ol className="pcp-import-steps" aria-label="Etapas da importação">{[
      ['Selecionar arquivos', files.length + images.length ? `${files.length + images.length} arquivo(s) na seleção` : 'Plano de corte e imagens opcionais'],
      ['Conferir a prévia', loading ? 'Conferência em andamento' : isReady ? `${combinedMetrics.validPieces} peças aptas` : 'Revise os pedidos e as pendências'],
      ['Confirmar importação', confirmationCaption],
    ].map(([label, caption], index) => <li key={label} aria-current={currentImportStep === index ? 'step' : undefined}><span>{index + 1}</span><div><strong>{label}</strong><small>{caption}</small></div></li>)}</ol>
    <input type="file" ref={fileRef} onChange={handleFileChange} multiple accept={PCP_UPLOAD_ACCEPT} aria-label="Selecionar plano e imagens" disabled={loading || lockedSelection || imageBusy || Boolean(selectionProgress)} className="hidden" />
    <div onDragOver={handleDragOver} onDragLeave={() => setDragging(false)} onDrop={handleDrop} className={`pcp-upload-dropzone flex flex-wrap items-center gap-4 rounded-2xl border border-dashed p-4 transition-colors sm:p-6 ${dragging ? 'border-emerald-600 bg-emerald-500/15' : 'border-emerald-600/50 bg-emerald-500/5'}`}>
      <span className="rounded-2xl bg-emerald-500/10 p-3 text-emerald-600"><Upload className="size-7" /></span>
      <div className="min-w-0 flex-1"><p className="font-semibold">{selectionMode==='existing' ? 'Arraste as imagens das peças aqui' : 'Arraste o plano de corte e as imagens aqui'}</p><p className="mt-1 text-sm text-muted-foreground">Selecione vários arquivos de uma só vez.</p></div>
      {selectionMode==='existing' && <Button type="button" className="w-full rounded-full bg-blue-600 text-white hover:bg-blue-700 sm:w-auto" disabled={loading || lockedSelection || imageBusy || Boolean(selectionProgress)} onClick={() => { setPickerOpen(true); fileRef.current?.click(); }}><Upload className="mr-2 size-4" />Selecionar arquivos</Button>}
    </div>
    {pickerOpen && !selectionProgress && <p role="status" className="text-xs text-muted-foreground">Aguardando a seleção de arquivos pelo navegador. Nenhum arquivo está sendo enviado nesta etapa.</p>}
    {selectionProgress && <UploadProgress title="Preparando arquivos selecionados" completed={selectionProgress.completed} total={selectionProgress.total} description="Organizando a seleção local. Os arquivos serão enviados somente após confirmar a importação." />}
    {state.error && <div role={state.status==='failed' ? 'alert' : 'status'} className="rounded-xl border border-destructive/30 bg-destructive/5 p-3 text-sm">{formatLotDisplayText(state.error)}</div>}
    {state.lastCompletion && !files.length && <div role="status" className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-emerald-600/30 bg-emerald-500/5 p-4 text-sm"><div><strong>Carregamento completo</strong><Badge variant="outline" className="ml-2">Importado</Badge><p className="mt-1 text-xs text-muted-foreground">O formulário está pronto para outra importação.</p></div>{onPlanImport && <CompletedImportBatches batches={state.lastCompletion.batches} onPlanImport={onPlanImport} />}</div>}
    {!importing && ['paused','failed'].includes(state.status) && fileItems.length>0 && <p className="text-sm text-muted-foreground">{importProgress.durable ? 'O trabalho aceito permanece no servidor; retome para acompanhar. Imagens ainda locais precisam deste navegador.' : 'A importação foi preservada neste navegador. Retome para continuar no mesmo lote.'} {importProgress.currentFileName} · {importProgress.processed} / {importProgress.total} peças confirmadas.</p>}
    {loading && <UploadProgress title={state.restoring ? 'Recuperando importação' : 'Preparando arquivos'} completed={state.preparationProgress?.total ? state.preparationProgress.completed : undefined} total={state.preparationProgress?.total || undefined} description={state.preparationProgress
      ? `${state.preparationProgress.fileName || ''}${state.preparationProgress.totalFiles ? ` · arquivo ${state.preparationProgress.fileIndex} de ${state.preparationProgress.totalFiles}` : ''}. ${{reading:'Lendo o plano selecionado.',normalizing:'Conferindo as identificações das peças.',duplicates:'Conferindo peças já importadas.',validating:'Validando os pedidos e as peças.'}[state.preparationProgress.phase] || 'Preparando a prévia.'} Nenhum arquivo está sendo enviado nesta etapa.`
      : 'Lendo os arquivos e preparando a prévia. O envio começa após a confirmação.'} />}
    {importing && <UploadProgress title={startupMessage?.[0] || (importProgress.phase==='server' ? 'Acompanhando processamento no servidor' : importProgress.phase==='images' ? importProgress.imagePhase==='analysis' ? 'Conferindo bordos das imagens' : 'Enviando imagens' : 'Importando peças')}
      completed={startupMessage ? importProgress.transferDone : importProgress.phase==='images' ? importProgress.imagePhase==='analysis' ? importProgress.imagesAnalyzed : importProgress.imagesUploaded ?? importProgress.imagesProcessed : importProgress.processed}
      total={startupMessage ? importProgress.transferTotal : importProgress.phase==='images' ? importProgress.imagesTotal : importProgress.total}
      description={startupMessage ? `${importProgress.currentFileName} · ${startupMessage[1]}` : importProgress.phase==='server' ? `Arquivo ${importProgress.currentFileName} · ${importProgress.processed} / ${importProgress.total} peças. O trabalho aceito continua após fechar a página; imagens ainda locais precisam deste navegador.` : importProgress.phase==='images' ? `${importProgress.imagesUploaded ?? importProgress.imagesProcessed ?? 0} / ${importProgress.imagesTotal || 0} imagens enviadas · ${importProgress.imagesAnalyzed ?? 0} / ${importProgress.imagesTotal || 0} bordos conferidos` : `Arquivo ${importProgress.currentFileIndex} de ${importProgress.totalFiles}: ${importProgress.currentFileName} · ${importProgress.processed} / ${importProgress.total} peças`}>
      <div className="flex flex-wrap items-center justify-between gap-2"><p className="text-xs text-muted-foreground">Você pode navegar pelo sistema. Ao fechar a aba, retome a importação nesta página.</p><Button size="sm" variant="outline" onClick={() => session.pause()}>Pausar após o bloco atual</Button></div>
    </UploadProgress>}
    {importing && importProgress.backgroundImages && importProgress.phase !== 'images' && <UploadProgress title={importProgress.imagePhase === 'analysis' ? 'Conferindo bordos das imagens' : 'Enviando imagens'} completed={importProgress.imagePhase === 'analysis' ? importProgress.imagesAnalyzed : importProgress.imagesUploaded ?? importProgress.imagesProcessed} total={importProgress.imagesTotal} description={`${importProgress.imagesCurrentFileName || 'Imagens do plano anterior'} · ${importProgress.imagesUploaded ?? importProgress.imagesProcessed ?? 0} / ${importProgress.imagesTotal || 0} imagens enviadas · ${importProgress.imagesAnalyzed ?? 0} / ${importProgress.imagesTotal || 0} bordos conferidos. O próximo plano continua sendo importado.`} />}
    {fileItems.length > 0 && <div className="lf-reference-metrics pcp-preview-metrics" aria-label="Resumo da prévia local"><ReferenceMetric label="Arquivos lidos" value={combinedMetrics.totalFiles} icon={FileText} caption="Seleção deste navegador" /><ReferenceMetric label="Peças aptas" value={combinedMetrics.validPieces} icon={CheckCircle} tone="green" caption="Linhas validadas para importar" /><ReferenceMetric label="Pedidos" value={combinedMetrics.lotsCount} icon={Info} tone="violet" caption="Nos planos selecionados" /><ReferenceMetric label="Pendências no plano" value={combinedMetrics.errorLines + planFailures} icon={AlertCircle} tone="amber" caption="Confira antes de confirmar" /></div>}
    <div className={`pcp-upload-panels grid min-w-0 items-stretch gap-4 ${planMode ? 'lg:grid-cols-2' : ''}`}>
      {planMode && <Card className="pcp-cutting-plan-panel flex min-w-0 flex-col space-y-4 rounded-2xl border border-border p-4 sm:p-5">
        <h4 className="flex flex-wrap items-center gap-2 font-semibold"><FileText className="size-5" />Plano de corte <span className="rounded-full bg-muted px-3 py-1 text-xs font-medium text-muted-foreground">Obrigatório</span></h4>
        <div className="pcp-cutting-plan-files max-h-52 flex-1 space-y-2 overflow-y-auto">
          {files.slice(currentFilePage * 20, (currentFilePage + 1) * 20).map(file => { const index=fileItemIndex.get(file.name); const item=fileItems[index]; return <div key={file.name} className={`flex items-start gap-3 rounded-xl border p-3 ${activeFileIndex===index ? 'border-emerald-600/40 bg-emerald-500/5' : 'border-border'}`}>
            <FileText className="mt-1 size-8 shrink-0 text-emerald-600" />
            <button type="button" className="min-w-0 flex-1 text-left" disabled={!item || loading} onClick={() => setActiveFileIndex(index)} aria-label={`Conferir plano ${file.name}`}><span className="block truncate text-sm font-semibold" title={file.name}>{file.name}</span><span className="text-xs text-muted-foreground">{file.name.split('.').pop().toUpperCase()} · {(file.size/1024).toLocaleString('pt-BR',{maximumFractionDigits:1})} KB{item?.preview && ` · ${item.preview.valid_pieces} peças aptas`}</span>{item?.preview?.committed && <span className="mt-1 block text-xs font-semibold text-emerald-700 dark:text-emerald-400">Importado</span>}{item?.error && <span role="alert" className="mt-1 block break-words text-xs text-destructive">{item.error}</span>}</button>
            <Button type="button" size="icon" variant="ghost" aria-label={`Remover plano ${file.name}`} disabled={loading || lockedSelection || imageBusy} onClick={() => handleRemoveFile(file.name)}><X className="size-4" /></Button>
          </div>; })}
          {!files.length && <div className="rounded-xl border border-border bg-muted/20 px-4 py-6 text-sm text-muted-foreground">Selecione o arquivo do plano de corte.</div>}
        </div>
        {files.length > 20 && <div className="flex items-center justify-between gap-2 text-xs"><Button size="sm" variant="outline" disabled={!currentFilePage} onClick={() => setFilePage(currentFilePage - 1)}>Planos anteriores</Button><span>{currentFilePage + 1} / {Math.ceil(files.length / 20)} · {files.length} planos</span><Button size="sm" variant="outline" disabled={(currentFilePage + 1) * 20 >= files.length} onClick={() => setFilePage(currentFilePage + 1)}>Próximos planos</Button></div>}
        {fileItems.some(item=>item.preview) && !loading && <p className="flex items-center gap-2 text-sm font-semibold text-emerald-700 dark:text-emerald-400"><CheckCircle className="size-4" />{fileItems.length===1 ? 'Plano reconhecido' : `${fileItems.filter(item=>item.preview).length} planos reconhecidos`}</p>}
        <div className="flex flex-wrap gap-2 border-t border-border pt-3"><Button type="button" size="sm" className="pcp-select-file-button bg-blue-600 text-white hover:bg-blue-700" disabled={loading || lockedSelection || imageBusy || Boolean(selectionProgress)} onClick={() => { setPickerOpen(true); fileRef.current?.click(); }}><Upload className="mr-2 size-4" />Selecionar arquivos</Button></div>
        <p className="text-xs text-muted-foreground">CSV, XLSX, XLS, TSV, TXT, HTML e XML</p>
      </Card>}
      <PcpImagesPanel preview={activePreview} images={images} setImages={setImages} selectionMode={planMode ? 'current' : 'existing'} onModeChange={setSelectionMode}
        imageUpload={imageUpload} planPreparing={loading} preparedMatches={preparedMatches}
        busy={importing || imageBusy || Boolean(selectionProgress)} onBusyChange={setImageBusy} onImagesSaved={onImagesSaved} />
    </div>
    {planMode && <Card className="space-y-3 border border-border p-4">
      <h3 className="text-sm font-bold">Carga dos pedidos <span className="font-normal text-muted-foreground">· Opcional</span></h3>
      <p className="text-sm text-muted-foreground">Use uma planilha XLSX ou XLSM com Pedido, Lote e Carga. Os vínculos são gravados após a confirmação do plano.</p>
      <PcpLoadWorkbookField key={`${scope.accountId}:${scope.sectorId}:${scope.generation}`}
        value={loadWorkbook} onChange={setLoadWorkbook} disabled={lockedSelection || loading}
        onReadingChange={setReadingLoadWorkbook}>
        {loadWorkbook && fileItems.some(item => item.preview?.validRows?.length) && (
          <p role="status" className="text-sm">{matchedLoadOrders} pedido(s) do plano · {loadWorkbook.rows.length - matchedLoadOrders} sem correspondência.</p>
        )}
      </PcpLoadWorkbookField>
    </Card>}
    {planMode && !loading && <>
      {isReworkMode(selectionMode) && <ReworkPreviewNotice items={fileItems} />}
      {selectionMode==='current' && !lockedSelection && <KnownPiecesNotice items={fileItems} onChoose={changeMode} />}
    </>}
    {planMode && <>
      <div className="pcp-import-readiness space-y-3 rounded-2xl border border-border p-4">
        <div className="flex items-start gap-3">{hasWarnings ? <AlertCircle className="mt-0.5 size-6 shrink-0 text-amber-600" /> : <CheckCircle className={`mt-0.5 size-6 shrink-0 ${isReady ? 'text-emerald-600' : 'text-muted-foreground'}`} />}<div className="min-w-0 flex-1"><p className="font-semibold">{importing ? 'Importação em andamento' : state.status==='completed' ? 'Importação concluída' : hasWarnings ? 'Confira as pendências antes de importar' : isReady ? 'Pronto para importar' : 'Aguardando plano de corte'}</p><p className="mt-1 text-sm text-muted-foreground">{files.length+images.length} arquivo(s) selecionado(s) · {imageMatches.matched.length} imagem(ns) vinculada(s){combinedMetrics.validPieces>0 && ` · ${combinedMetrics.validPieces} peças aptas`}</p></div>{isReady && !hasWarnings && <Badge className="bg-emerald-500/10 text-emerald-800 dark:text-emerald-300">Sem conflitos</Badge>}</div>
        {hasWarnings && <p role="alert" className="text-xs text-amber-700 dark:text-amber-400">{combinedMetrics.errorLines+planFailures} pendência(s) no plano · {imageMatches.unmatched.length} imagem(ns) sem correspondência · {imageMatches.conflicts.length} nome(s) repetido(s). Somente peças aptas e imagens correspondentes serão enviadas.</p>}
        {fileItems.length>0 && !loading && <details open={planDetailsOpen} onToggle={event => setPlanDetailsOpen(event.currentTarget.open)} className="group border-t border-border pt-3">
          <summary className="flex cursor-pointer list-none items-center justify-between gap-2 text-sm font-medium">Pedidos, peças e validação do plano <ChevronDown className="size-4 transition-transform group-open:rotate-180" /></summary>
          {planDetailsOpen && <div className="mt-4 space-y-4"><dl className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">{[['Arquivos lidos',combinedMetrics.totalFiles],['Peças aptas',combinedMetrics.validPieces],['Pedidos',combinedMetrics.lotsCount],['Capas de cliente',combinedMetrics.coversCount],['Marcenaria manual',combinedMetrics.manualJoinery],['Erros detectados',combinedMetrics.errorLines],['Lotes',combinedMetrics.generalLots.length]].map(([label,value])=><div key={label}><dt className="text-xs text-muted-foreground">{label}</dt><dd className="font-bold">{value}</dd></div>)}</dl>
                        {/* Visualização Detalhada do Arquivo Selecionado na Lista */}
              {activePreview && (
                <Card className="p-5 border border-border/60 space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border/40 pb-3">
                    <h4 className="font-bold text-sm text-foreground flex flex-wrap items-center gap-2 min-w-0">
                      <FileText className="w-4 h-4 text-blue-500" />
                      Detalhamento do Arquivo: <span className="text-[#2d9c4a] break-all">{currentPreviewItem.file.name}</span>
                    </h4>
                    <Badge variant="outline" className="text-xs font-semibold">
                      {activePreview.valid_pieces} peças aptas neste arquivo
                    </Badge>
                  </div>

                  <div className="grid grid-cols-2 md:grid-cols-4 gap-3 text-xs">
                    <div>
                      <p className="text-muted-foreground font-medium">Pedidos</p>
                      <p className="font-bold text-foreground mt-0.5">{activePreview.lots_count || 0}</p>
                    </div>
                    <div>
                      <p className="text-muted-foreground font-medium">Capas de Cliente</p>
                      <p className="font-bold text-purple-600 dark:text-purple-400 mt-0.5">{activePreview.covers_count || 0}</p>
                    </div>
                    <div>
                      <p className="text-muted-foreground font-medium">Pedidos / OPs</p>
                      <p className="font-bold text-foreground mt-0.5">{activePreview.orders_count || 0}</p>
                    </div>
                    <div>
                      <p className="text-muted-foreground font-medium">Clientes</p>
                      <p className="font-bold text-foreground mt-0.5">{activePreview.customers_count || 0}</p>
                    </div>
                  </div>

                  <div className="max-h-52 overflow-y-auto rounded-xl border border-border/40 divide-y divide-border/40">
                    {activePreview.groups?.slice(groupPage * 50, (groupPage + 1) * 50).map((group) => (
                      <div key={`${group.clientLotCode}-${group.customer}`} className="grid grid-cols-4 gap-2 px-3 py-2 text-[11px]">
                        <span className="font-mono font-bold text-foreground truncate">{group.clientLotCode}</span>
                        <span className="text-muted-foreground truncate">{group.customer}</span>
                        <span className="text-right font-medium text-foreground">{group.pieces} peças</span>
                        <span className="text-right font-bold text-[#2d9c4a]">{group.validPieces} válidas</span>
                      </div>
                    ))}
                  </div>
                  {activePreview.groups?.length > 50 && <div className="flex items-center gap-2 text-xs"><Button size="sm" variant="outline" disabled={!groupPage} onClick={() => setGroupPage(value => value - 1)}>Pedidos anteriores</Button><span>{groupPage + 1} / {Math.ceil(activePreview.groups.length / 50)} · {activePreview.groups.length} pedidos</span><Button size="sm" variant="outline" disabled={(groupPage + 1) * 50 >= activePreview.groups.length} onClick={() => setGroupPage(value => value + 1)}>Próximos pedidos</Button></div>}
                  {activePreview.unlabelled_routed_lines > 0 && <p className="text-xs text-muted-foreground">{activePreview.unlabelled_routed_lines} peça(s) sem etiqueta física: identificação da peça preservada e produção conforme o roteiro do arquivo.</p>}
                  {activePreview.errors?.length > 0 && <div role="alert" className="rounded-xl border border-rose-500/30 bg-rose-500/5 p-3 text-xs">
                    <p className="font-semibold">Confira as {activePreview.errors.length} linha(s) com erro. Somente peças aptas serão importadas.</p>
                    <ul className="mt-2 space-y-1">{activePreview.errors.slice(errorPage * 20, (errorPage + 1) * 20).map(row => <li key={row.row_number}>Linha {row.row_number}: {row.errors.join(' ')}</li>)}</ul>
                    {activePreview.errors.length > 20 && <div className="mt-2 flex items-center gap-2"><Button size="sm" variant="outline" disabled={!errorPage} onClick={() => setErrorPage(value => value - 1)}>Erros anteriores</Button><span>{errorPage + 1} / {Math.ceil(activePreview.errors.length / 20)}</span><Button size="sm" variant="outline" disabled={(errorPage + 1) * 20 >= activePreview.errors.length} onClick={() => setErrorPage(value => value + 1)}>Próximos erros</Button></div>}
                  </div>}
                  {activePreview.committed && activePreview.import_batch_id && onPlanImport && <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-emerald-500/30 bg-emerald-500/5 p-4">
                    <div><p className="text-sm font-semibold">Importação processada. Próximo passo: programar.</p><p className="mt-1 text-xs text-muted-foreground">O plano usa esta origem, sem repetir a importação.</p></div>
                    <Button onClick={()=>onPlanImport(activePreview.import_batch_id)}>Planejar esta importação</Button>
                  </div>}
                </Card>
              )}

          </div>}
        </details>}
      </div>
      <div className="pcp-import-confirmation flex flex-wrap items-center justify-between gap-4 border-t border-border pt-4">
        <p className="flex items-start gap-2 text-xs text-muted-foreground"><Info className="size-4 shrink-0" /><span>Os arquivos serão salvos ao confirmar a importação.<br />As imagens são opcionais.</span></p>
        <div className="flex w-full flex-wrap gap-2 sm:w-auto"><Button type="button" variant="outline" className="flex-1 rounded-full sm:flex-none" onClick={handleClearAll} disabled={loading || importing || imageBusy}>Cancelar</Button><Button type="button" className="flex-1 rounded-full sm:flex-none" onClick={handleImportCommitAll} disabled={!isReady || readingLoadWorkbook} aria-label={importLabel}>{importing ? <RefreshCw className="mr-2 size-4 animate-spin" /> : <Upload className="mr-2 size-4" />}{importing ? 'Importando para Produção...' : ['paused','failed'].includes(state.status) ? 'Retomar importação' : 'Importar arquivos'}</Button></div>
      </div>
    </>}
  </div>;
}


