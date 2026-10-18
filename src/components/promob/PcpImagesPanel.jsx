import { useEffect, useMemo, useRef, useState } from 'react';
import { ImagePlus, FolderOpen, Search, Upload, X, RefreshCw } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { supabase } from '@/lib/supabaseClient';
import { getWorkspaceContext } from '@/lib/sectorWorkspaceRuntime.mjs';
import PcpImageEdges from './PcpImageEdges';
import { inspectDiagram, diagramMeters } from '@/lib/pcpDiagram.mjs';
import { IMAGE_ACCEPT, matchPcpImages } from '@/lib/pcpImageMatching.mjs';
import { loadPcpImages, loadPcpImageRows, savePcpImages, PCP_IMAGE_BUCKET } from '@/lib/pcpImageService';

const EMPTY_ROWS = [];

function ImagePreview({ file, stored, name }) {
  const [url, setUrl] = useState('');
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let active = true, local;
    setUrl(''); setFailed(false);
    if (file) { local = URL.createObjectURL(file); setUrl(local); }
    else if (stored) supabase.storage.from(PCP_IMAGE_BUCKET).createSignedUrl(stored.storage_path, 600).then(({ data, error }) => {
      if (!active) return;
      if (error) setFailed(true); else setUrl(data.signedUrl);
    }).catch(() => { if (active) setFailed(true); });
    return () => { active = false; if (local) URL.revokeObjectURL(local); };
  }, [file, stored]);
  if (failed) return <span className="text-xs text-muted-foreground">Prévia indisponível</span>;
  return url ? <a href={url} target="_blank" rel="noopener noreferrer" aria-label={`Ampliar ${name}`}><img src={url} alt={name} loading="lazy" onError={() => setFailed(true)} className="h-28 w-full object-contain bg-white rounded-lg" /></a> : <span className="text-xs">Carregando imagem…</span>;
}

export default function PcpImagesPanel({ preview, images, setImages, busy, onBusyChange, onImagesSaved = () => {} }) {
  const imageRef = useRef(null), folderRef = useRef(null), request = useRef(0), searchRequest = useRef(0);
  const [mode, setMode] = useState('current');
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
  const [analyses, setAnalyses] = useState({});
  const [analyzing, setAnalyzing] = useState(false);
  const batchId = mode === 'existing' ? chosen?.id : preview?.import_batch_id;
  const rows = mode === 'existing' ? storedRows : preview?.validRows || EMPTY_ROWS;
  const disabled = busy || saving || loading;
  const context = getWorkspaceContext();
  const matches = useMemo(() => matchPcpImages(rows, images, saved), [rows, images, saved]);
  useEffect(() => { setPage(0); }, [images, batchId, mode]);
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
    setImages(current => [...current, ...selected]);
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
  const gallery = useMemo(() => {
    const map = new Map(saved.map(asset => [asset.file_key, { key: asset.file_key, stored: asset, rows: matches.references.get(asset.file_key) || [] }]));
    matches.matched.forEach(item => { if (!map.has(item.key)) map.set(item.key, item); });
    return [...map.values()];
  }, [saved, matches]);
  useEffect(() => {
    let active = true;
    const results = Object.fromEntries(gallery.filter(item => item.stored).map(item => [item.key, item.stored.diagram_analysis]));
    setAnalyses(results); setAnalyzing(gallery.some(item => item.file));
    (async () => {
      for (const item of gallery) {
        if (!active) return;
        if (!item.file) continue;
        try { results[item.key] = await inspectDiagram(item.file, item.rows); }
        catch (e) { results[item.key] = { status: 'pending', reason: e.message }; }
        if (active) setAnalyses({ ...results });
        await new Promise(resolve => setTimeout(resolve, 0));
      }
      if (active) setAnalyzing(false);
    })();
    return () => { active = false; };
  }, [gallery]);
  const edgeTotals = gallery.reduce((sum, item) => {
    const value = diagramMeters(analyses[item.key], item.rows);
    if (value !== null) { sum.meters += value; sum.pieces += item.rows.length; }
    return sum;
  }, { meters: 0, pieces: 0 });
  async function refreshImages() { setSaved(await loadPcpImages(batchId)); }
  const report = result || (mode === 'current' ? preview?.image_upload_result : null);
  return <Card className="p-4 sm:p-5 border border-border bg-card space-y-4 min-w-0">
    <div><h4 className="font-semibold flex items-center gap-2"><ImagePlus className="w-5 h-5 text-[#2d9c4a]" /> Imagens das peças <span className="text-xs font-normal text-muted-foreground">Opcional</span></h4>
      <p className="text-xs text-muted-foreground mt-1">Selecione várias imagens ou uma pasta com subpastas. O nome é cruzado com a referência da coluna X do plano de corte. O lote pode ser importado sem imagens.</p></div>
    <div className="flex flex-wrap gap-2">
      <Button type="button" size="sm" variant={mode === 'current' ? 'default' : 'outline'} disabled={disabled} onClick={() => { setMode('current'); setChosen(null); }}>Plano selecionado</Button>
      <Button type="button" size="sm" variant={mode === 'existing' ? 'default' : 'outline'} disabled={disabled} onClick={() => setMode('existing')}>Lote já importado</Button>
    </div>
    {mode === 'existing' ? <div className="space-y-2">
      <div className="flex flex-wrap gap-2"><input aria-label="Lote das imagens" className="min-w-0 rounded-lg border border-border bg-background px-3 py-2 text-sm" placeholder="Número do lote" value={lot} disabled={disabled} onChange={e => setLot(e.target.value)} onKeyDown={e => { if(e.key === 'Enter' && lot.trim() && !disabled) searchLot(); }} /><Button size="sm" variant="outline" disabled={disabled || !lot.trim()} onClick={searchLot}><Search className="h-4 w-4 mr-2" />Buscar lote</Button></div>
      {batches.length > 0 && <select aria-label="Importação das imagens" className="w-full rounded-lg border border-border bg-background p-2 text-sm" value={chosen?.id || ''} disabled={disabled} onChange={e => setChosen(batches.find(b => b.id === e.target.value) || null)}><option value="">Selecione a importação do lote</option>{batches.map(b => <option key={b.id} value={b.id}>{b.general_lot_code} — {b.file_name} — {new Date(b.created_at).toLocaleString('pt-BR')}</option>)}</select>}
    </div> : <p className="text-sm">{preview ? `Lote ${preview.general_lot_code} · ${preview.file_name}` : 'Carregue o plano de corte para conferir as correspondências.'}</p>}
    <input ref={imageRef} type="file" multiple accept={IMAGE_ACCEPT} className="hidden" aria-label="Selecionar imagens das peças" onChange={selectImages} disabled={disabled} />
    <input ref={folderRef} type="file" multiple webkitdirectory="" className="hidden" aria-label="Selecionar pasta de imagens" onChange={selectImages} disabled={disabled} />
    <div className="flex flex-wrap gap-2">
      <Button size="sm" variant="outline" disabled={disabled} onClick={() => imageRef.current?.click()}><ImagePlus className="w-4 h-4 mr-2" />Selecionar imagens</Button>
      <Button size="sm" variant="outline" disabled={disabled} onClick={() => folderRef.current?.click()}><FolderOpen className="w-4 h-4 mr-2" />Selecionar pasta</Button>
      {images.length > 0 && <Button size="sm" variant="ghost" disabled={disabled} onClick={() => { setImages([]); setResult(null); }}><X className="w-4 h-4 mr-2" />Limpar seleção ({images.length})</Button>}
    </div>
    <p className="text-xs text-muted-foreground">BMP, PNG, JPG e WebP · Até 10 MB por imagem e 512 MB por seleção. Arquivos sem correspondência não são enviados. Nomes iguais em pastas diferentes precisam ser resolvidos antes do envio.</p>
    {loading && <p className="text-sm flex gap-2"><RefreshCw className="w-4 h-4 animate-spin" />Consultando imagens e peças…</p>}
    {error && <p role="alert" className="text-sm text-red-600 break-words">{error}</p>}
    <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 text-center text-xs">
      {[['Imagens correspondentes', matches.matched.length], ['Peças com imagem', matches.linkedPieces], ['Referências sem imagem', matches.missing.length], ['Imagens já salvas', saved.length]].map(([label, value]) => <div key={label} className="rounded-xl border border-border bg-secondary/20 p-3"><strong className="block text-xl text-foreground">{value}</strong><span className="text-muted-foreground">{label}</span></div>)}
    </div>
    <div className="rounded-xl border border-border bg-secondary/20 p-3 text-sm space-y-1">
      <strong>Bordo B1 identificado: {edgeTotals.meters.toLocaleString('pt-BR', { maximumFractionDigits: 5 })} m</strong>
      <p className="text-xs text-muted-foreground">{edgeTotals.pieces} de {rows.length} peça(s) com metragem definida. Total parcial: peças sem imagem ou com leitura pendente não entram nesta soma. Comprimento dos lados em milímetros ÷ 1.000, multiplicado pela quantidade. Sem acréscimo de perda.</p>
      {analyzing && <p role="status" className="text-xs">Lendo marcações B1 dos desenhos…</p>}
    </div>
    {(matches.unmatched.length > 0 || matches.conflicts.length > 0 || matches.rejected.length > 0 || matches.missing.length > 0) && <details className="text-xs space-y-2"><summary className="cursor-pointer text-amber-600">Conferir pendências: {matches.unmatched.length} sem correspondência · {matches.conflicts.length} nomes repetidos · {matches.rejected.length} ignorados</summary>
      <div className="max-h-48 overflow-auto space-y-1 break-all">{matches.unmatched.map((f,i) => <p key={`u${i}`}>Sem correspondência: {f.webkitRelativePath || f.name}</p>)}{matches.conflicts.map(c => <p key={c.key}>Nome repetido: {c.key} — {c.files.map(f => f.webkitRelativePath || f.name).join(' / ')}</p>)}{matches.rejected.map((r,i) => <p key={`r${i}`}>{r.file.name}: {r.reason}</p>)}{matches.missing.map(key => <p key={`m${key}`}>Imagem não selecionada: {key}</p>)}</div>
    </details>}
    {batchId ? <Button disabled={disabled || !matches.matched.length || Boolean(error)} onClick={upload} className="bg-[#2d9c4a] hover:bg-[#25823e] text-white"><Upload className="w-4 h-4 mr-2" />Salvar imagens neste lote</Button> : <p className="text-xs text-muted-foreground">As imagens correspondentes serão salvas após confirmar a importação. Você também pode adicioná-las depois em “Lote já importado”.</p>}
    {progress && <p role="status" className="text-sm">Enviando imagens: {progress.completed} / {progress.total}</p>}
    {report && <div role="status" className="text-xs space-y-1"><p>{report.saved} salva(s) · {report.unchanged} já existente(s) · {report.failures.length} falha(s)</p>{(report.warnings || []).map((w,i) => <p key={`w${i}`} className="text-amber-600">{w.name}: {w.message}</p>)}{report.failures.map((f,i) => <p key={i} className="text-amber-600 break-words">{f.name}: {f.message}</p>)}</div>}
    {gallery.length > 0 && <><div className="grid grid-cols-2 md:grid-cols-4 xl:grid-cols-6 gap-3">{gallery.slice(page*24,(page+1)*24).map(item => <div key={item.key} className="rounded-xl border border-border p-2 min-w-0 space-y-2"><ImagePreview file={item.file} stored={item.stored} name={item.key} /><p className="text-xs font-medium break-all">{item.key}</p><p className="text-xs text-muted-foreground">{item.rows.length} peça(s) · {item.stored ? 'Salva' : 'Selecionada'}</p><PcpImageEdges item={item} analysis={analyses[item.key]} disabled={disabled} onBusyChange={onBusyChange} onSaved={refreshImages} /><details className="text-xs"><summary className="cursor-pointer">Ver peças</summary><div className="max-h-32 overflow-auto space-y-1">{item.rows.map((row,i) => <p key={i} className="break-words">Pedido {row.clientLotCode || row.raw_cells?.[28]} · {row.barcode || row.raw_cells?.[14] || row.machiningCode} · {row.pieceName || row.raw_cells?.[11]}</p>)}</div></details></div>)}</div>
      {gallery.length > 24 && <div className="flex items-center gap-3"><Button size="sm" variant="outline" disabled={page === 0} onClick={() => setPage(p => p-1)}>Anterior</Button><span className="text-xs">{page+1} / {Math.ceil(gallery.length/24)}</span><Button size="sm" variant="outline" disabled={(page+1)*24 >= gallery.length} onClick={() => setPage(p => p+1)}>Próxima</Button></div>}</>}
  </Card>;
}

