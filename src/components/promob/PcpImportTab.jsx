import { useRef, useCallback, useEffect } from 'react';
import { toast } from 'sonner';
import { supabase } from '@/lib/supabaseClient';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Card } from '@/components/ui/card';
import {
  Upload, FileText, CheckCircle, RefreshCw, X, Plus, Trash2, Layers
} from 'lucide-react';
import * as XLSX from 'xlsx';
import { pcpRowIdentity, parsePcpDelimitedText } from '@/lib/pcpImportIdentity.mjs';
import PcpImagesPanel from './PcpImagesPanel';
import PcpImportProgress from './PcpImportProgress';
import { usePcpImportSession, usePcpImportField } from '@/hooks/usePcpImportSession';
import { PCP_IMPORT_CANCELLED } from '@/lib/pcpImportSession.mjs';
import { savePcpImages } from '@/lib/pcpImageService';
import { imageFileKey, matchPcpImages } from '@/lib/pcpImageMatching.mjs';
import { sectorRuntime } from '@/lib/sectorWorkspaceRuntime.mjs';
import { assertSafeImportFile, assertWorksheetBounds } from '@/lib/spreadsheetSecurity';

export default function PcpImportTab({ preselectedFile, clearPreselected, onPlanImport }) {
  const { session, snapshot } = usePcpImportSession();
  const [files, setFiles] = usePcpImportField(session, snapshot, 'files');
  const [images, setImages] = usePcpImportField(session, snapshot, 'images');
  const [imageBusy, setImageBusy] = usePcpImportField(session, snapshot, 'imageBusy');
  const [fileItems, setFileItems] = usePcpImportField(session, snapshot, 'fileItems');
  const [activeFileIndex, setActiveFileIndex] = usePcpImportField(session, snapshot, 'activeFileIndex');
  const [loading, setLoading] = usePcpImportField(session, snapshot, 'loading');
  const importing = snapshot.importing;
  const [importProgress, setImportProgress] = usePcpImportField(session, snapshot, 'importProgress');
  const [imageProgress, setImageProgress] = usePcpImportField(session, snapshot, 'imageProgress');
  const fileRef = useRef(null);
  const consumedPreselection = useRef(null);

  const cleanCell = (val) => {
    if (val === undefined || val === null) return "";
    let s = String(val).trim();
    if (s.startsWith('"') && s.endsWith('"')) {
      s = s.substring(1, s.length - 1).trim();
    }
    return s;
  };

  const getFileExtension = (fileName = '') => {
    const ext = String(fileName).split('.').pop()?.toLowerCase();
    return ext && ext !== fileName ? ext : 'bin';
  };

  const getContentType = (file) => {
    if (file?.type) return file.type;
    const ext = getFileExtension(file?.name);
    const contentTypes = {
      csv: 'text/csv',
      html: 'text/html',
      htm: 'text/html',
      txt: 'text/plain',
      tsv: 'text/tab-separated-values',
      xls: 'application/vnd.ms-excel',
      xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      xml: 'application/xml',
    };
    return contentTypes[ext] || 'application/octet-stream';
  };

  const safeStorageSegment = (value, fallback = 'sem-identificacao') => {
    const clean = String(value || '')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-zA-Z0-9._-]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 80);
    return clean || fallback;
  };

  const buildOriginalFileStoragePath = (file, preview) => {
    const now = new Date();
    const year = now.getFullYear();
    const month = String(now.getMonth() + 1).padStart(2, '0');
    const lotOrOrder = safeStorageSegment(
      preview?.order_code || preview?.general_lot_code || file?.name,
      'pcp'
    );
    const uniqueId = globalThis.crypto?.randomUUID?.() || `${Date.now()}-${Math.random().toString(36).slice(2)}`;
    const fileName = safeStorageSegment(file?.name, `pcp-original.${getFileExtension(file?.name)}`);
    return `${year}/${month}/${lotOrOrder}/${uniqueId}/${fileName}`;
  };

  const archiveOriginalFile = async (file, preview) => {
    const storagePath = buildOriginalFileStoragePath(file, preview);
    const { error } = await supabase.storage
      .from('productive-backups')
      .upload(storagePath, file, {
        contentType: getContentType(file),
        upsert: false,
      });

    if (error) {
      throw new Error(`Falha ao salvar o arquivo original no Storage: ${error.message}`);
    }

    return {
      storagePath,
      retentionUntil: new Date(Date.now() + 4 * 365.25 * 24 * 60 * 60 * 1000).toISOString(),
    };
  };

  const removeArchivedFile = async (storagePath) => {
    if (!storagePath) return;
    const { error } = await supabase.storage
      .from('productive-backups')
      .remove([storagePath]);
    if (error) {
      console.warn('Nao foi possivel remover arquivo original apos falha de importacao:', error);
    }
  };

  // Processa um único arquivo e retorna seu preview
  const parseSingleFile = async (selectedFile) => {
    const extension = assertSafeImportFile(
      selectedFile,
      ['xlsx', 'xls', 'csv', 'tsv', 'txt', 'html', 'htm', 'xml']
    );
    const isBinary = ['xlsx', 'xls'].includes(extension);

    let rawRows = [];

    if (isBinary) {
      const arrayBuffer = await selectedFile.arrayBuffer();
      const workbook = XLSX.read(arrayBuffer, { type: 'array' });
      const sheetName = workbook.SheetNames[0];
      const worksheet = workbook.Sheets[sheetName];
      assertWorksheetBounds(worksheet, XLSX.utils);
      const sheetData = XLSX.utils.sheet_to_json(worksheet, { header: 1, raw: false, defval: '' });

      for (let i = 0; i < sheetData.length; i++) {
        const rowData = sheetData[i];
        if (!rowData || rowData.length === 0) continue;
        const cells = rowData.map(c => String(c ?? ''));
        if (!cells.some(value => value.trim())) continue;
        // Some legacy XLS files contain a delimited line fragmented into cells;
        // native spreadsheets already have one field per column.
        if (cells[0].includes(';')) rawRows.push(...parsePcpDelimitedText(cells.join('')));
        else rawRows.push(cells);
      }
    } else {
      const arrayBuffer = await selectedFile.arrayBuffer();
      let text = "";
      try {
        const decoder = new TextDecoder("utf-8", { fatal: true });
        text = decoder.decode(arrayBuffer);
        if (text.includes("\uFFFD")) throw new Error("Caracteres corrompidos.");
      } catch {
        const decoder = new TextDecoder("iso-8859-1");
        text = decoder.decode(arrayBuffer);
      }

      rawRows = parsePcpDelimitedText(text);
    }

    const validRows = [];
    const errorRows = [];
    const normalizedRows = [];
    const seenBarcodes = new Set();
    const clientLotCustomers = new Map();

    const fileBarcodes = [...new Set(rawRows.flatMap((cols, rowIndex) => {
      const colsClean = cols.map(cleanCell);
      const identity = pcpRowIdentity(colsClean, rowIndex + 1);
      return [identity.traceabilityCode, identity.legacyTraceabilityCode].filter(Boolean);
    }).filter(Boolean))];

    const dbBarcodes = new Set();
    if (fileBarcodes.length > 0) {
      const chunkSize = 500;
      for (let i = 0; i < fileBarcodes.length; i += chunkSize) {
        const chunk = fileBarcodes.slice(i, i + chunkSize);
        const { data: dbPieces, error: duplicateError } = await supabase
          .from("production_pieces")
          .select("piece_uid")
          .in("piece_uid", chunk);
        
        if (duplicateError) throw new Error(`Não foi possível conferir peças já importadas: ${duplicateError.message}`);
        if (dbPieces) {
          dbPieces.forEach(p => dbBarcodes.add(p.piece_uid));
        }
      }
    }

    let orderCode = "";
    let generalLotCode = "";
    let customer = "";
    let projectName = "";

    for (let i = 0; i < rawRows.length; i++) {
      const cols = rawRows[i];
      const rowNum = i + 1;
      const colsClean = cols.map(cleanCell);
      const identity = pcpRowIdentity(colsClean, rowNum);
      const { physicalBarcode, machiningCode, manualJoinery, traceabilityCode, routedWithoutLabel } = identity;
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
        pieceCode: machiningCode || traceabilityCode,
        machiningCode,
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
      normalizedRows.push({ ...rowPayload, validationErrors: errors });
    }

    const totalPieces = normalizedRows.length;
    const groupMap = new Map();
    normalizedRows.forEach((row) => {
      const key = row.clientLotCode || `linha-sem-lote-${row.row_number}`;
      const current = groupMap.get(key) || {
        generalLotCode: row.generalLotCode || 'Sem lote geral',
        clientLotCode: row.clientLotCode || 'Sem pedido',
        orderCode: row.orderCode || 'Sem pedido',
        customer: row.customer || 'Cliente não informado',
        pieces: 0,
        validPieces: 0,
        manualJoineryPieces: 0,
      };
      current.pieces += 1;
      if (row.validationErrors.length === 0) current.validPieces += 1;
      if (row.manualJoinery) current.manualJoineryPieces += 1;
      groupMap.set(key, current);
    });

    const validCustomers = new Set();
    const emptyCustomerLots = new Set();
    normalizedRows.forEach((row) => {
      const customerClean = (row.customer || '').trim();
      if (!customerClean || customerClean === 'Cliente não informado') {
        if (row.clientLotCode) emptyCustomerLots.add(row.clientLotCode);
      } else {
        validCustomers.add(customerClean);
      }
    });

    const groups = [...groupMap.values()].sort((a, b) => b.pieces - a.pieces);

    return {
      file_name: selectedFile.name,
      file_size: selectedFile.size,
      general_lot_code: generalLotCode || selectedFile.name.replace(/\.[^.]+$/, ''),
      total_lines: rawRows.length,
      valid_lines: validRows.length,
      total_pieces: totalPieces,
      valid_pieces: validRows.length,
      error_lines: errorRows.length,
      unlabelled_routed_lines: normalizedRows.filter(row => row.routedWithoutLabel).length,
      manual_joinery_lines: normalizedRows.filter(row => row.manualJoinery).length,
      errors: errorRows,
      lot_code: generalLotCode,
      order_code: orderCode,
      customer: customer,
      project_name: projectName,
      validRows: validRows,
      groups,
      lots_count: new Set(normalizedRows.map(row => row.clientLotCode).filter(Boolean)).size,
      orders_count: new Set(normalizedRows.map(row => row.orderCode).filter(Boolean)).size,
      customers_count: new Set(normalizedRows.map(row => row.customer).filter(Boolean)).size,
      covers_count: validCustomers.size + emptyCustomerLots.size,
    };
  };

  // Atualiza e analisa a lista de arquivos selecionados
  const processFileList = async (newFileList) => {
    const live = session.getSnapshot();
    if (live.loading || live.importing || live.imageBusy) return;
    session.set('outcome', null);
    setImageProgress(null);
    if (!newFileList || newFileList.length === 0) {
      setFiles([]);
      setFileItems([]);
      return;
    }

    setLoading(true);
    const uniqueFiles = [];
    const seenNames = new Set();

    newFileList.forEach(f => {
      if (!seenNames.has(f.name)) {
        seenNames.add(f.name);
        uniqueFiles.push(f);
      }
    });

    setFiles(uniqueFiles);

    const items = [];
    for (const f of uniqueFiles) {
      try {
        const preview = await parseSingleFile(f);
        items.push({ id: f.name, file: f, preview, error: null });
      } catch (err) {
        items.push({ id: f.name, file: f, preview: null, error: err.message });
      }
    }

    setFileItems(items);
    setLoading(false);
    const readableFiles = items.filter(item => !item.error).length;
    const failedFiles = items.length - readableFiles;
    if (readableFiles) toast.success(`${readableFiles} arquivo(s) lido(s) com sucesso! Analise o preview antes de importar.`);
    if (failedFiles) toast.error(`${failedFiles} arquivo(s) não puderam ser lidos. Confira o erro em cada arquivo e tente novamente.`);
  };

  // Se houver um arquivo pré-selecionado (passado por auto-detecção da aba Promob)
  useEffect(() => {
    if (preselectedFile && consumedPreselection.current !== preselectedFile && !loading && !importing && !imageBusy) {
      consumedPreselection.current = preselectedFile;
      processFileList([preselectedFile]);
      if (clearPreselected) clearPreselected();
    }
  }, [preselectedFile, loading, importing, imageBusy]);

  const handleDragOver = useCallback((e) => {
    e.preventDefault();
  }, []);

  const handleDrop = useCallback((e) => {
    e.preventDefault();
    if (loading || importing || imageBusy) return;
    const droppedFiles = Array.from(e.dataTransfer.files || []);
    if (droppedFiles.length > 0) {
      processFileList([...files, ...droppedFiles]);
    }
  }, [files, loading, importing, imageBusy]);

  const handleFileChange = useCallback((e) => {
    if (loading || importing || imageBusy) return;
    const selectedFiles = Array.from(e.target.files || []);
    if (selectedFiles.length > 0) {
      processFileList([...files, ...selectedFiles]);
    }
  }, [files, loading, importing, imageBusy]);

  const handleRemoveFile = (fileName) => {
    const updated = files.filter(f => f.name !== fileName);
    processFileList(updated);
  };

  const handleClearAll = () => {
    if (!session.clear()) return;
    if (fileRef.current) fileRef.current.value = '';
  };

  const handleCancelImport = () => {
    if (globalThis.confirm('Cancelar a importação? O envio em andamento será concluído e as peças e imagens já confirmadas serão preservadas.')) session.requestCancel();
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

  // Salva e submete todos os arquivos selecionados para produção em lote
  const handleImportCommitAll = async () => {
    const runItems = fileItems.map(item => ({ ...item, preview: item.preview ? { ...item.preview } : null }));
    const publishItems = () => setFileItems(runItems.map(item => ({ ...item, preview: item.preview ? { ...item.preview } : null })));
    const validItems = runItems.filter(item => item.preview && item.preview.validRows && item.preview.validRows.length > 0 && !item.preview.committed);
    if (validItems.length === 0) {
      toast.error('Nenhum arquivo válido disponível para importação.');
      return;
    }

    let importGuard, run;
    let outcome = 'error';
    const captured = sectorRuntime.snapshot();
    try {
      importGuard = sectorRuntime.beginLocalWrite();
      run = session.begin(() => {
        const current = sectorRuntime.snapshot();
        if (current.generation !== captured.generation || current.context?.id !== captured.context?.id
          || current.context?.accountId !== captured.context?.accountId) {
          throw Object.assign(new Error('O contexto de acesso mudou. Confirme seu setor antes de continuar.'), { code: 'SECTOR_CONTEXT_CHANGED' });
        }
      });
      if (!run) { importGuard.finish(); return; }
    } catch (error) { importGuard?.finish(); toast.error(error.message); return; }
    try {
    let totalPiecesCreatedAll = 0;
    let successfulFiles = 0;
    const selectedImageMatch = matchPcpImages(validItems.flatMap(item => item.preview.validRows), images, []);
    let imageWarnings = selectedImageMatch.unmatched.length || selectedImageMatch.conflicts.length ? 1 : 0;
    const failedFiles = [];
    const userRes = await supabase.auth.getUser();
    run.check();
    if (userRes.error || !userRes.data.user || userRes.data.user.id !== session.ownerId) throw new Error('Entre novamente para importar o arquivo.');

    for (let fIdx = 0; fIdx < validItems.length; fIdx++) {
      run.check();
      const item = validItems[fIdx];
      const preview = item.preview;
      const fileObj = item.file;
      setImageProgress(images.length ? { phase: 'waiting', selected: images.length, completed: 0, total: null } : null);

      setImportProgress({
        currentFileIndex: fIdx + 1,
        totalFiles: validItems.length,
        currentFileName: fileObj.name,
        processed: 0,
        total: preview.validRows.length,
      });

      let batchId = preview.import_batch_id || null;
      let archivedPath = preview.raw_xml_storage_path || null;
      let retentionUntil = preview.retention_until || null;
      let archiveCreatedBeforeBatch = null;

      try {
        run.check();
        if (batchId) {
          const { data: existingBatch, error: resetError } = await supabase
            .from('promob_import_batches')
            .update({ status: 'pending', error_message: null })
            .eq('id', batchId)
            .select('id, raw_xml_storage_path, retention_until')
            .maybeSingle();

          if (resetError) throw resetError;
          if (!existingBatch) {
            batchId = null;
            item.preview.import_batch_id = null;
            item.preview.raw_xml_storage_path = null;
            item.preview.retention_until = null;
          } else {
            archivedPath = existingBatch.raw_xml_storage_path || archivedPath;
            retentionUntil = existingBatch.retention_until || retentionUntil;
          }
        }

        run.check();
        if (!archivedPath) {
          const archived = await archiveOriginalFile(fileObj, preview);
          archivedPath = archived.storagePath;
          retentionUntil = archived.retentionUntil;
          archiveCreatedBeforeBatch = archived.storagePath;
          item.preview.raw_xml_storage_path = archivedPath;
          item.preview.retention_until = retentionUntil;
          publishItems();
        }

        run.check();
        if (!batchId) {
          const { data: batch, error: batchError } = await supabase.rpc('create_pcp_import_batch', { p_file: {
            file_name: fileObj.name,
            general_lot_code: preview.general_lot_code || fileObj.name.replace(/\.[^.]+$/, ''),
            file_size: fileObj.size,
            source_format: fileObj.name.split('.').pop()?.toLowerCase() || 'xlsx',
            total_lines: preview.total_lines,
            valid_lines: preview.valid_lines,
            raw_xml_storage_path: archivedPath,
          } });

          if (batchError) throw batchError;
          batchId = batch.id;
          item.preview.import_batch_id = batchId;
          item.preview.raw_xml_storage_path = archivedPath;
          item.preview.retention_until = retentionUntil;
          archiveCreatedBeforeBatch = null;
        } else if (archivedPath && archivedPath !== preview.raw_xml_storage_path) {
          const { error: archiveUpdateError } = await supabase
            .from('promob_import_batches')
            .update({
              raw_xml_storage_path: archivedPath,
              retention_until: retentionUntil,
              backup_status: 'realizado',
              file_size: fileObj.size,
            })
            .eq('id', batchId);

          if (archiveUpdateError) throw archiveUpdateError;
          item.preview.raw_xml_storage_path = archivedPath;
          item.preview.retention_until = retentionUntil;
        }

        publishItems();
        const chunkSize = 50;
        const chunks = [];
        for (let index = 0; index < preview.validRows.length; index += chunkSize) {
          chunks.push(preview.validRows.slice(index, index + chunkSize));
        }

        let commitRes = null;
        let processed = 0;
        for (let index = 0; index < chunks.length; index += 1) {
          // Never abort a committed RPC in flight; stop before submitting the next chunk.
          run.check();
          const { data, error: commitError } = await supabase.rpc(
            "commit_pcp_import",
            {
              p_batch_id: batchId,
              p_order_code: preview.order_code || `PED-${Date.now()}`,
              p_lot_code: preview.lot_code || `LOTE-${Date.now()}`,
              p_customer: preview.customer || "Consumidor Final",
              p_project_name: preview.project_name || "Projeto Manual",
              p_mapping_profile: "pcp_promob_semicolon_v2",
              p_mapping_version: 2,
              p_rows: chunks[index],
              p_finalize: index === chunks.length - 1,
            }
          );

          if (commitError) throw commitError;
          commitRes = data;
          processed += chunks[index].length;
          setImportProgress({
            currentFileIndex: fIdx + 1,
            totalFiles: validItems.length,
            currentFileName: fileObj.name,
            processed,
            total: preview.validRows.length,
          });
        }

        totalPiecesCreatedAll += Number(commitRes?.pieces_created || 0);
        successfulFiles += 1;
        item.preview.committed = true;
        item.preview.import_batch_id = batchId;
        item.preview.import_error = null;
        publishItems();
        // Optional uploads cannot mark an already committed production batch as failed.
        if (images.length) {
          try {
            run.check();
            setImageProgress({ phase: 'preparing', selected: images.length, completed: 0, total: null });
            item.preview.image_upload_result = await savePcpImages(batchId, preview.validRows, images, setImageProgress, run);
            run.check();
            const imageResult = item.preview.image_upload_result;
            if (imageResult.failures.length || imageResult.conflicts || imageResult.warnings?.length) {
              imageWarnings++;
              toast.warning(`Lote ${preview.general_lot_code} importado. Algumas imagens precisam de revisão ou novo envio.`);
            }
          } catch (imageError) {
            if ([PCP_IMPORT_CANCELLED, 'PCP_IMPORT_SESSION_CHANGED', 'SECTOR_CONTEXT_CHANGED'].includes(imageError.code)) throw imageError;
            imageWarnings++;
            setImageProgress(previous => ({ ...previous, phase: 'error', error: imageError.message }));
            item.preview.image_upload_result = { saved: 0, unchanged: 0, failures: [{ name: 'Imagens', message: imageError.message }] };
            toast.warning('Produção importada; imagens pendentes. Use Salvar imagens neste lote para tentar novamente.');
          }
        }
      } catch (err) {
        if ([PCP_IMPORT_CANCELLED, 'PCP_IMPORT_SESSION_CHANGED', 'SECTOR_CONTEXT_CHANGED'].includes(err.code)) {
          item.preview.import_error = err.message;
          throw err;
        }
        run.assertContext();
        if (!batchId && archiveCreatedBeforeBatch) {
          await removeArchivedFile(archiveCreatedBeforeBatch);
          item.preview.raw_xml_storage_path = null;
          item.preview.retention_until = null;
        }
        if (batchId && !item.preview.committed) {
          await supabase
            .from('promob_import_batches')
            .update({ status: 'error', error_message: err.message })
            .eq('id', batchId);
        }
        item.preview.import_error = err.message;
        failedFiles.push({ fileName: fileObj.name, message: err.message });
        toast.error(`Erro ao importar arquivo ${fileObj.name}: ${err.message}`);
      }
    }

    run.check();
    outcome = failedFiles.length || imageWarnings ? 'partial' : 'completed';
    if (failedFiles.length === 0 && imageWarnings) {
      toast.warning(`Produção confirmada: ${totalPiecesCreatedAll} peças. Há imagens pendentes; confira o andamento antes de encerrar.`);
    } else if (failedFiles.length === 0) {
      toast.success(`Importação concluída com sucesso! ${totalPiecesCreatedAll} peças criadas para produção.`);
    } else if (successfulFiles > 0) {
      toast.warning(
        `Importação parcial: ${successfulFiles} arquivo(s) concluído(s) e ${failedFiles.length} com erro. ${totalPiecesCreatedAll} peças confirmadas.`
      );
    } else {
      toast.error(
        `Nenhum arquivo foi importado. Verifique o erro exibido e tente novamente.`
      );
    }
    publishItems();
    } catch (error) {
      outcome = error.code === PCP_IMPORT_CANCELLED ? 'cancelled'
        : ['PCP_IMPORT_SESSION_CHANGED', 'SECTOR_CONTEXT_CHANGED'].includes(error.code) ? 'paused' : 'error';
      if (outcome === 'cancelled') toast.warning(error.message);
      else toast.error(error.message);
    } finally {
      publishItems();
      run.finish(outcome);
      importGuard.finish();
    }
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
              disabled={loading || importing || imageBusy}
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

      <PcpImagesPanel preview={activePreview} images={images} setImages={setImages}
        busy={loading || importing || imageBusy} onBusyChange={setImageBusy} />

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
                    disabled={loading || importing || imageBusy}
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

          <PcpImportProgress importing={importing} progress={importProgress} images={imageProgress}
            outcome={snapshot.outcome} cancelRequested={snapshot.cancelRequested} onCancel={handleCancelImport} />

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
                    Confirme para criar os lotes, ordens de produção e peças no banco de dados. PaiLeo, painéis e suas réguas sem etiqueta mantêm o código de usinagem (N) e o roteiro do arquivo (AA).
                  </p>
                </div>
                <Button
                  onClick={handleImportCommitAll}
                  disabled={importing || loading || imageBusy || combinedMetrics.validPieces === 0}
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
                      Importar {combinedMetrics.totalFiles} Arquivo(s) ({combinedMetrics.validPieces} Peças) para Produção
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
                  {activePreview.unlabelled_routed_lines > 0 && <p className="text-xs text-muted-foreground">{activePreview.unlabelled_routed_lines} peça(s) sem etiqueta física: código de usinagem preservado e produção conforme o roteiro do arquivo.</p>}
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

