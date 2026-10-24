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
import PcpImagesPanel from './PcpImagesPanel';
import { imageFileKey, matchPcpImages } from '@/lib/pcpImageMatching.mjs';
import { PCP_UPLOAD_ACCEPT, splitPcpUploadFiles, mergePcpImageFiles } from '@/lib/pcpUploadSelection.mjs';
import UploadProgress from '@/components/ui/UploadProgress';
import { notifyPcpImportComplete } from '@/lib/pcpImportNotifications';
import { usePcpImportSession } from '@/hooks/usePcpImportSession';
import { sectorRuntime } from '@/lib/sectorWorkspaceRuntime.mjs';
import { assertPcpParsingActive, parsePcpImportFile, pcpParsingAborted, yieldPcpParsing } from '@/lib/pcpFileParserClient';

// Pending previews can resume after route navigation; committed jobs remain owned by the session runner.
const pendingPreviews = new WeakMap();
const parsingOperations = new WeakMap();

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
    && (!item.preview.committed || (images.length && !item.preview.image_upload_complete)));
  const [localImageBusy, setImageBusy] = useState(false);
  const imageBusy = localImageBusy || imageUpload.state.importing;
  const [selectionMode, setSelectionMode] = useState('current');
  const [dragging, setDragging] = useState(false);
  const fileRef = useRef(null);
  const parsing = useRef(null);
  parsing.current = parsingOperations.get(session) || null;
  const parsingScope = JSON.stringify([scope.accountId, scope.sectorId, scope.generation]);
  const currentParsingScope = useRef(parsingScope);
  currentParsingScope.current = parsingScope;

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
  const parseSingleFile = async (selectedFile, knownImport, signal, assertCurrent) => {
    validateKnownImport(knownImport);
    const { extension, rawRows } = await parsePcpImportFile(selectedFile, { signal });
    assertCurrent();

    const validRows = [];
    const errorRows = [];
    const groupMap = new Map();
    const validCustomers = new Set();
    const emptyCustomerLots = new Set();
    const customerNames = new Set();
    const clientLots = new Set();
    let unlabelledRoutedLines = 0;
    let manualJoineryLines = 0;
    const seenBarcodes = new Set();
    const clientLotCustomers = new Map();

    // Normalize identifiers once, yielding between blocks instead of monopolizing the UI thread.
    const preparedRows = [];
    const fileBarcodeSet = new Set();
    for (let index = 0; index < rawRows.length; index++) {
      if (index % 250 === 0) { await yieldPcpParsing(signal); assertCurrent(); }
      const colsClean = rawRows[index].map(cleanCell);
      const identity = pcpRowIdentity(colsClean, index + 1);
      preparedRows.push({ colsClean, identity });
      for (const code of [identity.traceabilityCode, identity.legacyTraceabilityCode]) {
        if (code) fileBarcodeSet.add(code);
      }
    }
    const fileBarcodes = [...fileBarcodeSet];

    const dbBarcodes = new Set();
    if (fileBarcodes.length > 0) {
      const chunkSize = 500;
      for (let i = 0; i < fileBarcodes.length; i += chunkSize) {
        assertCurrent();
        const chunk = fileBarcodes.slice(i, i + chunkSize);
        let duplicateRequest = supabase
          .from("production_pieces")
          .select("piece_uid,pcp_import_batch_id")
          .in("piece_uid", chunk);
        if (duplicateRequest.abortSignal) duplicateRequest = duplicateRequest.abortSignal(signal);
        const { data: dbPieces, error: duplicateError } = await duplicateRequest;
        assertCurrent();

        if (duplicateError) throw new Error(`Não foi possível conferir peças já importadas: ${duplicateError.message}`);
        if (dbPieces) {
          dbPieces.forEach(p => { if (!knownImport || p.pcp_import_batch_id !== knownImport.batchId) dbBarcodes.add(p.piece_uid); });
        }
      }
    }

    let orderCode = "";
    let generalLotCode = "";
    let customer = "";
    let projectName = "";

    for (let i = 0; i < rawRows.length; i++) {
      if (i % 250 === 0) { await yieldPcpParsing(signal); assertCurrent(); }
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
        errors.push('Lote geral PCP (campo 26) não informado.');
      } else if (generalLotCode && rowPayload.generalLotCode !== generalLotCode) {
        errors.push(`Lote geral divergente: esperado ${generalLotCode}, recebido ${rowPayload.generalLotCode}.`);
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
        const collisions = [traceabilityCode, identity.legacyTraceabilityCode].filter(code => code && dbBarcodes.has(code));
        if (collisions.length > 0) {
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
        generalLotCode: rowPayload.generalLotCode || 'Sem lote geral',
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

    assertCurrent();
    validateKnownImport(knownImport);
    return {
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
      ...(knownImport ? { import_batch_id: knownImport.batchId, raw_xml_storage_path: knownImport.rawXmlStoragePath,
        retention_until: knownImport.retentionUntil, processed_rows: 0 } : {}),
    };
  };

  // Atualiza e analisa a lista de arquivos selecionados
  const processFileList = async (newFileList, knownImport = null) => {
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
      parsing.current = null;
      if (parsingOperations.get(session) === operation) parsingOperations.delete(session);
      return;
    }

    setLoading(true);
    const uniqueFiles = [...newFileList.reduce((byName, file) => {
      if (!byName.has(file.name)) byName.set(file.name, file);
      return byName;
    }, new Map()).values()];
    const intent = { files: uniqueFiles, knownImport };
    pendingPreviews.set(session, intent);
    setFiles(uniqueFiles);

    try {
      const items = [];
      for (const file of uniqueFiles) {
        assertCurrent();
        try {
          const retained = !knownImport && fileItems.find(item => item.file === file && item.preview);
          if (retained) { items.push(retained); continue; }
          const preview = await parseSingleFile(file, knownImport, signal, assertCurrent);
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
      if (error.name !== 'AbortError') toast.error(error.message);
    } finally {
      if (parsingOperations.get(session) === operation) {
        parsingOperations.delete(session);
        setLoading(false);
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
      void processFileList(pending.files, pending.knownImport);
    }
  }, [session, scope.generation, state.restoring, state.loading]);

  // Se houver um arquivo pré-selecionado (passado por auto-detecção da aba Promob)
  useEffect(() => {
    if (preselectedFile && !importing && !state.restoring) {
      if (lockedSelection) { toast.warning('Retome ou limpe a importação preservada antes de selecionar outro arquivo.'); if (clearPreselected) clearPreselected(); return; }
      processFileList([preselectedFile], preselectedImport);
      if (clearPreselected) clearPreselected();
    }
  }, [preselectedFile, state.restoring]);

  const acceptFiles = selectedFiles => {
    if (loading || lockedSelection || imageBusy) return;
    const selected = splitPcpUploadFiles(selectedFiles);
    if (selected.images.length) setImages(current => mergePcpImageFiles(current, selected.images));
    if (selected.plans.length && selectionMode === 'current') processFileList([...files, ...selected.plans]);
    if (selected.plans.length && selectionMode === 'existing') toast.warning('Para um lote já importado, selecione apenas as imagens. Use Nova importação para carregar outro plano.');
    if (selected.unsupported.length) toast.warning(`${selected.unsupported.length} arquivo(s) em formato não suportado. Selecione um plano de corte ou imagens PNG, JPG, BMP e WebP.`);
  };

  const handleDragOver = useCallback(e => { e.preventDefault(); setDragging(true); }, []);

  const handleDrop = useCallback((e) => {
    e.preventDefault();
    setDragging(false);
    acceptFiles(Array.from(e.dataTransfer.files || []));
  }, [files, loading, lockedSelection, imageBusy, selectionMode]);

  const handleFileChange = useCallback((e) => {
    acceptFiles(Array.from(e.target.files || []));
    e.target.value = '';
  }, [files, loading, lockedSelection, imageBusy, selectionMode]);

  const handleRemoveFile = (fileName) => {
    const updated = files.filter(f => f.name !== fileName);
    processFileList(updated);
  };

  const handleClearAll = async () => {
    try { await session.clear(); pendingPreviews.delete(session); if (fileRef.current) fileRef.current.value = ''; }
    catch (error) { toast.error(`Não foi possível limpar a retomada local: ${error.message}`); }
  };

  // Métricas agregadas combinadas de todos os arquivos lidos
  const combinedMetrics = {
    totalFiles: fileItems.length,
    totalPieces: fileItems.reduce((acc, item) => acc + (item.preview?.total_lines || 0), 0),
    validPieces: fileItems.reduce((acc, item) => acc + (item.preview?.valid_pieces || 0), 0),
    manualJoinery: fileItems.reduce((acc, item) => acc + (item.preview?.manual_joinery_lines || 0), 0),
    errorLines: fileItems.reduce((acc, item) => acc + (item.preview?.error_lines || 0), 0),
    lotsCount: fileItems.reduce((acc, item) => acc + (item.preview?.lots_count || 0), 0),
    coversCount: fileItems.reduce((acc, item) => acc + (item.preview?.covers_count || 0), 0),
    generalLots: [...new Set(fileItems.map(item => item.preview?.general_lot_code).filter(Boolean))],
  };

  // The session owns the runner/checkpoints and survives this route unmounting.
  const handleImportCommitAll = async () => {
    await session.start(scope, { onImagesSaved: batchId => notifyPcpImagesSaved({ ...scope, batchId }, queryClient), onComplete: notifyPcpImportComplete });
    const finished = session.getSnapshot();
    if (finished.status === 'failed') toast.error(finished.error);
  };

  const currentPreviewItem = fileItems[activeFileIndex] || fileItems[0];
  const activePreview = currentPreviewItem?.preview;
  const selectionRows = useMemo(() => fileItems.flatMap(item => item.preview?.validRows || []), [fileItems]);
  const imageMatches = useMemo(() => matchPcpImages(selectionRows, images), [selectionRows, images]);
  const planFailures = fileItems.filter(item => item.error).length;
  const hasWarnings = combinedMetrics.errorLines > 0 || planFailures > 0 || imageMatches.conflicts.length > 0
    || imageMatches.rejected.length > 0 || imageMatches.unmatched.length > 0 && selectionRows.length > 0;
  const isReady = hasPendingWork && !loading && !importing && !imageBusy
    && !(imageUpload.state.fileItems.length > 0 && ['paused','failed'].includes(imageUpload.state.status));
  const importLabel = importing ? 'Importando para Produção...' : ['paused', 'failed'].includes(state.status)
    ? 'Retomar importação' : `Importar ${combinedMetrics.totalFiles} Arquivo(s) (${combinedMetrics.validPieces} Peças) para Produção`;

  return <div className="min-w-0 space-y-5 rounded-3xl border border-border bg-card p-4 shadow-sm sm:p-6">
    <div className="flex items-start gap-3"><Upload className="mt-1 size-7 shrink-0 text-emerald-600" /><div><h3 className="text-xl font-bold tracking-tight sm:text-2xl">Importar plano e imagens</h3><p className="mt-1 text-sm text-muted-foreground">Carregue o plano de corte e as imagens em uma única seleção.</p></div></div>
    <div className="inline-flex max-w-full rounded-full border border-border p-1" aria-label="Tipo de importação">
      {[['current','Nova importação'],['existing','Lote já importado']].map(([value,label]) => <Button key={value} type="button" variant={selectionMode===value ? 'default' : 'ghost'} className="rounded-full px-4 text-xs sm:px-6 sm:text-sm" aria-pressed={selectionMode===value} disabled={loading || lockedSelection || imageBusy} onClick={() => setSelectionMode(value)}>{label}</Button>)}
    </div>
    <input type="file" ref={fileRef} onChange={handleFileChange} multiple accept={PCP_UPLOAD_ACCEPT} aria-label="Selecionar plano e imagens" disabled={loading || lockedSelection || imageBusy} className="hidden" />
    <div onDragOver={handleDragOver} onDragLeave={() => setDragging(false)} onDrop={handleDrop} className={`flex flex-wrap items-center gap-4 rounded-2xl border border-dashed p-4 transition-colors sm:p-6 ${dragging ? 'border-emerald-600 bg-emerald-500/15' : 'border-emerald-600/50 bg-emerald-500/5'}`}>
      <span className="rounded-2xl bg-emerald-500/10 p-3 text-emerald-600"><Upload className="size-7" /></span>
      <div className="min-w-0 flex-1"><p className="font-semibold">{selectionMode==='existing' ? 'Arraste as imagens das peças aqui' : 'Arraste o plano de corte e as imagens aqui'}</p><p className="mt-1 text-sm text-muted-foreground">Selecione vários arquivos de uma só vez.</p></div>
      <Button type="button" className="w-full rounded-full sm:w-auto" disabled={loading || lockedSelection || imageBusy} onClick={() => fileRef.current?.click()}><Upload className="mr-2 size-4" />Selecionar arquivos</Button>
    </div>
    {state.error && <div role={state.status==='failed' ? 'alert' : 'status'} className="rounded-xl border border-destructive/30 bg-destructive/5 p-3 text-sm">{state.error}</div>}
    {state.lastCompletion && !files.length && <div role="status" className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-emerald-600/30 bg-emerald-500/5 p-4 text-sm"><div><strong>Carregamento completo</strong><Badge variant="outline" className="ml-2">Importado</Badge><p className="mt-1 text-xs text-muted-foreground">O formulário está pronto para outra importação.</p></div>{onPlanImport && state.lastCompletion.batches.filter(batch=>batch.id).map(batch=><Button key={batch.id} size="sm" variant="outline" onClick={()=>onPlanImport(batch.id)}>Planejar {batch.name}</Button>)}</div>}
    {!importing && ['paused','failed'].includes(state.status) && fileItems.length>0 && <p className="text-sm text-muted-foreground">A importação foi preservada neste navegador. {importProgress.currentFileName} · {importProgress.processed} / {importProgress.total} peças confirmadas. Retome para continuar no mesmo lote.</p>}
    {loading && <UploadProgress title={state.restoring ? 'Recuperando importação' : 'Analisando plano de corte'} description="Lendo os arquivos, validando as peças e conferindo possíveis duplicidades. Aguarde a conclusão." />}
    {importing && <UploadProgress title={importProgress.phase==='images' ? 'Salvando desenhos das peças' : 'Importando plano de corte'}
      completed={importProgress.phase==='images' ? importProgress.imagesProcessed : importProgress.processed}
      total={importProgress.phase==='images' ? importProgress.imagesTotal : importProgress.total}
      description={importProgress.phase==='images' ? `${importProgress.imagesProcessed || 0} / ${importProgress.imagesTotal || 0} imagens confirmadas` : `Arquivo ${importProgress.currentFileIndex} de ${importProgress.totalFiles}: ${importProgress.currentFileName} · ${importProgress.processed} / ${importProgress.total} peças`}>
      <div className="flex flex-wrap items-center justify-between gap-2"><p className="text-xs text-muted-foreground">Você pode navegar pelo sistema. Ao fechar a aba, retome a importação nesta página.</p><Button size="sm" variant="outline" onClick={() => session.pause()}>Pausar após o bloco atual</Button></div>
    </UploadProgress>}
    <div className={`grid min-w-0 items-stretch gap-4 ${selectionMode==='current' ? 'lg:grid-cols-2' : ''}`}>
      {selectionMode==='current' && <Card className="flex min-w-0 flex-col space-y-4 rounded-2xl border border-border p-4 sm:p-5">
        <h4 className="flex flex-wrap items-center gap-2 font-semibold"><FileText className="size-5" />Plano de corte <span className="rounded-full bg-muted px-3 py-1 text-xs font-medium text-muted-foreground">Obrigatório</span></h4>
        <div className="max-h-52 flex-1 space-y-2 overflow-y-auto">
          {files.map(file => { const index=fileItems.findIndex(item=>item.file===file || item.file.name===file.name); const item=fileItems[index]; return <div key={file.name} className={`flex items-start gap-3 rounded-xl border p-3 ${activeFileIndex===index ? 'border-emerald-600/40 bg-emerald-500/5' : 'border-border'}`}>
            <FileText className="mt-1 size-8 shrink-0 text-emerald-600" />
            <button type="button" className="min-w-0 flex-1 text-left" disabled={!item || loading} onClick={() => setActiveFileIndex(index)} aria-label={`Conferir plano ${file.name}`}><span className="block truncate text-sm font-semibold" title={file.name}>{file.name}</span><span className="text-xs text-muted-foreground">{file.name.split('.').pop().toUpperCase()} · {(file.size/1024).toLocaleString('pt-BR',{maximumFractionDigits:1})} KB{item?.preview && ` · ${item.preview.valid_pieces} peças aptas`}</span>{item?.preview?.committed && <span className="mt-1 block text-xs font-semibold text-emerald-700 dark:text-emerald-400">Importado</span>}{item?.error && <span role="alert" className="mt-1 block break-words text-xs text-destructive">{item.error}</span>}</button>
            <Button type="button" size="icon" variant="ghost" aria-label={`Remover plano ${file.name}`} disabled={loading || lockedSelection || imageBusy} onClick={() => handleRemoveFile(file.name)}><X className="size-4" /></Button>
          </div>; })}
          {!files.length && <div className="rounded-xl border border-border bg-muted/20 px-4 py-6 text-sm text-muted-foreground">Selecione o arquivo do plano de corte.</div>}
        </div>
        {fileItems.some(item=>item.preview) && !loading && <p className="flex items-center gap-2 text-sm font-semibold text-emerald-700 dark:text-emerald-400"><CheckCircle className="size-4" />{fileItems.length===1 ? 'Plano reconhecido' : `${fileItems.filter(item=>item.preview).length} planos reconhecidos`}</p>}
        <p className="border-t border-border pt-3 text-xs text-muted-foreground">CSV, XLSX, XLS, TSV, TXT, HTML e XML</p>
      </Card>}
      <PcpImagesPanel preview={activePreview} images={images} setImages={setImages} selectionMode={selectionMode} onModeChange={setSelectionMode}
        imageUpload={imageUpload}
        busy={loading || importing || imageBusy} onBusyChange={setImageBusy} onImagesSaved={batchId=>notifyPcpImagesSaved({...scope,batchId},queryClient)} />
    </div>
    {selectionMode==='current' && <>
      <div className="space-y-3 rounded-2xl border border-border p-4">
        <div className="flex items-start gap-3">{hasWarnings ? <AlertCircle className="mt-0.5 size-6 shrink-0 text-amber-600" /> : <CheckCircle className={`mt-0.5 size-6 shrink-0 ${isReady ? 'text-emerald-600' : 'text-muted-foreground'}`} />}<div className="min-w-0 flex-1"><p className="font-semibold">{importing ? 'Importação em andamento' : state.status==='completed' ? 'Importação concluída' : hasWarnings ? 'Confira as pendências antes de importar' : isReady ? 'Pronto para importar' : 'Aguardando plano de corte'}</p><p className="mt-1 text-sm text-muted-foreground">{files.length+images.length} arquivo(s) selecionado(s) · {imageMatches.matched.length} imagem(ns) vinculada(s){combinedMetrics.validPieces>0 && ` · ${combinedMetrics.validPieces} peças aptas`}</p></div>{isReady && !hasWarnings && <Badge className="bg-emerald-500/10 text-emerald-800 dark:text-emerald-300">Sem conflitos</Badge>}</div>
        {hasWarnings && <p role="alert" className="text-xs text-amber-700 dark:text-amber-400">{combinedMetrics.errorLines+planFailures} pendência(s) no plano · {imageMatches.unmatched.length} imagem(ns) sem correspondência · {imageMatches.conflicts.length} nome(s) repetido(s). Somente peças aptas e imagens correspondentes serão enviadas.</p>}
        {fileItems.length>0 && !loading && <details className="group border-t border-border pt-3">
          <summary className="flex cursor-pointer list-none items-center justify-between gap-2 text-sm font-medium">Pedidos, peças e validação do plano <ChevronDown className="size-4 transition-transform group-open:rotate-180" /></summary>
          <div className="mt-4 space-y-4"><dl className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">{[['Arquivos lidos',combinedMetrics.totalFiles],['Peças aptas',combinedMetrics.validPieces],['Pedidos',combinedMetrics.lotsCount],['Capas de cliente',combinedMetrics.coversCount],['Marcenaria manual',combinedMetrics.manualJoinery],['Erros detectados',combinedMetrics.errorLines],['Lotes gerais',combinedMetrics.generalLots.length]].map(([label,value])=><div key={label}><dt className="text-xs text-muted-foreground">{label}</dt><dd className="font-bold">{value}</dd></div>)}</dl>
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
                    {activePreview.groups?.slice(0, 100).map((group) => (
                      <div key={`${group.clientLotCode}-${group.customer}`} className="grid grid-cols-4 gap-2 px-3 py-2 text-[11px]">
                        <span className="font-mono font-bold text-foreground truncate">{group.clientLotCode}</span>
                        <span className="text-muted-foreground truncate">{group.customer}</span>
                        <span className="text-right font-medium text-foreground">{group.pieces} peças</span>
                        <span className="text-right font-bold text-[#2d9c4a]">{group.validPieces} válidas</span>
                      </div>
                    ))}
                  </div>
                  {activePreview.unlabelled_routed_lines > 0 && <p className="text-xs text-muted-foreground">{activePreview.unlabelled_routed_lines} peça(s) sem etiqueta física: identificação da peça preservada e produção conforme o roteiro do arquivo.</p>}
                  {activePreview.errors?.length > 0 && <div role="alert" className="rounded-xl border border-rose-500/30 bg-rose-500/5 p-3 text-xs">
                    <p className="font-semibold">Confira as {activePreview.errors.length} linha(s) com erro. Somente peças aptas serão importadas.</p>
                    <ul className="mt-2 space-y-1">{activePreview.errors.slice(0, 20).map(row => <li key={row.row_number}>Linha {row.row_number}: {row.errors.join(' ')}</li>)}</ul>
                    {activePreview.errors.length > 20 && <p className="mt-2">Mais {activePreview.errors.length - 20} linha(s) com erro no arquivo. Corrija o arquivo e analise novamente.</p>}
                  </div>}
                  {activePreview.committed && activePreview.import_batch_id && onPlanImport && <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-emerald-500/30 bg-emerald-500/5 p-4">
                    <div><p className="text-sm font-semibold">Importação processada. Próximo passo: programar.</p><p className="mt-1 text-xs text-muted-foreground">O plano usa esta origem, sem repetir a importação.</p></div>
                    <Button onClick={()=>onPlanImport(activePreview.import_batch_id)}>Planejar esta importação</Button>
                  </div>}
                </Card>
              )}

          </div>
        </details>}
      </div>
      <div className="flex flex-wrap items-center justify-between gap-4 border-t border-border pt-4">
        <p className="flex items-start gap-2 text-xs text-muted-foreground"><Info className="size-4 shrink-0" /><span>Os arquivos serão salvos ao confirmar a importação.<br />As imagens são opcionais.</span></p>
        <div className="flex w-full flex-wrap gap-2 sm:w-auto"><Button type="button" variant="outline" className="flex-1 rounded-full sm:flex-none" onClick={handleClearAll} disabled={loading || importing || imageBusy}>Cancelar</Button><Button type="button" className="flex-1 rounded-full sm:flex-none" onClick={handleImportCommitAll} disabled={!isReady} aria-label={importLabel}>{importing ? <RefreshCw className="mr-2 size-4 animate-spin" /> : <Upload className="mr-2 size-4" />}{importing ? 'Importando para Produção...' : ['paused','failed'].includes(state.status) ? 'Retomar importação' : 'Importar arquivos'}</Button></div>
      </div>
    </>}
  </div>;
}
