import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ImagePlus, FolderOpen, Search, Upload, X, CheckCircle, ChevronDown, Ruler } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { supabase } from '@/lib/supabaseClient';
import { getWorkspaceContext } from '@/lib/sectorWorkspaceRuntime.mjs';
import PcpImageEdges from './PcpImageEdges';
import { diagramMeters } from '@/lib/pcpDiagram.mjs';
import { inspectPcpDiagram, cachedPcpDiagram } from '@/lib/pcpDiagramClient';
import { IMAGE_ACCEPT } from '@/lib/pcpImageMatching.mjs';
import { copyPcpUiFiles, mergePcpUiImages } from '@/lib/pcpImageUiPreparation.mjs';
import { usePcpImageUiMatches } from '@/hooks/usePcpImageUiMatches';
import UploadProgress from '@/components/ui/UploadProgress';
import { notifyPcpImportComplete } from '@/lib/pcpImportNotifications';
import { loadPcpImages, loadPcpImageRows, savePcpImages } from '@/lib/pcpImageService';
import { pcpImagePreviewUrl } from '@/lib/pcpImagePreviewUrl';

const EMPTY_ROWS = [];
const NOOP = () => {};
const MemoImageEdges = memo(PcpImageEdges);

function ImagePreview({ file, stored, name, scopeKey }) {
  const [url, setUrl] = useState('');
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let active = true, local;
    setUrl(''); setFailed(false);
    if (file) { local = URL.createObjectURL(file); setUrl(local); }
    else if (stored) pcpImagePreviewUrl(stored.storage_path).then(signedUrl => {
      if (!active) return;
      setUrl(signedUrl);
    }).catch(() => { if (active) setFailed(true); });
    return () => { active = false; if (local) URL.revokeObjectURL(local); };
  }, [file, stored?.storage_path, scopeKey]);
  if (failed) return <span className="text-xs text-muted-foreground">Prévia indisponível</span>;
  return url ? <a href={url} target="_blank" rel="noopener noreferrer" aria-label={`Ampliar ${name}`}><img src={url} alt={name} loading="lazy" onError={() => setFailed(true)} className="h-28 w-full object-contain bg-white rounded-lg" /></a> : <span className="text-xs">Carregando imagem…</span>;
}

function ImagePieceRows({ rows }) {
  const [open, setOpen] = useState(false), [requestedPage, setPage] = useState(0);
  const page = Math.min(requestedPage, Math.max(0, Math.ceil(rows.length / 50) - 1));
  return <details className="text-xs" onToggle={event => setOpen(event.currentTarget.open)}><summary className="cursor-pointer">Ver peças · {rows.length}</summary>
    {open && <><div className="max-h-32 overflow-auto space-y-1">{rows.slice(page * 50, (page + 1) * 50).map((row, i) => <p key={i} className="break-words">Pedido {row.clientLotCode || row.raw_cells?.[28]} · {row.barcode || row.raw_cells?.[14] || row.machiningCode} · {row.pieceName || row.raw_cells?.[11]}</p>)}</div>
      {rows.length > 50 && <div className="mt-2 flex items-center gap-2"><Button size="sm" variant="outline" disabled={!page} onClick={() => setPage(page - 1)}>Peças anteriores</Button><span>{page + 1} / {Math.ceil(rows.length / 50)}</span><Button size="sm" variant="outline" disabled={(page + 1) * 50 >= rows.length} onClick={() => setPage(page + 1)}>Próximas peças</Button></div>}</>}
  </details>;
}

function ConflictingFiles({ files }) {
  const [open, setOpen] = useState(false), [page, setPage] = useState(0);
  return <details onToggle={event => setOpen(event.currentTarget.open)}><summary className="cursor-pointer">Conferir caminhos dos {files.length} arquivos</summary>{open && <>
    {files.slice(page * 50, (page + 1) * 50).map((file, index) => <p key={index}>{file.webkitRelativePath || file.name}</p>)}
    {files.length > 50 && <div className="mt-2 flex gap-2"><Button size="sm" variant="outline" disabled={!page} onClick={() => setPage(value => value - 1)}>Caminhos anteriores</Button><span>{page + 1} / {Math.ceil(files.length / 50)}</span><Button size="sm" variant="outline" disabled={(page + 1) * 50 >= files.length} onClick={() => setPage(value => value + 1)}>Próximos caminhos</Button></div>}
  </>}</details>;
}

function ImageUploadReport({ report }) {
  const [open, setOpen] = useState(false), [requestedPage, setPage] = useState(0);
  const warnings = report.warnings || [], failures = report.failures || [], count = warnings.length + failures.length;
  const page = Math.min(requestedPage, Math.max(0, Math.ceil(count / 50) - 1));
  const entries = [];
  if (open) for (let index = page * 50; index < Math.min(count, (page + 1) * 50); index++) entries.push(index < warnings.length ? warnings[index] : failures[index - warnings.length]);
  return <div role="status" className="rounded-xl border border-emerald-600/20 bg-emerald-500/5 p-3 text-xs space-y-1"><p>{report.saved} salva(s) · {report.unchanged} já existente(s) · {failures.length} falha(s)</p>
    {count > 0 && <details onToggle={event => setOpen(event.currentTarget.open)}><summary className="cursor-pointer">Ver avisos e falhas ({count})</summary>{entries.map((entry, index) => <p key={`${page}:${index}`} className="break-words text-amber-600">{entry.name}: {entry.message}</p>)}{open && count > 50 && <div className="mt-2 flex gap-2"><Button size="sm" variant="outline" disabled={!page} onClick={() => setPage(page - 1)}>Avisos anteriores</Button><span>{page + 1} / {Math.ceil(count / 50)}</span><Button size="sm" variant="outline" disabled={(page + 1) * 50 >= count} onClick={() => setPage(page + 1)}>Próximos avisos</Button></div>}</details>}
  </div>;
}

export default function PcpImagesPanel({ preview, images, setImages, busy, onBusyChange, onImagesSaved = NOOP, selectionMode, onModeChange, imageUpload, planPreparing = false, preparedMatches = null, existingBatch = null }) {
  const imageRef = useRef(null), folderRef = useRef(null), request = useRef(0), searchRequest = useRef(0);
  const [localMode, setLocalMode] = useState('current');
  const mode = existingBatch ? 'existing' : selectionMode ?? localMode;
  const setMode = value => onModeChange ? onModeChange(value) : setLocalMode(value);
  const [lot, setLot] = useState('');
  const [batches, setBatches] = useState([]);
  const [chosen, setChosen] = useState(null);
  const selectedBatch = existingBatch || chosen;
  const mounted = useRef(true);
  const assetRequest = useRef(0);
  const [storedRows, setStoredRows] = useState([]);
  const [saved, setSaved] = useState([]);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [progress, setProgress] = useState(null);
  const [result, setResult] = useState(null);
  const [error, setError] = useState('');
  const [page, setPage] = useState(0);
  const [issuePage, setIssuePage] = useState(0);
  const [analysisRevision, setAnalysisRevision] = useState(0);
  const [analyzing, setAnalyzing] = useState(false);
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [analysisProgress, setAnalysisProgress] = useState(null);
  const [analyzeAll, setAnalyzeAll] = useState(false);
  const [selectionProgress, setSelectionProgress] = useState(null);
  const [pickerOpen, setPickerOpen] = useState(false);
  const selectionRequest = useRef(null);
  const batchId = mode === 'existing' ? selectedBatch?.id : preview?.import_batch_id;
  const rows = mode === 'existing' ? storedRows : preview?.validRows || EMPTY_ROWS;
  const uploadState = imageUpload?.state;
  const uploadPending = Boolean(uploadState?.fileItems.length && ['paused','failed'].includes(uploadState.status));
  const disabled = busy || saving || loading || uploadState?.restoring || uploadState?.importing || uploadPending || Boolean(selectionProgress);
  const context = getWorkspaceContext();
  const scopeKey = JSON.stringify([context?.accountId, context?.id, context?.generation]);
  const targetKey = JSON.stringify([scopeKey, batchId]);
  const currentTarget = useRef(targetKey);
  currentTarget.current = targetKey;
  const isCurrentTarget = () => mounted.current && currentTarget.current === targetKey;
  const uploadTargetsBatch = !existingBatch || !uploadState?.fileItems.length
    || uploadState.fileItems.every(item => item.preview?.import_batch_id === batchId);
  const visibleUploadState = uploadTargetsBatch ? uploadState : null;
  const visibleCompletion = !existingBatch || uploadState?.lastCompletion?.batches?.some(batch => batch.id === batchId) ? uploadState?.lastCompletion : null;
  const observedCompletion = useRef({ targetKey, receipt: visibleCompletion });
  const pendingReport = existingBatch && uploadTargetsBatch
    ? uploadState?.fileItems.find(item => item.preview?.import_batch_id === batchId)?.preview?.image_upload_result : null;
  const reusePrepared = mode === 'current' && preparedMatches?.scopeKey === scopeKey && preparedMatches?.rows === rows && preparedMatches?.images === images && !saved.length;
  const localMatches = usePcpImageUiMatches(rows, images, saved, { enabled: !planPreparing && !reusePrepared, scopeKey });
  const matchingState = reusePrepared ? preparedMatches : localMatches;
  const matches = matchingState.matches;
  const uploadDisabled = disabled || planPreparing || !matchingState.ready;
  const issueCount = matches.unmatched.length + matches.conflicts.length + matches.rejected.length + matches.missing.length;
  const visibleIssues = useMemo(() => {
    const result = [], start = issuePage * 50, end = start + 50;
    let offset = 0;
    for (const [items, describe] of [
      [matches.unmatched, file => `Sem correspondência: ${file.webkitRelativePath || file.name}`],
      [matches.conflicts, item => `Nome repetido: ${item.key} — ${item.files.length} arquivos em conflito`],
      [matches.rejected, item => `${item.file.name}: ${item.reason}`],
      [matches.missing, key => `Imagem não selecionada: ${key}`],
    ]) {
      for (let index = Math.max(0, start - offset); index < Math.min(items.length, end - offset); index++) result.push({ text: describe(items[index]), files: items[index].files });
      offset += items.length;
    }
    return result;
  }, [matches, issuePage]);
  useEffect(() => { setIssuePage(0); }, [matches]);
  useEffect(() => { setPage(0); }, [images, batchId, mode]);
  useEffect(() => { setDetailsOpen(false); setAnalyzeAll(false); }, [batchId, mode, context]);
  useEffect(() => {
    const token = ++request.current, assetToken = ++assetRequest.current;
    setSaved([]); setResult(null); setError('');
    if (mode === 'existing') setStoredRows([]);
    if (!batchId || mode === 'current' && planPreparing) { setLoading(false); return; }
    setLoading(true);
    Promise.all([loadPcpImages(batchId), mode === 'existing' ? loadPcpImageRows(batchId) : Promise.resolve([])])
      .then(([assets, importedRows]) => { if (request.current === token) { if (assetRequest.current === assetToken) setSaved(assets); if (mode === 'existing') setStoredRows(importedRows); } })
      .catch(e => { if (request.current === token) setError(e.message); })
      .finally(() => { if (request.current === token) setLoading(false); });
    return () => { request.current++; };
  }, [batchId, mode, preview?.image_upload_result, context, planPreparing]);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; request.current++; searchRequest.current++; selectionRequest.current?.abort(); };
  }, []);
  // A reopened History dialog observes the shared job even when another,
  // already-disposed view owns its original completion callback.
  useEffect(() => {
    const observed = observedCompletion.current;
    if (!existingBatch || observed.targetKey !== targetKey) {
      observedCompletion.current = { targetKey, receipt: visibleCompletion };
      return;
    }
    if (observed.receipt === visibleCompletion) return;
    observedCompletion.current = { targetKey, receipt: visibleCompletion };
    if (!visibleCompletion) return;
    setImages([]);
    const token = ++assetRequest.current;
    void loadPcpImages(batchId).then(assets => {
      if (isCurrentTarget() && assetRequest.current === token) setSaved(assets);
    }).catch(failure => { if (isCurrentTarget() && assetRequest.current === token) setError(failure.message); });
  }, [visibleCompletion, targetKey, existingBatch, setImages]);
  useEffect(() => {
    const cancel = () => setPickerOpen(false), inputs = [imageRef.current, folderRef.current].filter(Boolean);
    for (const input of inputs) input.addEventListener('cancel', cancel);
    return () => { for (const input of inputs) input.removeEventListener('cancel', cancel); };
  }, []);
  const selectImages = async event => {
    const input = event.currentTarget;
    setPickerOpen(false);
    if (disabled || !input.files?.length) return;
    const controller = new AbortController();
    selectionRequest.current?.abort(); selectionRequest.current = controller;
    const started = performance.now();
    setSelectionProgress({ phase: 'indexing', completed: 0, total: input.files.length });
    onBusyChange(true); setResult(null);
    try {
      const selected = await copyPcpUiFiles(input.files, { signal: controller.signal, onProgress: setSelectionProgress });
      input.value = '';
      const merged = await mergePcpUiImages(images, selected, { signal: controller.signal, onProgress: setSelectionProgress });
      if (controller.signal.aborted || getWorkspaceContext() !== context) return;
      setImages(merged);
      performance.measure?.('pcp-images-local-selection', { start: started, end: performance.now() });
    } catch (failure) { if (failure.name !== 'AbortError') setError(failure.message); }
    finally {
      if (selectionRequest.current === controller) { selectionRequest.current = null; setSelectionProgress(null); onBusyChange(false); }
    }
  };
  async function searchLot() {
    const token = ++searchRequest.current;
    setLoading(true); setError(''); setBatches([]); setChosen(null);
    try {
      const { data, error: queryError } = await supabase.from('promob_import_batches').select('id,general_lot_code,file_name,created_at').eq('general_lot_code', lot.trim()).order('created_at', { ascending: false }).limit(100);
      if (queryError) throw queryError;
      if (searchRequest.current !== token) return;
      setBatches(data);
      if (!data.length) setError('Nenhuma importação encontrada para esse lote no setor atual.');
    } catch (e) { if (searchRequest.current === token) setError(e.message); }
    finally { if (searchRequest.current === token) setLoading(false); }
  }
  async function upload() {
    if (!batchId || !matches.matched.length || uploadDisabled || !isCurrentTarget()) return;
    const activeUpload = imageUpload?.session.getSnapshot();
    if (activeUpload?.restoring || activeUpload?.importing || activeUpload?.fileItems.length && ['paused', 'failed'].includes(activeUpload.status)) return;
    if (imageUpload) {
      imageUpload.session.set('files', []);
      imageUpload.session.set('images', [...images]);
      imageUpload.session.set('fileItems', [{id:batchId,file:{name:`Imagens do lote ${selectedBatch?.general_lot_code || preview?.general_lot_code || batchId}`},
        preview:{validRows:rows,committed:true,import_batch_id:batchId}}]);
      return resumeImageUpload();
    }
    setSaving(true); onBusyChange(true); setError(''); setResult(null);
    try {
      const report = await savePcpImages(batchId, rows, images, value => { if (isCurrentTarget()) setProgress(value); }, { assertCurrent: () => {
        if (!isCurrentTarget()) throw Object.assign(new Error('O lote ou o acesso mudou. Abra novamente as imagens no Histórico.'), { code: 'SECTOR_CONTEXT_CHANGED' });
      } });
      if (!isCurrentTarget()) return;
      setResult(report);
      if (report.saved + report.unchanged > 0) void Promise.resolve(onImagesSaved(batchId)).catch(error => console.warn('Imagens salvas; atualização do histórico pendente.', error));
      const refreshed = await loadPcpImages(batchId);
      if (!isCurrentTarget()) return;
      setSaved(refreshed);
      if (report.failures.length) toast.warning('Algumas imagens não foram salvas. Veja os detalhes e tente novamente.');
      else toast.success(`${report.saved} imagem(ns) salva(s); ${report.unchanged} já existente(s).`);
    } catch (e) { if (isCurrentTarget()) setError(e.message); }
    finally { if (isCurrentTarget()) { setSaving(false); onBusyChange(false); setProgress(null); } }
  }
  async function resumeImageUpload() {
    if (!imageUpload || !uploadTargetsBatch || !isCurrentTarget()) return;
    await imageUpload.session.start(imageUpload.scope, {onImagesSaved,onComplete:receipt=>{
      if (!existingBatch && isCurrentTarget()) {
        setImages([]); setChosen(null); setLot(''); setBatches([]); setResult(null);
      }
      notifyPcpImportComplete(receipt);
    }});
  }
  const gallery = useMemo(() => {
    const map = new Map(saved.map(asset => [asset.file_key, { key: asset.file_key, stored: asset, rows: matches.references.get(asset.file_key) || [] }]));
    matches.matched.forEach(item => { if (!map.has(item.key)) map.set(item.key, item); });
    return [...map.values()];
  }, [saved, matches]);
  const galleryPage = Math.min(page, Math.max(0, Math.ceil(gallery.length / 24) - 1));
  const visibleGallery = useMemo(() => gallery.slice(galleryPage * 24, (galleryPage + 1) * 24), [gallery, galleryPage]);
  const analysisTargets = analyzeAll ? gallery : visibleGallery;
  const analysisSession = useMemo(() => ({ values: new Map(), meters: 0, pieces: 0 }), [gallery]);
  useEffect(() => {
    let active = true;
    const controller = new AbortController();
    setAnalyzing(false); setAnalysisProgress(null);
    // Page navigation and filename selection never enqueue unseen drawings.
    // A full B1 review remains an explicit background action.
    if (!detailsOpen || disabled || !matchingState.ready || planPreparing) return;
    const targets = analysisTargets;
    setAnalyzing(true); setAnalysisProgress({ completed: 0, total: targets.length });
    (async () => {
      let completed = 0, lastPublished = performance.now();
      await new Promise(resolve => setTimeout(resolve, 0));
      for (const item of targets) {
        if (!active) return;
        if (!analysisSession.values.has(item.key)) {
          let analysis = item.stored?.diagram_analysis || (item.file && cachedPcpDiagram(item.file, item.rows));
          if (!analysis && item.file) {
            try { analysis = await inspectPcpDiagram(item.file, item.rows, { signal: controller.signal }); }
            catch (e) { if (e.name === 'AbortError' || !active) return; analysis = { status: 'pending', reason: e.message }; }
          }
          if (!active) return;
          analysisSession.values.set(item.key, analysis);
          const meters = diagramMeters(analysis, item.rows);
          if (meters !== null) { analysisSession.meters += meters; analysisSession.pieces += item.rows.length; }
        }
        if (!active) return;
        completed++;
        const now = performance.now();
        if (now-lastPublished >= 100 || completed===targets.length) {
          setAnalysisRevision(value => value + 1); setAnalysisProgress({ completed, total: targets.length }); lastPublished=now;
        }
        if (completed % 24 === 0) await new Promise(resolve => setTimeout(resolve, 0));
      }
      if (active) setAnalyzing(false);
    })();
    return () => { active = false; controller.abort(); };
  }, [analysisTargets, detailsOpen, disabled, analysisSession, matchingState.ready, planPreparing]);
  const analyses = useMemo(() => Object.fromEntries(visibleGallery.map(item => [item.key, analysisSession.values.get(item.key)])), [visibleGallery, analysisSession, analysisRevision]);
  const edgeTotals = { meters: analysisSession.meters, pieces: analysisSession.pieces };
  const refreshImages = useCallback(async () => {
    const refreshed = await loadPcpImages(batchId);
    if (!isCurrentTarget()) return;
    setSaved(refreshed);
    void Promise.resolve(onImagesSaved(batchId)).catch(error => console.warn('Imagem atualizada; atualização do histórico pendente.', error));
  }, [batchId, onImagesSaved]);
  const report = result || (mode === 'current' ? preview?.image_upload_result : pendingReport || visibleCompletion?.batches.find(batch => batch.id === batchId)?.imageReport);
  return <><Card className="min-w-0 space-y-4 rounded-2xl border border-border bg-card p-4 sm:p-5">
    <h4 className="flex flex-wrap items-center gap-2 font-semibold"><ImagePlus className="size-5" />Imagens das peças <span className="rounded-full bg-muted px-3 py-1 text-xs font-medium text-muted-foreground">Opcional</span></h4>
    {!existingBatch && selectionMode === undefined && <div className="flex flex-wrap gap-2">
      <Button type="button" size="sm" variant={mode === 'current' ? 'default' : 'outline'} disabled={disabled} onClick={() => { setMode('current'); setChosen(null); }}>Plano selecionado</Button>
      <Button type="button" size="sm" variant={mode === 'existing' ? 'default' : 'outline'} disabled={disabled} onClick={() => setMode('existing')}>Lote já importado</Button>
    </div>}
    {existingBatch && <p className="text-sm">Lote <strong>{existingBatch.general_lot_code || existingBatch.id}</strong> · {existingBatch.file_name}. As imagens serão vinculadas às peças já importadas.</p>}
    {mode === 'existing' && !existingBatch && <div className="space-y-2">
      <div className="flex flex-wrap gap-2"><input aria-label="Lote das imagens" className="min-w-0 flex-1 rounded-xl border border-border bg-background px-3 py-2 text-sm" placeholder="Número do lote" value={lot} disabled={disabled} onChange={e => setLot(e.target.value)} onKeyDown={e => { if(e.key === 'Enter' && lot.trim() && !disabled) searchLot(); }} /><Button size="sm" variant="outline" disabled={disabled || !lot.trim()} onClick={searchLot}><Search className="mr-2 size-4" />Buscar lote</Button></div>
      {batches.length > 0 && <select aria-label="Importação das imagens" className="w-full rounded-xl border border-border bg-background p-2 text-sm" value={chosen?.id || ''} disabled={disabled} onChange={e => setChosen(batches.find(b => b.id === e.target.value) || null)}><option value="">Selecione a importação do lote</option>{batches.map(b => <option key={b.id} value={b.id}>{b.general_lot_code} — {b.file_name} — {new Date(b.created_at).toLocaleString('pt-BR')}</option>)}</select>}
    </div>}
    <input ref={imageRef} type="file" multiple accept={IMAGE_ACCEPT} className="hidden" aria-label="Selecionar imagens das peças" onChange={selectImages} disabled={disabled} />
    <input ref={folderRef} type="file" multiple webkitdirectory="" className="hidden" aria-label="Selecionar pasta de imagens" onChange={selectImages} disabled={disabled} />
    <div className="max-h-52 space-y-2 overflow-y-auto">
      {images.slice(0,4).map((file,index) => <div key={`${file.webkitRelativePath || file.name}:${index}`} className="flex items-center gap-3 rounded-xl border border-border p-2.5">
        <div className="w-20 shrink-0 [&_img]:h-12"><ImagePreview file={file} name={file.name} scopeKey={scopeKey} /></div>
        <div className="min-w-0 flex-1"><p className="truncate text-sm font-semibold" title={file.name}>{file.name}</p><p className="text-xs text-muted-foreground">{file.name.split('.').pop().toUpperCase()} · {(file.size / 1024).toLocaleString('pt-BR', { maximumFractionDigits:1 })} KB</p></div>
        <Button size="icon" variant="ghost" aria-label={`Remover imagem ${file.name}`} disabled={disabled} onClick={() => { setImages(current => current.filter(item => item !== file)); setResult(null); }}><X className="size-4" /></Button>
      </div>)}
      {!images.length && <div className="rounded-xl border border-border bg-muted/20 px-4 py-6 text-sm text-muted-foreground">Adicione as imagens junto com o plano ou selecione uma pasta.</div>}
      {images.length > 4 && <p className="text-xs text-muted-foreground">Mais {images.length - 4} imagem(ns) selecionada(s). Confira todas nas correspondências abaixo.</p>}
    </div>
    {matches.matched.length > 0 && <p className="flex items-center gap-2 text-sm font-semibold text-emerald-700 dark:text-emerald-400"><CheckCircle className="size-4" />{matches.matched.length === 1 ? 'Correspondência encontrada' : `${matches.matched.length} correspondências encontradas`}</p>}
    {images.length > 0 && !rows.length && <p className="text-xs text-muted-foreground">Aguardando o plano ou a escolha do lote para conferir as correspondências.</p>}
    {(matches.conflicts.length > 0 || matches.rejected.length > 0 || matches.unmatched.length > 0 && rows.length > 0) && <p role="status" className="text-xs font-medium text-amber-700 dark:text-amber-400">Há imagens com pendências. Confira as correspondências antes de enviar.</p>}
    <div className="flex flex-wrap gap-2 border-t border-border pt-3">
      {selectionMode === undefined && <Button type="button" size="sm" className="pcp-select-images-button bg-blue-600 text-white hover:bg-blue-700" disabled={disabled} onClick={() => imageRef.current?.click()}><ImagePlus className="mr-2 size-4" />Selecionar imagens</Button>}
      <Button type="button" size="sm" className="pcp-select-folder-button bg-blue-600 text-white hover:bg-blue-700" disabled={disabled} onClick={() => { setPickerOpen(true); folderRef.current?.click(); }}><FolderOpen className="mr-2 size-4" />Selecionar pasta</Button>
      {images.length > 0 && <Button size="sm" variant="ghost" disabled={disabled} onClick={() => { setImages([]); setResult(null); }}>Limpar seleção ({images.length})</Button>}
    </div>
    <p className="text-xs text-muted-foreground">PNG, JPG, BMP e WebP · até 10 MB por imagem</p>
    {pickerOpen && !selectionProgress && <p role="status" className="text-xs text-muted-foreground">Aguardando a seleção de arquivos pelo navegador. Nesta etapa nenhum arquivo está sendo enviado.</p>}
    {selectionProgress && <UploadProgress title="Organizando arquivos da pasta" completed={selectionProgress.completed} total={selectionProgress.total} description="Conferindo somente os nomes dos arquivos no navegador. O envio começa depois da confirmação." />}
    {planPreparing && images.length > 0 && <p role="status" className="text-xs text-muted-foreground">Imagens selecionadas. Aguardando a análise do plano atual para conferir as correspondências.</p>}
    {!planPreparing && matchingState.matching && <UploadProgress title="Conferindo nomes das imagens" completed={matchingState.progress?.completed} total={matchingState.progress?.total} description="Associando as imagens ao plano atual, sem enviar arquivos e sem analisar desenhos." />}
    {matchingState.error && <p role="alert" className="text-xs text-destructive">{matchingState.error}</p>}
    {loading && <UploadProgress title="Consultando imagens e peças" description="Conferindo os desenhos já salvos neste lote." />}
    {saving && <UploadProgress title={progress?.phase === 'analysis' ? 'Conferindo bordos das imagens' : 'Enviando imagens'} completed={progress?.phase === 'analysis' ? progress?.analyzed : progress?.uploaded ?? progress?.completed} total={progress?.total} description={progress ? `${progress.uploaded ?? progress.completed} / ${progress.total} imagens enviadas · ${progress.analyzed ?? 0} / ${progress.total} bordos conferidos` : 'Preparando os desenhos para envio.'} />}
    {visibleUploadState?.importing && <UploadProgress title={uploadState.importProgress.imagePhase === 'analysis' ? 'Conferindo bordos em segundo plano' : 'Enviando imagens em segundo plano'} completed={uploadState.importProgress.imagePhase === 'analysis' ? uploadState.importProgress.imagesAnalyzed : uploadState.importProgress.imagesUploaded ?? uploadState.importProgress.imagesProcessed} total={uploadState.importProgress.imagesTotal} description={`${uploadState.importProgress.imagesUploaded ?? uploadState.importProgress.imagesProcessed ?? 0} / ${uploadState.importProgress.imagesTotal || 0} imagens enviadas · ${uploadState.importProgress.imagesAnalyzed ?? 0} / ${uploadState.importProgress.imagesTotal || 0} bordos conferidos. Você pode acessar outras páginas do sistema.`}><Button size="sm" variant="outline" onClick={()=>imageUpload.session.pause()}>Pausar envio de imagens</Button></UploadProgress>}
    {uploadPending && uploadTargetsBatch && <div role="status" className="space-y-2 rounded-xl border border-amber-500/30 p-3 text-sm"><p>{uploadState.error || 'Há um envio de imagens preservado para retomada.'}</p><div className="flex flex-wrap gap-2"><Button size="sm" disabled={busy || saving || loading} onClick={resumeImageUpload}>Retomar envio de imagens</Button><Button size="sm" variant="outline" disabled={busy || saving || loading} onClick={async()=>{try{await imageUpload.session.clear();}catch(e){setError(e.message);}}}>Limpar envio preservado</Button></div></div>}
    {!uploadTargetsBatch && (uploadState?.importing || uploadPending) && <p role="status" className="text-sm text-muted-foreground">Há um envio de imagens de outro lote em andamento ou preservado. Conclua esse envio na aba Importar arquivos antes de iniciar este lote.</p>}
    {visibleCompletion && !images.length && <p role="status" className="rounded-xl border border-emerald-600/30 bg-emerald-500/5 p-3 text-sm">Carregamento completo. As imagens foram confirmadas. Selecione outra pasta para iniciar um novo envio.</p>}
    {error && <p role="alert" className="rounded-xl border border-destructive/30 p-3 text-sm text-destructive break-words">{error}</p>}
    {batchId && <Button disabled={uploadDisabled || !matches.matched.length || Boolean(error)} onClick={upload}><Upload className="mr-2 size-4" />Salvar imagens neste lote</Button>}
    {report && <ImageUploadReport report={report} />}
    </Card>
    {(rows.length > 0 || images.length > 0 || saved.length > 0) && <details open={detailsOpen} onToggle={event => { const opened = event.currentTarget.open; setDetailsOpen(opened); if (!opened) setAnalyzeAll(false); }} className={`group min-w-0 rounded-2xl border border-border p-4 text-sm ${selectionMode==='current' ? 'lg:col-span-2' : ''}`}>
      <summary className="flex cursor-pointer list-none items-center justify-between gap-3 font-medium"><span className="flex items-center gap-2"><Ruler className="size-4" />Correspondências e cálculo de bordo B1</span><ChevronDown className="size-4 shrink-0 transition-transform group-open:rotate-180" /></summary>
      {detailsOpen && <div className="mt-4 space-y-4">
        <p className="text-xs text-muted-foreground">Os nomes são comparados à coluna X do plano. Arquivos sem correspondência não são enviados; nomes repetidos em pastas diferentes precisam de revisão. Limite de 512 MB por seleção.</p>
        <div className="grid grid-cols-2 gap-2 text-center text-xs">{[['Imagens correspondentes', matches.matched.length], ['Peças com imagem', matches.linkedPieces], ['Referências sem imagem', matches.missing.length], ['Imagens já salvas', saved.length]].map(([label,value]) => <div key={label} className="rounded-xl border border-border bg-muted/20 p-3"><strong className="block text-lg">{value}</strong><span className="text-muted-foreground">{label}</span></div>)}</div>
        <div className="rounded-xl bg-muted/30 p-3"><strong>Bordo B1 identificado: {edgeTotals.meters.toLocaleString('pt-BR', { maximumFractionDigits:5 })} m</strong><p className="mt-1 text-xs text-muted-foreground">{edgeTotals.pieces} de {rows.length} peça(s) com metragem definida. Total parcial, sem acréscimo de perda. Leituras pendentes não entram na soma.</p><p className="mt-2 text-xs text-muted-foreground">A prévia analisa apenas os 24 desenhos desta página. Ao salvar, todas as imagens correspondentes são conferidas.</p>{gallery.length > 24 && !analyzeAll && <Button size="sm" variant="outline" className="mt-2" disabled={uploadDisabled} onClick={() => setAnalyzeAll(true)}>Conferir B1 de todos os desenhos</Button>}{analyzing && <UploadProgress title="Conferindo bordo B1 em segundo plano" completed={analysisProgress?.completed} total={analysisProgress?.total} description={`${analysisProgress?.completed || 0} de ${analysisProgress?.total || 0} desenhos conferidos. Você pode continuar usando a tela.`} />}</div>
        <div className="max-h-40 space-y-1 overflow-auto break-all text-xs text-amber-700 dark:text-amber-400">{visibleIssues.map((issue, index) => <div key={`${issuePage}:${index}`}><p>{issue.text}</p>{issue.files && <ConflictingFiles files={issue.files} />}</div>)}</div>
        {issueCount > 50 && <div className="flex items-center gap-2 text-xs"><Button size="sm" variant="outline" disabled={!issuePage} onClick={() => setIssuePage(value => value - 1)}>Pendências anteriores</Button><span>{issuePage + 1} / {Math.ceil(issueCount / 50)} · {issueCount} pendência(s)</span><Button size="sm" variant="outline" disabled={(issuePage + 1) * 50 >= issueCount} onClick={() => setIssuePage(value => value + 1)}>Próximas pendências</Button></div>}
        {gallery.length > 0 && <><div className="grid grid-cols-2 gap-3">{visibleGallery.map(item => <div key={item.key} className="min-w-0 space-y-2 rounded-xl border border-border p-2"><ImagePreview file={item.file} stored={item.stored} name={item.key} scopeKey={scopeKey} /><p className="break-all text-xs font-medium">{item.key}</p><p className="text-xs text-muted-foreground">{item.rows.length} peça(s) · {item.stored ? 'Salva' : 'Selecionada'}</p><MemoImageEdges item={item} analysis={analyses[item.key]} disabled={uploadDisabled} onBusyChange={onBusyChange} onSaved={refreshImages} /><ImagePieceRows rows={item.rows} /></div>)}</div>
          {gallery.length > 24 && <div className="flex items-center gap-3"><Button size="sm" variant="outline" disabled={galleryPage===0} onClick={() => setPage(galleryPage-1)}>Anterior</Button><span className="text-xs">{galleryPage+1} / {Math.ceil(gallery.length/24)}</span><Button size="sm" variant="outline" disabled={(galleryPage+1)*24>=gallery.length} onClick={() => setPage(galleryPage+1)}>Próxima</Button></div>}</>}
      </div>}
    </details>}
  </>;
}
