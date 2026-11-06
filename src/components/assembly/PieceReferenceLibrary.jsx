import { useCallback, useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { technicalWorkspace, uploadTechnicalReferences, downloadTechnicalReference, indexExistingTechnicalDrawings } from '@/lib/pieceTechnicalService';

const blue = 'bg-blue-600 text-white hover:bg-blue-700';
const statusLabels = {
  receiving: 'Aguardando envio', queued: 'Na fila', processing: 'Processando',
  completed: 'Indexado', processed: 'Indexado', ready: 'Disponível',
  review_required: 'Conferência necessária', needs_review: 'Conferência necessária',
  needs_analysis: 'Preparação pendente', recoverable: 'Falha retomável',
  ambiguous: 'Associação ambígua', unsupported: 'Parser indisponível', incompatible: 'Formato incompatível',
  conflict: 'Conflito de fonte', failed: 'Falha no processamento', linked: 'Vinculado',
};
const labelFor = value => statusLabels[value] || value || 'Aguardando conferência';
const activeState = file => ['receiving', 'queued', 'processing'].includes(file.state || file.status);
const warningsOf = file => Array.isArray(file.warnings) ? file.warnings : file.warnings ? [file.warnings] : [];
const catalogData = data => ({ ...data, files: Array.isArray(data?.files) ? data.files : [], materials: Array.isArray(data?.materials) ? data.materials : [], counts: data?.counts || {} });

function progressLabel(progress) {
  if (typeof progress === 'string') return progress;
  if (!progress) return '';
  const completed = progress.completed ?? progress.processed ?? progress.accepted ?? progress.uploaded;
  return Number.isFinite(Number(completed)) && Number.isFinite(Number(progress.total))
    ? `${completed} de ${progress.total} arquivos · ${progress.phase || 'Preparando referências'}`
    : progress.phase || progress.message || 'Preparando referências…';
}

export default function PieceReferenceLibrary({ piece, sector, onChanged, onClose }) {
  const [catalog, setCatalog] = useState({ files: [], counts: {}, materials: [] });
  const [query, setQuery] = useState('');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [progress, setProgress] = useState('');
  const [failures, setFailures] = useState([]);
  const filesInput = useRef(null), folderInput = useRef(null), read = useRef(null);
  const mounted = useRef(true);
  const batchId = piece?.pcp_import_batch_id || piece?.batch_id;
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; read.current?.abort(); }; }, []);
  const refresh = useCallback(async () => {
    read.current?.abort();
    const controller = new AbortController(); read.current = controller;
    setLoading(true);
    try {
      const data = await technicalWorkspace('catalog', { batch_id: batchId, query: query.trim() }, sector, controller.signal);
      if (!controller.signal.aborted && mounted.current) { setCatalog(catalogData(data)); setError(''); }
    } catch (cause) { if (!controller.signal.aborted && mounted.current) setError(cause.message); }
    finally { if (!controller.signal.aborted && mounted.current) setLoading(false); }
  }, [batchId, query, sector]);
  useEffect(() => { const timer = setTimeout(() => { void refresh(); }, 250); return () => { clearTimeout(timer); read.current?.abort(); }; }, [refresh]);
  useEffect(() => {
    if (!catalog.files.some(activeState)) return undefined;
    const timer = setInterval(() => { if (!window.document.hidden && !busy) void refresh(); }, 5000);
    return () => clearInterval(timer);
  }, [catalog.files, busy, refresh]);

  async function perform(key, run, success) {
    setBusy(key); setError(''); setMessage(''); setProgress(''); setFailures([]);
    try {
      const result = await run(value => { if (mounted.current) setProgress(progressLabel(value)); });
      if (mounted.current) { setFailures(Array.isArray(result?.failures) ? result.failures : []); setMessage(typeof success === 'function' ? success(result) : success); await refresh(); }
      onChanged?.(result);
    } catch (cause) { if (mounted.current) setError(cause.message); }
    finally { if (mounted.current) { setBusy(''); setProgress(''); } }
  }
  function chooseFiles(event) {
    const files = Array.from(event.target.files || []); event.target.value = '';
    if (!files.length) return;
    void perform('upload', onProgress => uploadTechnicalReferences({ files, piece, sector, onProgress }), result => {
      const accepted = result?.accepted ?? result?.saved ?? result?.queued;
      return Number.isFinite(Number(accepted))
        ? `${accepted} arquivo(s) aceito(s)${Number(result?.unchanged) > 0 ? `; ${result.unchanged} já disponível(is) nesta revisão` : ''}. O processamento confirmado pelo servidor continua ao sair desta tela.`
        : 'Envio concluído. Confira os estados individuais na biblioteca. Trabalhos aceitos pelo servidor continuam ao sair desta tela.';
    });
  }
  async function download(file) {
    await perform(`download:${file.id}`, async () => {
      const result = await downloadTechnicalReference(file, sector);
      // Some readers complete the guarded download themselves; others return its Blob.
      if (result === undefined) return;
      const blob = result instanceof Blob ? result : result?.blob;
      const href = blob ? URL.createObjectURL(blob) : typeof result === 'string' ? result : result?.url;
      if (!href || !/^(https:|blob:)/.test(href)) throw new Error('O servidor não confirmou um acesso ao arquivo.');
      const link = window.document.createElement('a'); link.href = href;
      link.download = file.original_name || file.relative_path?.split('/').pop() || 'referencia';
      link.rel = 'noopener'; link.click();
      if (blob) setTimeout(() => URL.revokeObjectURL(href), 1000);
    }, 'Arquivo original disponibilizado.');
  }
  const counts = catalog.counts || {};
  const combinedCount = states => {
    const values = states.map(state => counts[state]).filter(value => value != null && Number.isFinite(Number(value)));
    return values.length ? values.reduce((sum, value) => sum + Number(value), 0) : undefined;
  };
  const countCards = [
    ['Identificados', counts.total ?? counts.identified ?? combinedCount(Object.keys(statusLabels)) ?? catalog.files.length],
    ['Associados', counts.linked ?? counts.associated],
    ['Ambíguos', combinedCount(['ambiguous', 'conflict'])],
    ['Incompatíveis', combinedCount(['unsupported', 'incompatible'])],
    ['Falhas', combinedCount(['failed', 'recoverable'])],
  ];
  return <section className="min-w-0 space-y-3 rounded-xl border border-border p-3" aria-label="Biblioteca de referências técnicas">
    <header className="flex flex-wrap items-start justify-between gap-2"><div><h3 className="font-bold">Biblioteca de referências</h3><p className="text-xs text-muted-foreground">Desenhos, programas, materiais e regras · caminhos e revisões preservados.</p></div>{onClose && <Button size="sm" variant="outline" onClick={onClose}>Voltar ao 3D</Button>}</header>
    <p className="text-xs text-muted-foreground">Os arquivos ficam disponíveis para outros computadores e celulares autorizados. Nomes semelhantes geram candidatos; vínculos ambíguos exigem conferência. Programas de máquina são lidos por parsers compatíveis.</p>
    <input ref={filesInput} type="file" multiple className="sr-only" aria-label="Arquivos de referência técnica" onChange={chooseFiles} />
    <input ref={folderInput} type="file" multiple webkitdirectory="" className="sr-only" aria-label="Pasta de referências técnicas" onChange={chooseFiles} />
    <div className="flex flex-wrap gap-2">
      <Button className={blue} disabled={!!busy || !batchId} onClick={() => filesInput.current?.click()}>Selecionar arquivos</Button>
      <Button className={blue} disabled={!!busy || !batchId} onClick={() => folderInput.current?.click()}>Selecionar pasta</Button>
      <Button variant="outline" disabled={!!busy || !batchId} onClick={() => void perform('existing', onProgress => indexExistingTechnicalDrawings(batchId, sector, onProgress), 'Desenhos já enviados conferidos. Acompanhe o resultado por arquivo.')}>{catalog.files.some(file => (file.state || file.status) === 'needs_analysis') ? 'Preparar desenhos pendentes' : 'Indexar desenhos já enviados'}</Button>
      <Button variant="outline" disabled={loading || !!busy} onClick={() => void refresh()}>Atualizar biblioteca</Button>
    </div>
    {!batchId && <p role="status" className="text-sm">Esta ocorrência ainda não possui uma importação PCP vinculada. Confira o vínculo para enviar referências neste projeto.</p>}
    <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">{countCards.map(([label, value]) => <div key={label} className="rounded-lg border border-border p-2"><p className="text-xs text-muted-foreground">{label}</p><p className="text-lg font-bold">{value ?? '—'}</p></div>)}</div>
    <label className="block text-sm">Pesquisar referências<Input value={query} onChange={event => setQuery(event.target.value)} placeholder="Identificador exato, caminho relativo, arquivo ou origem" /></label>
    {loading && <p role="status" className="text-sm">Consultando índice de referências…</p>}
    {busy && <p role="status" className="text-sm">{progress || 'Conferindo referência…'}</p>}
    {error && <p role="alert" className="rounded-lg border border-red-500/30 p-3 text-sm">{error}</p>}
    {message && <p role="status" className="rounded-lg border border-blue-500/30 p-3 text-sm">{message}</p>}
    {failures.length > 0 && <details open className="rounded-lg border border-amber-500/30 p-3 text-sm"><summary className="cursor-pointer font-semibold">{failures.length} arquivo(s) não concluído(s)</summary><ul className="mt-2 list-disc space-y-1 pl-4">{failures.map((failure, index) => <li key={index} className="break-words">{failure.name || failure.original_name || failure.file?.name || 'Arquivo'} · {failure.reason || failure.message || 'Confira o formato e tente novamente.'}</li>)}</ul></details>}
    <div className="space-y-2">{catalog.files.map(file => {
      const state = file.state || file.status;
      const pending = activeState(file);
      const warnings = warningsOf(file);
      return <article key={file.id} className="min-w-0 rounded-lg border border-border p-3" aria-label={`Referência ${file.relative_path || file.original_name}`}>
        <div className="flex flex-wrap items-start justify-between gap-2"><div className="min-w-0"><h4 className="break-all text-sm font-semibold">{file.relative_path || file.original_name}</h4><p className="text-xs text-muted-foreground">{file.kind || 'Referência'} · Revisão {file.revision ?? '—'} · {file.mime || file.content_type || 'Tipo em conferência'}</p></div><span className="rounded-md bg-secondary px-2 py-1 text-xs">{labelFor(state)}</span></div>
        <p className="mt-1 break-all font-mono text-[11px] text-muted-foreground">SHA-256 · {file.sha256 || 'Aguardando identificação'}</p>
        <p className="text-xs text-muted-foreground">{file.linked_count ?? 0} ocorrência(s) vinculada(s){file.byte_size != null && ` · ${Number(file.byte_size).toLocaleString('pt-BR')} bytes`}</p>
        {warnings.length > 0 && <ul className="mt-2 list-disc space-y-1 pl-4 text-xs text-amber-700 dark:text-amber-300">{warnings.map((warning, index) => <li key={index}>{typeof warning === 'string' ? warning : warning.message || warning.code || 'Conferência necessária'}</li>)}</ul>}
        {file.error && <p className="mt-2 text-xs text-red-700 dark:text-red-300">{typeof file.error === 'string' ? file.error : file.error.message || 'O processamento precisa ser retomado.'}</p>}
        {state === 'receiving' && <p className="mt-2 text-xs text-muted-foreground">Para concluir este envio, selecione novamente o arquivo original.</p>}
        {state === 'needs_analysis' && <p className="mt-2 text-xs text-muted-foreground">Use Preparar desenhos pendentes para conferir os originais deste lote. A preparação precede o processamento aceito pelo servidor.</p>}
        <div className="mt-3 flex flex-wrap gap-2">
          <Button size="sm" variant="outline" disabled={!!busy || pending} onClick={() => void download(file)}>Baixar original</Button>
          <Button size="sm" variant="outline" disabled={!!busy || pending || !piece?.id} onClick={() => void perform(`link:${file.id}`, () => technicalWorkspace('link', { file_id: file.id, piece_id: piece.id }, sector), 'Vínculo conferido para esta ocorrência. Confira a revisão e os parâmetros antes de validar.')}>Vincular à peça</Button>
          <Button size="sm" variant="outline" disabled={!!busy || pending || ['needs_analysis', 'unsupported', 'incompatible', 'failed', 'recoverable', 'ambiguous', 'conflict'].includes(state) || !piece?.id} onClick={() => void perform(`propose:${file.id}`, () => technicalWorkspace('propose', { piece_id: piece.id, file_id: file.id }, sector), 'Propostas carregadas como rascunho. Confira unidades, face, referencial e cada parâmetro.')}>Usar propostas do arquivo</Button>
          {['failed', 'recoverable'].includes(state) && <Button size="sm" variant="outline" disabled={!!busy} onClick={() => void perform(`resume:${file.id}`, () => technicalWorkspace('resume', { file_id: file.id }, sector), 'Retomada solicitada para o trabalho persistido. Acompanhe o estado nesta biblioteca.')}>Retomar processamento</Button>}
        </div>
      </article>;
    })}</div>
    {!loading && !catalog.files.length && <p className="rounded-lg bg-secondary/40 p-3 text-sm">Nenhuma referência encontrada neste recorte. Selecione arquivos ou indexe os desenhos já enviados ao PCP.</p>}
    <p className="text-xs text-muted-foreground">PDF, SVG, CAD e CNC ficam com o estado correspondente ao suporte do parser. Consulte as pendências por arquivo. A confirmação de origem e de geometria é independente da montagem do móvel.</p>
  </section>;
}
