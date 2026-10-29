import { useEffect, useMemo, useRef, useState } from 'react';
import { ImagePlus, FolderOpen, Search, Upload, X, CheckCircle, ChevronDown, Ruler } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { supabase } from '@/lib/supabaseClient';
import { getWorkspaceContext } from '@/lib/sectorWorkspaceRuntime.mjs';
import PcpImageEdges from './PcpImageEdges';
import { diagramMeters } from '@/lib/pcpDiagram.mjs';
import { inspectPcpDiagram, cachedPcpDiagram } from '@/lib/pcpDiagramClient';
import { IMAGE_ACCEPT, matchPcpImages } from '@/lib/pcpImageMatching.mjs';
import { mergePcpImageFiles } from '@/lib/pcpUploadSelection.mjs';
import UploadProgress from '@/components/ui/UploadProgress';
import { notifyPcpImportComplete } from '@/lib/pcpImportNotifications';
import { loadPcpImages, loadPcpImageRows, savePcpImages } from '@/lib/pcpImageService';
import { pcpImagePreviewUrl } from '@/lib/pcpImagePreviewUrl';

const EMPTY_ROWS = [];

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

export default function PcpImagesPanel({ preview, images, setImages, busy, onBusyChange, onImagesSaved = () => {}, selectionMode, onModeChange, imageUpload }) {
  const imageRef = useRef(null), folderRef = useRef(null), request = useRef(0), searchRequest = useRef(0);
  const [localMode, setLocalMode] = useState('current');
  const mode = selectionMode ?? localMode;
  const setMode = value => onModeChange ? onModeChange(value) : setLocalMode(value);
  const [lot, setLot] = useState('');
  const [batches, setBatches] = useState([]);
  const [chosen, setChosen] = useState(null);
  const [storedRows, setStoredRows] = useState([]);
  const [saved, setSaved] = useState([]);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [progress, setProgress] = useState(null);
  const [result, setResult] = useState(null);
  const [error, setError] = useState('');
  const [page, setPage] = useState(0);
  const [issuePage, setIssuePage] = useState(0);
  const [analyses, setAnalyses] = useState({});
  const [analyzing, setAnalyzing] = useState(false);
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [analysisProgress, setAnalysisProgress] = useState(null);
  const batchId = mode === 'existing' ? chosen?.id : preview?.import_batch_id;
  const rows = mode === 'existing' ? storedRows : preview?.validRows || EMPTY_ROWS;
  const uploadState = imageUpload?.state;
  const uploadPending = Boolean(uploadState?.fileItems.length && ['paused','failed'].includes(uploadState.status));
  const disabled = busy || saving || loading || uploadState?.importing || uploadPending;
  const context = getWorkspaceContext();
  const scopeKey = JSON.stringify([context?.accountId, context?.id, context?.generation]);
  const matches = useMemo(() => matchPcpImages(rows, images, saved), [rows, images, saved]);
  const issues = useMemo(() => [
    ...matches.unmatched.map(file => `Sem correspondência: ${file.webkitRelativePath || file.name}`),
    ...matches.conflicts.map(item => `Nome repetido: ${item.key} — ${item.files.map(file => file.webkitRelativePath || file.name).join(' / ')}`),
    ...matches.rejected.map(item => `${item.file.name}: ${item.reason}`),
    ...matches.missing.map(key => `Imagem não selecionada: ${key}`),
  ], [matches]);
  useEffect(() => { setIssuePage(0); }, [issues]);
  useEffect(() => { setPage(0); }, [images, batchId, mode]);
  useEffect(() => { setDetailsOpen(false); }, [batchId, mode, context]);
  useEffect(() => {
    const token = ++request.current;
    setSaved([]); setResult(null); setError('');
    if (mode === 'existing') setStoredRows([]);
    if (!batchId) { setLoading(false); return; }
    setLoading(true);
    Promise.all([loadPcpImages(batchId), mode === 'existing' ? loadPcpImageRows(batchId) : Promise.resolve([])])
      .then(([assets, importedRows]) => { if (request.current === token) { setSaved(assets); if (mode === 'existing') setStoredRows(importedRows); } })
      .catch(e => { if (request.current === token) setError(e.message); })
      .finally(() => { if (request.current === token) setLoading(false); });
    return () => { request.current++; };
  }, [batchId, mode, preview?.image_upload_result, context]);
  useEffect(() => () => { request.current++; searchRequest.current++; }, []);
  const selectImages = event => {
    const selected = Array.from(event.target.files || []);
    if (disabled) return;
    setImages(current => mergePcpImageFiles(current, selected));
    setResult(null); event.target.value = '';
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
    if (!batchId || !matches.matched.length) return;
    if (imageUpload?.session.getSnapshot().importing || uploadPending) return;
    if (imageUpload) {
      imageUpload.session.set('files', []);
      imageUpload.session.set('images', [...images]);
      imageUpload.session.set('fileItems', [{id:batchId,file:{name:`Imagens do lote ${chosen?.general_lot_code || preview?.general_lot_code || batchId}`},
        preview:{validRows:rows,committed:true,import_batch_id:batchId}}]);
      return resumeImageUpload();
    }
    setSaving(true); onBusyChange(true); setError(''); setResult(null);
    try {
      const report = await savePcpImages(batchId, rows, images, setProgress);
      setResult(report);
      if (report.saved + report.unchanged > 0) void Promise.resolve(onImagesSaved(batchId)).catch(error => console.warn('Imagens salvas; atualização do histórico pendente.', error));
      setSaved(await loadPcpImages(batchId));
      if (report.failures.length) toast.warning('Algumas imagens não foram salvas. Veja os detalhes e tente novamente.');
      else toast.success(`${report.saved} imagem(ns) salva(s); ${report.unchanged} já existente(s).`);
    } catch (e) { setError(e.message); }
    finally { setSaving(false); onBusyChange(false); setProgress(null); }
  }
  async function resumeImageUpload() {
    await imageUpload.session.start(imageUpload.scope, {onImagesSaved,onComplete:receipt=>{
      setImages([]);setChosen(null);setLot('');setBatches([]);setResult(null);
      notifyPcpImportComplete(receipt);
    }});
  }
  const gallery = useMemo(() => {
    const map = new Map(saved.map(asset => [asset.file_key, { key: asset.file_key, stored: asset, rows: matches.references.get(asset.file_key) || [] }]));
    matches.matched.forEach(item => { if (!map.has(item.key)) map.set(item.key, item); });
    return [...map.values()];
  }, [saved, matches]);
  useEffect(() => {
    let active = true;
    const controller = new AbortController();
    const results = Object.fromEntries(gallery.map(item => [item.key, item.stored?.diagram_analysis || (item.file && cachedPcpDiagram(item.file, item.rows))]).filter(([,value]) => value));
    setAnalyses(results); setAnalyzing(false); setAnalysisProgress(null);
    // Selecting a folder only indexes filenames. Pixel analysis and the gallery
    // are needed when the user opens B1 details, or when the images are saved.
    if (!detailsOpen || disabled) return;
    const pending = gallery.filter(item => item.file && !results[item.key]);
    if (!pending.length) return;
    setAnalyzing(true); setAnalysisProgress({ completed: 0, total: pending.length });
    (async () => {
      let completed = 0, lastPublished = performance.now();
      for (const item of pending) {
        if (!active) return;
        try { results[item.key] = await inspectPcpDiagram(item.file, item.rows, { signal: controller.signal }); }
        catch (e) { if (e.name === 'AbortError' || !active) return; results[item.key] = { status: 'pending', reason: e.message }; }
        if (!active) return;
        completed++;
        const now = performance.now();
        if (now-lastPublished >= 150 || completed===pending.length) {
          setAnalyses({ ...results }); setAnalysisProgress({ completed, total: pending.length }); lastPublished=now;
        }
      }
      if (active) setAnalyzing(false);
    })();
    return () => { active = false; controller.abort(); };
  }, [gallery, detailsOpen, disabled]);
  const edgeTotals = useMemo(() => gallery.reduce((sum, item) => {
    const value = diagramMeters(analyses[item.key], item.rows);
    if (value !== null) { sum.meters += value; sum.pieces += item.rows.length; }
    return sum;
  }, { meters: 0, pieces: 0 }), [gallery, analyses]);
  async function refreshImages() {
    setSaved(await loadPcpImages(batchId));
    void Promise.resolve(onImagesSaved(batchId)).catch(error => console.warn('Imagem atualizada; atualização do histórico pendente.', error));
  }
  const report = result || (mode === 'current' ? preview?.image_upload_result : null);
  return <><Card className="min-w-0 space-y-4 rounded-2xl border border-border bg-card p-4 sm:p-5">
    <h4 className="flex flex-wrap items-center gap-2 font-semibold"><ImagePlus className="size-5" />Imagens das peças <span className="rounded-full bg-muted px-3 py-1 text-xs font-medium text-muted-foreground">Opcional</span></h4>
    {selectionMode === undefined && <div className="flex flex-wrap gap-2">
      <Button type="button" size="sm" variant={mode === 'current' ? 'default' : 'outline'} disabled={disabled} onClick={() => { setMode('current'); setChosen(null); }}>Plano selecionado</Button>
      <Button type="button" size="sm" variant={mode === 'existing' ? 'default' : 'outline'} disabled={disabled} onClick={() => setMode('existing')}>Lote já importado</Button>
    </div>}
    {mode === 'existing' && <div className="space-y-2">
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
      {selectionMode === undefined && <Button size="sm" variant="ghost" disabled={disabled} onClick={() => imageRef.current?.click()}><ImagePlus className="mr-2 size-4" />Selecionar imagens</Button>}
      <Button size="sm" variant="ghost" disabled={disabled} onClick={() => folderRef.current?.click()}><FolderOpen className="mr-2 size-4" />Selecionar pasta</Button>
      {images.length > 0 && <Button size="sm" variant="ghost" disabled={disabled} onClick={() => { setImages([]); setResult(null); }}>Limpar seleção ({images.length})</Button>}
    </div>
    <p className="text-xs text-muted-foreground">PNG, JPG, BMP e WebP · até 10 MB por imagem</p>
    {loading && <UploadProgress title="Consultando imagens e peças" description="Conferindo os desenhos já salvos neste lote." />}
    {saving && <UploadProgress title="Enviando imagens" completed={progress?.completed} total={progress?.total} description={progress ? `${progress.completed} / ${progress.total} arquivos confirmados` : 'Preparando os desenhos para envio.'} />}
    {uploadState?.importing && <UploadProgress title="Enviando imagens em segundo plano" completed={uploadState.importProgress.imagesProcessed} total={uploadState.importProgress.imagesTotal} description={`${uploadState.importProgress.imagesProcessed || 0} / ${uploadState.importProgress.imagesTotal || 0} imagens confirmadas. Você pode acessar outras páginas do sistema.`}><Button size="sm" variant="outline" onClick={()=>imageUpload.session.pause()}>Pausar envio de imagens</Button></UploadProgress>}
    {uploadPending && <div role="status" className="space-y-2 rounded-xl border border-amber-500/30 p-3 text-sm"><p>{uploadState.error || 'Há um envio de imagens preservado para retomada.'}</p><div className="flex flex-wrap gap-2"><Button size="sm" disabled={busy || saving || loading} onClick={resumeImageUpload}>Retomar envio de imagens</Button><Button size="sm" variant="outline" disabled={busy || saving || loading} onClick={async()=>{try{await imageUpload.session.clear();}catch(e){setError(e.message);}}}>Limpar envio preservado</Button></div></div>}
    {uploadState?.lastCompletion && !images.length && <p role="status" className="rounded-xl border border-emerald-600/30 bg-emerald-500/5 p-3 text-sm">Carregamento completo. As imagens foram confirmadas. Selecione outra pasta para iniciar um novo envio.</p>}
    {error && <p role="alert" className="rounded-xl border border-destructive/30 p-3 text-sm text-destructive break-words">{error}</p>}
    {batchId && <Button disabled={disabled || !matches.matched.length || Boolean(error)} onClick={upload}><Upload className="mr-2 size-4" />Salvar imagens neste lote</Button>}
    {report && <div role="status" className="rounded-xl border border-emerald-600/20 bg-emerald-500/5 p-3 text-xs space-y-1"><p>{report.saved} salva(s) · {report.unchanged} já existente(s) · {report.failures.length} falha(s)</p>{(report.warnings || []).map((w,i) => <p key={`w${i}`} className="text-amber-600">{w.name}: {w.message}</p>)}{report.failures.map((f,i) => <p key={i} className="text-amber-600 break-words">{f.name}: {f.message}</p>)}</div>}
    </Card>
    {(rows.length > 0 || images.length > 0 || saved.length > 0) && <details open={detailsOpen} onToggle={event => setDetailsOpen(event.currentTarget.open)} className={`group min-w-0 rounded-2xl border border-border p-4 text-sm ${selectionMode==='current' ? 'lg:col-span-2' : ''}`}>
      <summary className="flex cursor-pointer list-none items-center justify-between gap-3 font-medium"><span className="flex items-center gap-2"><Ruler className="size-4" />Correspondências e cálculo de bordo B1</span><ChevronDown className="size-4 shrink-0 transition-transform group-open:rotate-180" /></summary>
      {detailsOpen && <div className="mt-4 space-y-4">
        <p className="text-xs text-muted-foreground">Os nomes são comparados à coluna X do plano. Arquivos sem correspondência não são enviados; nomes repetidos em pastas diferentes precisam de revisão. Limite de 512 MB por seleção.</p>
        <div className="grid grid-cols-2 gap-2 text-center text-xs">{[['Imagens correspondentes', matches.matched.length], ['Peças com imagem', matches.linkedPieces], ['Referências sem imagem', matches.missing.length], ['Imagens já salvas', saved.length]].map(([label,value]) => <div key={label} className="rounded-xl border border-border bg-muted/20 p-3"><strong className="block text-lg">{value}</strong><span className="text-muted-foreground">{label}</span></div>)}</div>
        <div className="rounded-xl bg-muted/30 p-3"><strong>Bordo B1 identificado: {edgeTotals.meters.toLocaleString('pt-BR', { maximumFractionDigits:5 })} m</strong><p className="mt-1 text-xs text-muted-foreground">{edgeTotals.pieces} de {rows.length} peça(s) com metragem definida. Total parcial, sem acréscimo de perda. Leituras pendentes não entram na soma.</p><p className="mt-2 text-xs text-muted-foreground">A pasta é conferida pelo nome dos arquivos. Os desenhos são analisados ao abrir estes detalhes ou ao salvar as imagens.</p>{analyzing && <UploadProgress title="Conferindo bordo B1 em segundo plano" completed={analysisProgress?.completed} total={analysisProgress?.total} description={`${analysisProgress?.completed || 0} de ${analysisProgress?.total || 0} desenhos conferidos. Você pode continuar usando a tela.`} />}</div>
        <div className="max-h-40 space-y-1 overflow-auto break-all text-xs text-amber-700 dark:text-amber-400">{issues.slice(issuePage * 50, (issuePage + 1) * 50).map((issue, index) => <p key={`${issuePage}:${index}`}>{issue}</p>)}</div>
        {issues.length > 50 && <div className="flex items-center gap-2 text-xs"><Button size="sm" variant="outline" disabled={!issuePage} onClick={() => setIssuePage(value => value - 1)}>Pendências anteriores</Button><span>{issuePage + 1} / {Math.ceil(issues.length / 50)} · {issues.length} pendência(s)</span><Button size="sm" variant="outline" disabled={(issuePage + 1) * 50 >= issues.length} onClick={() => setIssuePage(value => value + 1)}>Próximas pendências</Button></div>}
        {gallery.length > 0 && <><div className="grid grid-cols-2 gap-3">{gallery.slice(page*24,(page+1)*24).map(item => <div key={item.key} className="min-w-0 space-y-2 rounded-xl border border-border p-2"><ImagePreview file={item.file} stored={item.stored} name={item.key} scopeKey={scopeKey} /><p className="break-all text-xs font-medium">{item.key}</p><p className="text-xs text-muted-foreground">{item.rows.length} peça(s) · {item.stored ? 'Salva' : 'Selecionada'}</p><PcpImageEdges item={item} analysis={analyses[item.key]} disabled={disabled} onBusyChange={onBusyChange} onSaved={refreshImages} /><ImagePieceRows rows={item.rows} /></div>)}</div>
          {gallery.length > 24 && <div className="flex items-center gap-3"><Button size="sm" variant="outline" disabled={page===0} onClick={() => setPage(p=>p-1)}>Anterior</Button><span className="text-xs">{page+1} / {Math.ceil(gallery.length/24)}</span><Button size="sm" variant="outline" disabled={(page+1)*24>=gallery.length} onClick={() => setPage(p=>p+1)}>Próxima</Button></div>}</>}
      </div>}
    </details>}
  </>;
}

