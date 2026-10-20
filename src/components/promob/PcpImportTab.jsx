import { useState, useRef, useCallback, useEffect } from 'react';
import { toast } from 'sonner';
import { useQueryClient } from '@tanstack/react-query';
import { notifyPcpImagesSaved } from '@/lib/pcpImageHistoryQuery';
import { supabase } from '@/lib/supabaseClient';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Card } from '@/components/ui/card';
import {
  Upload, FileText, CheckCircle, RefreshCw, X, Plus, Trash2, Layers
} from 'lucide-react';
import { pcpRowIdentity } from '@/lib/pcpImportIdentity.mjs';
import PcpImagesPanel from './PcpImagesPanel';
import { imageFileKey } from '@/lib/pcpImageMatching.mjs';
import { usePcpImportSession } from '@/hooks/usePcpImportSession';
import { sectorRuntime } from '@/lib/sectorWorkspaceRuntime.mjs';
import { assertPcpParsingActive, parsePcpImportFile, pcpParsingAborted, yieldPcpParsing } from '@/lib/pcpFileParserClient';

// Pending previews can resume after route navigation; committed jobs remain owned by the session runner.
const pendingPreviews = new WeakMap();

export default function PcpImportTab({ preselectedFile, preselectedImport, clearPreselected, onPlanImport }) {
  const { session, state, scope } = usePcpImportSession();
  const { files, images, fileItems, activeFileIndex, importing, importProgress } = state;
  const queryClient = useQueryClient();
  const loading = state.loading || state.restoring;
  const lockedSelection = importing || (fileItems.length > 0 && ['paused', 'failed'].includes(state.status));
  const setFiles = value => session.set('files', value);
  const setImages = value => session.set('images', value);
  const setFileItems = value => session.set('fileItems', value);
  const setActiveFileIndex = value => session.set('activeFileIndex', value);
  const setLoading = value => session.set('loading', value);
  const hasPendingWork = fileItems.some(item => item.preview?.validRows?.length
    && (!item.preview.committed || (images.length && !item.preview.image_upload_complete)));
  const [imageBusy, setImageBusy] = useState(false);
  const fileRef = useRef(null);
  const parsing = useRef(null);
  const parsingScope = JSON.stringify([scope.accountId, scope.sectorId, scope.generation]);
  const currentParsingScope = useRef(parsingScope);
  currentParsingScope.current = parsingScope;

  useEffect(() => () => {
    const operation = parsing.current;
    if (operation) {
      operation.controller.abort();
      operation.session.set('loading', false);
      parsing.current = null;
    }
  }, [session, scope.generation]);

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
    const { signal } = operation.controller;
    const assertCurrent = () => {
      assertPcpParsingActive(signal);
      if (parsing.current !== operation || currentParsingScope.current !== operation.scope) throw pcpParsingAborted();
    };
    if (!newFileList?.length) {
      pendingPreviews.delete(session);
      setFiles([]);
      setFileItems([]);
      setLoading(false);
      parsing.current = null;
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
      if (parsing.current === operation) {
        setLoading(false);
        parsing.current = null;
      }
    }
  };

  useEffect(() => {
    const pending = pendingPreviews.get(session);
    if (!preselectedFile && !state.restoring && !importing && !parsing.current && pending) {
      void processFileList(pending.files, pending.knownImport);
    }
  }, [session, scope.generation, state.restoring]);

  // Se houver um arquivo pré-selecionado (passado por auto-detecção da aba Promob)
  useEffect(() => {
    if (preselectedFile && !importing && !state.restoring) {
      if (lockedSelection) { toast.warning('Retome ou limpe a importação preservada antes de selecionar outro arquivo.'); if (clearPreselected) clearPreselected(); return; }
      processFileList([preselectedFile], preselectedImport);
      if (clearPreselected) clearPreselected();
    }
  }, [preselectedFile, state.restoring]);

  const handleDragOver = useCallback((e) => {
    e.preventDefault();
  }, []);

  const handleDrop = useCallback((e) => {
    e.preventDefault();
    if (loading || lockedSelection || imageBusy) return;
    const droppedFiles = Array.from(e.dataTransfer.files || []);
    if (droppedFiles.length > 0) {
      processFileList([...files, ...droppedFiles]);
    }
  }, [files, loading, lockedSelection, imageBusy]);

  const handleFileChange = useCallback((e) => {
    if (loading || lockedSelection || imageBusy) return;
    const selectedFiles = Array.from(e.target.files || []);
    if (selectedFiles.length > 0) {
      processFileList([...files, ...selectedFiles]);
    }
  }, [files, loading, lockedSelection, imageBusy]);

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
    await session.start(scope, { onImagesSaved: batchId => notifyPcpImagesSaved({ ...scope, batchId }, queryClient) });
    const finished = session.getSnapshot();
    if (finished.status === 'completed') toast.success('Importação concluída. Os blocos foram confirmados pelo servidor.');
    else if (finished.status === 'failed') toast.error(finished.error);
  };

  const currentPreviewItem = fileItems[activeFileIndex] || fileItems[0];
  const activePreview = currentPreviewItem?.preview;

  return (
    <div className="space-y-6 rounded-3xl border border-border bg-card p-4 sm:p-6">
      <div className="flex items-center justify-between gap-4 flex-wrap">
        <div className="space-y-1">
          <h3 className="font-semibold text-foreground flex items-center gap-2">
            <Upload className="w-5 h-5 text-[#2d9c4a]" /> Importador PCP Padrão V2
          </h3>
          <p className="text-xs text-muted-foreground">
            Selecione ou arraste um ou múltiplos arquivos do PCP (XLSX, XLS, CSV, TSV, TXT, HTML ou XML) para produção.
          </p>
        </div>
        {files.length > 0 && (
          <div className="flex items-center gap-2">
            <Button
              variant="outline"
              size="sm"
              onClick={() => fileRef.current?.click()}
              disabled={loading || lockedSelection || imageBusy}
              className="text-xs gap-1.5"
            >
              <Plus className="w-3.5 h-3.5" /> Adicionar Arquivos
            </Button>
            <Button
              variant="ghost"
              size="sm"
              onClick={handleClearAll}
              disabled={loading || importing || imageBusy}
              className="text-xs text-rose-500 hover:text-rose-600 gap-1.5"
            >
              <Trash2 className="w-3.5 h-3.5" /> Limpar Todos
            </Button>
          </div>
        )}
      </div>

      <input
        type="file"
        ref={fileRef}
        onChange={handleFileChange}
        multiple
        accept=".xlsx,.xls,.csv,.tsv,.txt,.html,.htm,.xml"
        className="hidden"
      />

      {state.error && <div role={state.status === 'failed' ? 'alert' : 'status'} className="rounded-xl border border-border p-3 text-sm">{state.error}</div>}
      {!importing && ['paused', 'failed'].includes(state.status) && fileItems.length > 0 && <p className="text-sm text-muted-foreground">A importação foi preservada neste navegador. {importProgress.currentFileName} · {importProgress.processed} / {importProgress.total} peças confirmadas. Retome para continuar no mesmo lote.</p>}
      <PcpImagesPanel preview={activePreview} images={images} setImages={setImages}
        busy={loading || importing || imageBusy} onBusyChange={setImageBusy}
        onImagesSaved={batchId => notifyPcpImagesSaved({ ...scope, batchId }, queryClient)} />

      {files.length === 0 ? (
        <div
          onDragOver={handleDragOver}
          onDrop={handleDrop}
          role="button" tabIndex={0} aria-label="Carregar arquivo do plano de corte"
          onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); fileRef.current?.click(); } }}
          onClick={() => fileRef.current?.click()}
          className="border-2 border-dashed border-emerald-600/40 hover:border-emerald-500 rounded-2xl px-4 py-8 sm:py-10 text-center cursor-pointer transition-colors bg-card hover:bg-[#2d9c4a]/5"
        >
          <Upload className="w-9 h-9 mx-auto text-emerald-600 dark:text-emerald-400 mb-4" />
          <p className="font-medium text-foreground text-sm">Carregar arquivo do plano de corte</p>
          <p className="text-xs text-muted-foreground mt-1">ou clique para selecionar em seu computador (suporta múltiplos arquivos)</p>
          <Button className="mt-5" onClick={e => { e.stopPropagation(); fileRef.current?.click(); }}><Upload className="mr-2 h-4 w-4" />Selecionar arquivos</Button>
          <p className="text-[10px] text-muted-foreground mt-4">
            Formatos suportados: XLSX, XLS, CSV, TSV, TXT, HTML e XML
          </p>
        </div>
      ) : (
        <div className="space-y-6">
          {/* Card com a Lista de Arquivos Selecionados */}
          <Card className="p-4 border border-border/60 bg-secondary/15 space-y-3">
            <div className="flex items-center justify-between">
              <p className="text-xs font-bold text-foreground uppercase tracking-wider flex items-center gap-2">
                <Layers className="w-4 h-4 text-[#2d9c4a]" /> Arquivos Selecionados para Produção ({files.length})
              </p>
              <Badge variant="outline" className="text-xs font-semibold text-[#2d9c4a] border-[#2d9c4a]/40 bg-[#2d9c4a]/10">
                {combinedMetrics.validPieces} peças aptas totais
              </Badge>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {fileItems.map((item, idx) => (
                <div
                  key={item.id}
                  onClick={() => setActiveFileIndex(idx)}
                  className={`p-3 rounded-xl border transition-all cursor-pointer flex flex-wrap items-center justify-between gap-3 ${
                    activeFileIndex === idx
                      ? 'border-[#2d9c4a] bg-card shadow-sm'
                      : 'border-border/60 bg-card/60 hover:bg-card'
                  }`}
                >
                  <div className="flex items-center gap-2.5 min-w-0 flex-1">
                    <FileText className="w-5 h-5 text-blue-500 shrink-0" />
                    <div className="min-w-0 flex-1">
                      <p className="font-semibold text-xs text-foreground truncate">{item.file.name}</p>
                      {item.error && <p role="alert" className="text-xs text-red-600 break-words mt-1">{item.error}</p>}
                      <div className="flex items-center gap-2 text-[10px] text-muted-foreground">
                        <span>{(item.file.size / 1024).toFixed(1)} KB</span>
                        {item.preview && (
                          <span className="text-[#2d9c4a] font-bold">
                            · {item.preview.valid_pieces} peças
                          </span>
                        )}
                        {item.preview?.committed && (
                          <span className="text-emerald-500 font-bold flex items-center gap-0.5">
                            <CheckCircle className="w-2.5 h-2.5" /> Importado
                          </span>
                        )}
                      </div>
                    </div>
                  </div>
                  {item.preview?.committed && item.preview.import_batch_id && onPlanImport && (
                    <Button variant="outline" size="sm" onClick={e=>{e.stopPropagation();onPlanImport(item.preview.import_batch_id);}}>Planejar esta importação</Button>
                  )}
                  <Button
                    variant="ghost"
                    size="icon"
                    className="h-7 w-7 text-muted-foreground hover:text-rose-500 shrink-0"
                    onClick={(e) => {
                      e.stopPropagation();
                      handleRemoveFile(item.file.name);
                    }}
                    disabled={loading || lockedSelection || imageBusy}
                  >
                    <X className="w-3.5 h-3.5" />
                  </Button>
                </div>
              ))}
            </div>
          </Card>

          {loading && (
            <div className="text-center py-8 text-muted-foreground">
              <RefreshCw className="w-6 h-6 animate-spin mx-auto mb-2 text-[#2d9c4a]" />
              <p className="text-xs font-semibold">Processando e validando arquivos do PCP...</p>
            </div>
          )}

          {importing && (
            <Card className="p-5 border border-[#2d9c4a]/40 bg-[#2d9c4a]/5 space-y-3">
              <div className="flex items-center justify-between text-xs font-semibold">
                <span className="flex items-center gap-2 text-foreground">
                  <RefreshCw className="w-4 h-4 animate-spin text-[#2d9c4a]" />
                  Importando arquivo {importProgress.currentFileIndex} de {importProgress.totalFiles}: {importProgress.currentFileName}
                </span>
                <span className="text-[#2d9c4a] font-bold">
                  {importProgress.processed} / {importProgress.total} peças
                </span>
              </div>
              {importProgress.phase === 'images' && <p role="status" className="text-xs">Salvando desenhos: {importProgress.imagesProcessed} / {importProgress.imagesTotal}</p>}
              <p className="text-xs text-muted-foreground">Você pode navegar pelo sistema; esta importação continua em segundo plano nesta aba. Ao fechar a aba, retome nesta página.</p>
              <Button variant="outline" size="sm" onClick={() => session.pause()}>Pausar após o bloco atual</Button>
              <div className="w-full h-2 rounded-full bg-secondary overflow-hidden">
                <div
                  className="h-full bg-[#2d9c4a] transition-all duration-300"
                  style={{
                    width: importProgress.total > 0
                      ? `${Math.min(100, Math.round((importProgress.processed / importProgress.total) * 100))}%`
                      : '0%',
                  }}
                />
              </div>
            </Card>
          )}

          {/* Cards de Métricas Consolidadas dos Arquivos */}
          {fileItems.length > 0 && !loading && (
            <div className="space-y-6 animate-in fade-in-50 duration-200">
              <div className="grid grid-cols-2 md:grid-cols-4 xl:grid-cols-7 gap-4">
                <Card className="p-4 border border-border/60 shadow-sm text-center">
                  <p className="text-xs text-muted-foreground font-medium">Arquivos Lidos</p>
                  <p className="text-2xl font-bold text-foreground mt-1">{combinedMetrics.totalFiles}</p>
                </Card>
                <Card className="p-4 border border-border/60 shadow-sm text-center bg-green-500/5">
                  <p className="text-xs text-green-700 dark:text-green-400 font-medium">Peças Aptas Totais</p>
                  <p className="text-2xl font-bold text-green-600 dark:text-green-400 mt-1">{combinedMetrics.validPieces}</p>
                </Card>
                <Card className="p-4 border border-border/60 shadow-sm text-center bg-blue-500/5">
                  <p className="text-xs text-blue-700 dark:text-blue-400 font-medium">Pedidos</p>
                  <p className="text-2xl font-bold text-blue-600 dark:text-blue-400 mt-1">{combinedMetrics.lotsCount}</p>
                </Card>
                <Card className="p-4 border border-border/60 shadow-sm text-center bg-purple-500/5">
                  <p className="text-xs text-purple-700 dark:text-purple-400 font-medium">Capas de Cliente</p>
                  <p className="text-2xl font-bold text-purple-600 dark:text-purple-400 mt-1">{combinedMetrics.coversCount}</p>
                </Card>
                <Card className="p-4 border border-border/60 shadow-sm text-center bg-amber-500/5">
                  <p className="text-xs text-amber-700 dark:text-amber-400 font-medium">Marcenaria Manual</p>
                  <p className="text-2xl font-bold text-amber-600 dark:text-amber-400 mt-1">{combinedMetrics.manualJoinery}</p>
                </Card>
                <Card className="p-4 border border-border/60 shadow-sm text-center bg-red-500/5">
                  <p className="text-xs text-red-700 dark:text-red-400 font-medium">Erros Detectados</p>
                  <p className="text-2xl font-bold text-red-600 dark:text-red-400 mt-1">{combinedMetrics.errorLines}</p>
                </Card>
                <Card className="p-4 border border-border/60 shadow-sm text-center bg-[#2d9c4a]/10 border-[#2d9c4a]/30">
                  <p className="text-xs text-[#2d9c4a] font-medium">Lotes Gerais</p>
                  <p className="text-lg font-bold text-[#2d9c4a] mt-1 truncate" title={combinedMetrics.generalLots.join(', ')}>
                    {combinedMetrics.generalLots.length}
                  </p>
                </Card>
              </div>

              {/* Botão de Ação Principal: Confirmar e Importar Todos os Arquivos */}
              <div className="flex items-center justify-between gap-4 p-4 rounded-2xl bg-card border border-border/60 shadow-sm flex-wrap">
                <div>
                  <p className="font-bold text-sm text-foreground">Pronto para Enviar à Produção</p>
                  <p className="text-xs text-muted-foreground">
                    Confirme para criar os lotes, ordens de produção e peças no banco de dados. A coluna N identifica a peça; P e Q contêm os programas de usinagem A e B. PaiLeo, painéis e réguas sem etiqueta mantêm sua identificação e o roteiro do arquivo (AA).
                  </p>
                </div>
                <Button
                  onClick={handleImportCommitAll}
                  disabled={importing || loading || imageBusy || !hasPendingWork}
                  className="bg-[#2d9c4a] hover:bg-[#25823e] text-white font-bold text-sm px-6 h-auto min-h-11 py-3 whitespace-normal w-full sm:w-auto rounded-xl shadow-lg shadow-[#2d9c4a]/20"
                >
                  {importing ? (
                    <>
                      <RefreshCw className="w-4 h-4 animate-spin mr-2" />
                      Importando para Produção...
                    </>
                  ) : (
                    <>
                      <Upload className="w-4 h-4 mr-2" />
                      {['paused', 'failed'].includes(state.status) ? 'Retomar importação' : <>Importar {combinedMetrics.totalFiles} Arquivo(s) ({combinedMetrics.validPieces} Peças) para Produção</>}
                    </>
                  )}
                </Button>
              </div>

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
          )}
        </div>
      )}
    </div>
  );
}

