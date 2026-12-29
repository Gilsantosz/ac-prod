import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { Upload, RefreshCw, FileDown, PackageCheck, AlertTriangle, ChevronDown, FileText, X, Eye, Play, Check } from 'lucide-react';
import UploadProgress from '@/components/ui/UploadProgress';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Checkbox } from '@/components/ui/checkbox';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from '@/components/ui/dialog';
import { EXTERNAL_CSV_FIELDS } from '@/lib/externalCompletionCsv.mjs';
import { validateExternalCsvMapping } from '@/lib/externalCsvClient';
import { externalCsvMappingKey } from '@/lib/externalCsvProcessing.mjs';
import { originalReworkCode } from '@/lib/pcpRework.mjs';
import {
  confirmExternalPackaging, downloadExternalPackagingFile,
  EXTERNAL_PACKAGING_MAPPING_FIELDS, loadExternalPackaging, previewExternalPackaging, readExternalPackagingFile,
  resolveExternalPackaging,
  refreshExternalPackagingPreview,
  resolveExternalPackagingMany,
  authorizeExternalPackagingCustomerDivergence,
} from '@/lib/externalPackagingService';
import ExternalPackagingResolution from './ExternalPackagingResolution';
import ExternalPackagingCustomerDivergence from './ExternalPackagingCustomerDivergence';
import './consultation-reference-modals.css';
import { useExternalPackagingSession } from '@/hooks/useExternalPackagingSession';
import { assertExternalPackagingScope } from '@/lib/externalPackagingSession';
import { externalPackagingRetryDelay, isExternalPackagingTransientFailure } from '@/lib/externalPackagingRetry.mjs';
import { fileJobPending, fileJobStateLabel, getFileJob, stopFileJob, resumeFileJob } from '@/lib/fileProcessingService';

const number = value => Number(value || 0).toLocaleString('pt-BR');
const COMPACT_ROWS = 3;
const resultLabels = {
  missing: 'Faltante', conflict: 'Conflito', invalid: 'Não identificado',
  replacement_requested: 'Reposição solicitada', replacement_existing: 'Reposição já existente',
  external: 'Faltante fora do PCP', external_missing: 'Faltante fora do PCP · documentado',
};
const stateLabels = { preview: 'Prévia', applying: 'Em processamento', completed: 'Concluída', stopped: 'Interrompida · efeitos aplicados preservados' };
const isQuantityMatch = row => ['order_item_group', 'order_spec_group'].includes(row.match_method);
const matchLabel = row => isQuantityMatch(row) ? 'Quantidade por equivalência'
  : row.match_method === 'order_scope' ? 'Lote + pedido · vínculo do produto informado no CSV'
  : row.match_method === 'manual_components' ? 'Composição vinculada pelo responsável'
  : row.match_method === 'outside_pcp' ? 'Faltante externo confirmado pelo responsável'
  : row.match_method === 'order_item' ? 'Lote + pedido + Item'
  : row.match_method === 'barcode' ? 'Código de barras exato' : 'Identificação pendente';

function Counts({ summary, compact = false }) {
  const orderMissing = Number(summary.order_scope_missing_count || 0);
  const outsideMissing = Number(summary.outside_pcp_missing_count ?? (Number(summary.external_missing_count || 0) - orderMissing));
  return <div className="space-y-2"><dl className={`grid grid-cols-2 gap-2 text-sm ${compact ? 'sm:grid-cols-3' : 'sm:grid-cols-5'}`}>
    {[[summary.total, 'Peças no lote'], [summary.declared_missing_quantity ?? summary.missing_count, 'Peças faltantes no CSV'],
      [summary.completion_count, summary.state === 'completed' ? 'Peças concluídas no complemento' : 'Peças candidatas à baixa'], [summary.conflict_count, 'Conflitos'],
      [summary.invalid_count, 'Linhas inválidas']].map(([value, label]) => <div key={label} className="rounded-xl border border-border bg-muted/30 p-3">
      <dt className="text-xs text-muted-foreground">{label}</dt><dd className="mt-1 text-lg font-bold">{number(value)}</dd>
    </div>)}
  </dl>
    {Number(summary.admin_reopen_count) > 0 && summary.state !== 'completed' && <p role="status" className="rounded-xl border border-amber-500/40 bg-amber-500/10 p-3 text-sm">
      {number(summary.admin_reopen_count)} {Number(summary.admin_reopen_count) === 1 ? 'peça encerrada administrativamente consta' : 'peças encerradas administrativamente constam'} como faltante neste arquivo e {Number(summary.admin_reopen_count) === 1 ? 'será reaberta' : 'serão reabertas'} ao aplicar. Se o lote estiver encerrado, ele volta a ficar aberto até um novo encerramento.
    </p>}
    <details open={!compact} className="space-y-2">
    <summary className="cursor-pointer text-xs font-medium text-muted-foreground">Detalhes das associações e reposições</summary>
    {Number(summary.replacement_completion_count) > 0 && <p className="text-sm text-emerald-800"><strong>{number(summary.replacement_completion_count)} reposição(ões)</strong> {summary.state === 'completed' ? 'concluída(s) pelo relatório oficial e retirada(s) da fila ativa.' : 'será(ão) concluída(s) pelo relatório oficial, pois a peça não aparece mais como faltante.'} O histórico mantém o vínculo com o arquivo.</p>}
    {orderMissing > 0 && <p className="text-sm text-amber-800"><strong>{number(orderMissing)} faltante(s) associados por lote + pedido</strong>. Os produtos informados no CSV continuam pendentes no pedido, com seus dados originais. Não há vínculo físico de componente no PCP; as baixas abrangem somente o complemento das peças do PCP.</p>}
    {outsideMissing > 0 && <p className="text-sm text-amber-800"><strong>{number(outsideMissing)} faltante(s) fora do PCP</strong>, documentados por decisão do responsável. Não receberam baixa nem reposição de componente pelo sistema.</p>}
    {Number(summary.external_missing_count) > 0 && <p className="text-xs text-muted-foreground">Peças físicas do PCP mantidas faltantes: {number(summary.missing_count)}. Produtos do pedido sem vínculo físico aparecem na relação do arquivo, com descrição, cliente e quantidade; suas etiquetas e reposições de componentes dependem de um vínculo físico.</p>}
    {Number(summary.manual_component_count) > 0 && <p className="text-xs text-muted-foreground">{number(summary.manual_component_count)} componente(s) mantido(s) faltante(s) por vínculo de composição revisado.</p>}
    {(summary.source_row_count !== undefined || summary.declared_missing_quantity !== undefined) && <p className="text-xs text-muted-foreground">Arquivo: {summary.source_row_count !== undefined && <><strong>{number(summary.source_row_count)}</strong> {Number(summary.source_row_count) === 1 ? 'linha' : 'linhas'}</>}{summary.source_row_count !== undefined && summary.declared_missing_quantity !== undefined && ' · '}{summary.declared_missing_quantity !== undefined && <><strong>{number(summary.declared_missing_quantity)}</strong> peças faltantes declaradas</>}.</p>}
    {(summary.exact_match_count !== undefined || summary.compound_match_count !== undefined || summary.group_match_count !== undefined) && <p className="text-xs text-muted-foreground">Peças associadas: <strong>{number(summary.exact_match_count)}</strong> por código de barras · <strong>{number(summary.compound_match_count)}</strong> por Lote + pedido + Item{summary.group_match_count !== undefined && <> · <strong>{number(summary.group_match_count)}</strong> por equivalência de quantidade</>}.</p>}
    </details>
  </div>;
}

export default function ExternalPackagingPanel({ batchId, sectorId, onApplied, onDataLoaded, refreshToken = 0, readOnly = false, lightweight = false, showSavedMissingRows = false, title = 'Faltantes de embalagem por CSV' }) {
  const { session, state: runnerState, scope: jobScope, client } = useExternalPackagingSession(batchId, sectorId);
  const [data, setData] = useState(null);
  const [durableReceipt, setDurableReceipt] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [jobError, setJobError] = useState('');
  const [open, setOpen] = useState(false);
  const fullReview = useRef(false);
  fullReview.current = open;
  const metadataOnly = useRef(false);
  metadataOnly.current = data?.metadata_only === true;
  const [stopOpen, setStopOpen] = useState(false);
  const [file, setFile] = useState(null);
  const [parsed, setParsed] = useState(null);
  const [mapping, setMapping] = useState(null);
  const [referenceMapping, setReferenceMapping] = useState({ location: -1, observation: -1 });
  const [draggingFile, setDraggingFile] = useState(false);
  const [rowValidation, setRowValidation] = useState(null);
  const mappingKey = externalCsvMappingKey(mapping);
  const validationCurrent = rowValidation?.parsed === parsed && rowValidation?.key === mappingKey;
  const validatingRows = Boolean(parsed && mapping && (!validationCurrent || rowValidation.loading));
  const [draftDirty, setDraftDirty] = useState(false);
  const [declared, setDeclared] = useState(false);
  const [processing, setWorking] = useState(false);
  const [readingFile, setReadingFile] = useState(false);
  const [readingName, setReadingName] = useState('');
  const durable = durableReceipt || data?.preparation || data?.latest?.execution;
  const durableActive = fileJobPending(durable);
  const preparing = durableActive && durable.kind === 'external_preview';
  const working = processing || readingFile || validatingRows || runnerState.status === 'running' || durableActive;
  const [expanded, setExpanded] = useState(false);
  const detailsId = useId();
  const [progress, setProgress] = useState(null);
  const [retryMessage, setRetryMessage] = useState('');
  const [offset, setOffset] = useState(0);
  const [rowsExpanded, setRowsExpanded] = useState(false);
  const rowsId = useId();
  const rowsSectionId = useId();
  const busy = useRef(false);
  const readOnlyRef = useRef(readOnly);
  readOnlyRef.current = readOnly;
  const requestVersion = useRef(0);
  const fileVersion = useRef(0);
  const onDataLoadedRef = useRef(onDataLoaded);
  onDataLoadedRef.current = onDataLoaded;
  const onAppliedRef = useRef(onApplied);
  onAppliedRef.current = onApplied;
  const lastRefreshToken = useRef(refreshToken);
  const scope = JSON.stringify([jobScope.accountId, jobScope.sectorId, jobScope.generation, jobScope.actorKey, batchId]);
  const currentScope = useRef(scope);
  currentScope.current = scope;

  const reload = useCallback(async (nextOffset = 0, signal) => {
    const version = ++requestVersion.current;
    setLoading(true);
    try {
      const result = lightweight && (!fullReview.current || metadataOnly.current)
        ? await loadExternalPackaging(batchId, sectorId, signal, nextOffset, true)
        : await loadExternalPackaging(batchId, sectorId, signal, nextOffset);
      if (version !== requestVersion.current || signal?.aborted) return;
      const runnerError = session.getSnapshot().error;
      if (result.preparation || result.latest?.execution) setDurableReceipt(result.preparation || result.latest.execution);
      setData(result); setOffset(nextOffset); setError(runnerError ? `${runnerError} O trabalho confirmado permanece salvo e pode ser retomado.` : '');
      if (!busy.current && session.getSnapshot().status !== 'running') setProgress(null);
      onDataLoadedRef.current?.(result);
      return result;
    } catch (failure) {
      if (version === requestVersion.current && !signal?.aborted) {
        setError(failure.message || 'Não foi possível carregar a conciliação.');
        onDataLoadedRef.current?.(null);
      }
    } finally {
      if (version === requestVersion.current && !signal?.aborted) setLoading(false);
    }
  }, [batchId, sectorId, session, lightweight]);

  useEffect(() => {
    const controller = new AbortController();
    currentScope.current = scope;
    fileVersion.current += 1;
    fullReview.current = false; metadataOnly.current = false;
    setData(null); setDurableReceipt(null); setOpen(false); setStopOpen(false); setFile(null); setParsed(null); setMapping(null);
    setReferenceMapping({ location: -1, observation: -1 }); setDraggingFile(false);
    setDeclared(false); setProgress(null); setRetryMessage(''); setError(''); setJobError(''); setDraftDirty(false); setWorking(false); setReadingFile(false); setReadingName(''); setExpanded(false); setRowsExpanded(false);
    onDataLoadedRef.current?.(null);
    reload(0, controller.signal);
    return () => { controller.abort(); requestVersion.current += 1; fileVersion.current += 1; currentScope.current = null; };
  }, [reload, batchId, sectorId, scope]);

  useEffect(() => {
    if (open && lightweight) void reload(0);
  }, [open, lightweight, reload]);

  useEffect(() => {
    if (processing || !durableActive || !durable?.job_id) return;
    let cancelled = false, timer;
    const operationScope = scope;
    const observe = async () => {
      try {
        const receipt = await getFileJob(durable.job_id, sectorId);
        if (cancelled || operationScope !== currentScope.current) return;
        setDurableReceipt(receipt);
        setRetryMessage('');
        if (!fileJobPending(receipt)) {
          setJobError(receipt.error || '');
          if (receipt.state === 'completed') {
            setFile(null); setParsed(null); setMapping(null); setDeclared(false); setOpen(false); setStopOpen(false);
          }
          await reload(0);
          // A visual refresh/callback cannot invalidate a committed receipt.
          if (receipt.kind !== 'external_preview') void Promise.resolve().then(() => onAppliedRef.current?.()).catch(() => {});
          return;
        }
      } catch (failure) {
        if (!cancelled && operationScope === currentScope.current) setRetryMessage(`${failure.message} O trabalho aceito continua no servidor; atualize para consultar o recibo.`);
      }
      if (!cancelled) timer = setTimeout(observe, 2000 + Math.floor(Math.random() * 1000));
    };
    timer = setTimeout(observe, 1000 + Math.floor(Math.random() * 500));
    return () => { cancelled = true; clearTimeout(timer); };
  }, [processing, durableActive, durable?.job_id, scope, sectorId, reload]);

  const observedRevision = useRef(runnerState.revision);
  useEffect(() => {
    if (!runnerState.job) { observedRevision.current = runnerState.revision; return; }
    setProgress(runnerState.job);
    setRetryMessage(runnerState.retrying ? `O servidor demorou a responder. Conferindo os blocos salvos e retomando (${runnerState.retryAttempt}/3)…` : '');
    if (runnerState.error) setError(`${runnerState.error} O trabalho confirmado permanece salvo e pode ser retomado.`);
    if (runnerState.status === 'completed') {
      setFile(null); setParsed(null); setMapping(null); setDeclared(false); setOpen(false); setStopOpen(false);
    }
    if (observedRevision.current !== runnerState.revision) {
      observedRevision.current = runnerState.revision;
      // Reopened views observe the same runner. Only mounted subscriptions own
      // local state; the executor owns its independent cache invalidation.
      if (!busy.current) void reload(0);
    }
  }, [runnerState, session, reload]);

  useEffect(() => {
    if (lastRefreshToken.current === refreshToken) return;
    lastRefreshToken.current = refreshToken;
    const controller = new AbortController();
    reload(0, controller.signal);
    return () => controller.abort();
  }, [refreshToken, reload]);

  useEffect(() => {
    if (!parsed || !mapping) return;
    let active = true;
    setRowValidation({ parsed, key: mappingKey, loading: true });
    validateExternalCsvMapping(parsed, mapping).then(summary => {
      if (active) setRowValidation({ parsed, key: mappingKey, summary, loading: false });
    }, failure => {
      if (active) setRowValidation({ parsed, key: mappingKey, summary: { invalidCount: 1, invalidRows: [{ row_number: null, errors: [failure.message] }], quantity: 0, lots: [] }, loading: false });
    });
    return () => { active = false; };
  }, [parsed, mapping, mappingKey]);
  const rowSummary = validationCurrent && !rowValidation.loading ? rowValidation.summary : { invalidRows: [], invalidCount: 0, quantity: 0, lots: [] };
  const invalidRows = rowSummary.invalidRows;
  const latest = progress || data?.latest;
  const canMutate = !readOnly && data?.can_mutate === true;
  const preview = !durableActive && latest?.state === 'preview' && !draftDirty && (!progress || progress.id === data?.latest?.id) ? latest : null;
  const applying = durableActive ? { ...latest, state: 'applying', total: durable.total, processed: durable.processed } : latest?.state === 'applying' ? latest : null;
  const visibleRows = rowsExpanded ? data?.rows || [] : (data?.rows || []).slice(0, COMPACT_ROWS);
  const hasExpandableRows = offset > 0 || (data?.rows?.length || 0) > COMPACT_ROWS || data?.has_more;
  const hasRows = data?.rows?.length > 0 || data?.has_more;
  const showOfficialRows = showSavedMissingRows && !error && hasRows
    && data.active?.id && data.latest?.id === data.active.id && data.latest.state === 'completed';
  const detailsLabel = showOfficialRows ? 'histórico' : 'faltantes e histórico';

  useEffect(() => { setRowsExpanded(false); }, [data?.latest?.id, data?.active?.id]);

  const toggleRows = () => {
    if (rowsExpanded) {
      setRowsExpanded(false);
      if (offset > 0) reload(0);
    } else setRowsExpanded(true);
  };

  const chooseFile = async event => {
    if (working) return;
    setReferenceMapping({ location: -1, observation: -1 });
    const selected = event.target.files?.[0];
    event.target.value = '';
    const version = ++fileVersion.current;
    setFile(null); setParsed(null); setMapping(null); setDeclared(false); setProgress(null); setError(''); setJobError(''); setDraftDirty(true);
    if (!selected) { setReadingFile(false); return; }
    if (!/\.(csv|tsv)$/i.test(selected.name)) { setReadingFile(false); setError('Selecione um arquivo CSV ou TSV.'); return; }
    setReadingFile(true); setReadingName(selected.name);
    try {
      const result = await readExternalPackagingFile(selected);
      if (version !== fileVersion.current) return;
      setFile(selected); setParsed(result.parsed); setMapping(result.mapping);
      const headerKey = value => String(value).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]/g, '');
      setReferenceMapping({ location: result.parsed.headers.findIndex(header => ['localizacao', 'setor', 'local'].includes(headerKey(header))), observation: result.parsed.headers.findIndex(header => ['observacao', 'observacoes', 'obs'].includes(headerKey(header))) });
    } catch (failure) { if (version === fileVersion.current) setError(failure.message); }
    finally { if (version === fileVersion.current) { setReadingFile(false); setReadingName(''); } }
  };

  const reconcile = async ({ resume = false, previewOnly = false } = {}) => {
    const needsPreview = !resume && Boolean(file && (draftDirty || !preview));
    const invalidTarget = needsPreview || previewOnly ? !file || invalidRows.length > 0 : !preview?.can_apply;
    if (busy.current || runnerState.status === 'running' || readingFile || validatingRows || !canMutate || (!resume && (!declared || invalidTarget))) return;
    const operationScope = scope;
    const operationFileVersion = fileVersion.current;
    let target = resume ? applying : preview;
    if (!needsPreview && !target) return;
    busy.current = true; setWorking(true); setError('');
    let started = false;
    try {
      assertExternalPackagingScope(jobScope);
      if (resume && durable?.job_id) {
        const receipt = await resumeFileJob(durable.job_id, sectorId);
        if (operationScope === currentScope.current) { setDurableReceipt(receipt); setJobError(''); await reload(0); }
        return;
      }
      let fresh = data;
      if (needsPreview || previewOnly) {
        // Na assistência e no complemento, o arquivo do Promob traz o lote original; o servidor vincula à ordem.
        const originalLot = originalReworkCode(data?.lot_code);
        if (rowSummary.lots.some(lot => lot !== data?.lot_code && lot !== originalLot)) throw new Error(`O lote do arquivo deve ser ${originalLot || data?.lot_code}. Nenhuma baixa foi aplicada.`);
        target = await previewExternalPackaging({ batchId, file, mapping }, sectorId);
        if (operationScope !== currentScope.current || operationFileVersion !== fileVersion.current) return;
        if (target.durable === true && target.kind === 'external_preview') {
          const previewJobId = target.job_id;
          const verifyPreviewReceipt = receipt => {
            if (!previewJobId || receipt.job_id !== previewJobId || receipt.kind !== 'external_preview' ||
                receipt.batch_id !== batchId || receipt.sector_id !== sectorId) {
              throw new Error('O recibo da prévia não corresponde ao lote selecionado.');
            }
          };
          verifyPreviewReceipt(target);
          setDurableReceipt(target); setProgress(null);
          if (previewOnly) {
            setFile(null); setParsed(null); setMapping(null);
            setDraftDirty(false); setDeclared(false); setOpen(false);
            await reload(0);
            return;
          }
          // The same explicit Apply click owns this continuation. A saved
          // preview opened later or generated for review never triggers it.
          let pollDelay = 1500;
          let pollFailures = 0;
          while (fileJobPending(target)) {
            await new Promise(resolve => setTimeout(resolve, pollDelay));
            if (operationScope !== currentScope.current || operationFileVersion !== fileVersion.current) return;
            assertExternalPackagingScope(jobScope);
            try {
              target = await getFileJob(previewJobId, sectorId);
            } catch (failure) {
              if (operationScope !== currentScope.current || operationFileVersion !== fileVersion.current) return;
              pollFailures += 1;
              if (!isExternalPackagingTransientFailure(failure) || pollFailures > 3) throw failure;
              pollDelay = externalPackagingRetryDelay(pollFailures, failure);
              if (pollDelay > 30_000) throw failure;
              setRetryMessage('A resposta demorou. Consultando novamente o recibo da prévia…');
              continue;
            }
            if (operationScope !== currentScope.current || operationFileVersion !== fileVersion.current) return;
            verifyPreviewReceipt(target);
            setDurableReceipt(target);
            setRetryMessage('');
            pollDelay = 1500;
            pollFailures = 0;
          }
          if (target.state !== 'completed' || !target.resource_id) {
            throw new Error(target.error || 'A prévia não foi concluída. Confira o recibo antes de aplicar.');
          }
          const importId = target.resource_id;
          fresh = await reload(0);
          if (operationScope !== currentScope.current || operationFileVersion !== fileVersion.current) return;
          target = fresh?.latest?.id === importId ? fresh.latest : { id: importId };
          setDraftDirty(false);
        } else {
          setProgress(target); setDraftDirty(false);
          fresh = await reload(0);
          if (operationScope !== currentScope.current || operationFileVersion !== fileVersion.current) return;
          if (previewOnly) return;
        }
        if (target.state === 'preview' && !target.can_apply) {
          setError('O relatório contém conflitos ou linhas inválidas. A prévia foi salva para revisão; nenhuma baixa foi aplicada.');
          return;
        }
      }
      if (!resume && !needsPreview && !previewOnly) {
        fresh = await reload(0);
        if (operationScope !== currentScope.current || operationFileVersion !== fileVersion.current) return;
      }
      const freshTarget = fresh?.latest?.id === target?.id ? fresh.latest
        : target?.state === 'completed' && fresh?.active?.id === target.id ? fresh.active : null;
      if (!resume && (readOnlyRef.current || !fresh?.can_mutate || fresh.lot_code !== data?.lot_code || !freshTarget)) {
        throw new Error('A conciliação ou o acesso ao lote mudou. Atualize e revise o relatório antes de aplicar.');
      }
      if (!resume) target = freshTarget;
      if (!target || (!resume && !['preview', 'applying', 'completed'].includes(target.state))) throw new Error('A conciliação não está disponível para aplicação. Atualize o lote.');
      if (!resume && target.state === 'preview' && !target.can_apply) {
        setError('O relatório contém conflitos ou linhas inválidas. A prévia foi salva para revisão; nenhuma baixa foi aplicada.');
        return;
      }
      if (!String(fresh?.lot_code || '').trim()) throw new Error('O lote não foi confirmado pelo servidor. Atualize a consulta.');
      assertExternalPackagingScope(jobScope);
      const confirmed = target.state === 'preview' ? await confirmExternalPackaging(target.id, fresh.lot_code, sectorId) : target;
      started = true;
      if (confirmed.durable === true && confirmed.job_id) {
        if (operationScope === currentScope.current) {
          setDurableReceipt(confirmed); setProgress(null); setJobError(''); setOpen(false);
          await reload(0);
        }
        return;
      }
      // Starting the confirmed runner deliberately does not depend on the
      // component still being mounted when the confirmation response arrives.
      const summary = await (resume ? session.resume(confirmed, batchId, jobScope, client) : session.start(confirmed, batchId, jobScope, client));
      if (operationScope !== currentScope.current) return;
      if (summary.state === 'applying' || summary.state === 'stopped') return;
      if (summary.state !== 'completed') throw new Error('A conciliação ainda não foi concluída. Atualize para verificar a situação.');
      setProgress(null); setFile(null); setParsed(null); setMapping(null); setDeclared(false); setOpen(false); setStopOpen(false);
      await reload(0);
    } catch (failure) {
      if (operationScope === currentScope.current) {
        setProgress(null);
        await reload(0);
        setError(started ? `${failure.message} O trabalho confirmado permanece salvo e pode ser retomado.` : failure.message);
      }
    } finally {
      busy.current = false;
      if (operationScope === currentScope.current) {
        setWorking(false);
        setRetryMessage('');
        if (started) onApplied?.();
      }
    }
  };

  const stop = async () => {
    if (busy.current || !canMutate || !applying) return;
    const operationScope = scope;
    busy.current = true; setWorking(true); setError('');
    try {
      if (durable?.job_id) {
        const receipt = await stopFileJob(durable.job_id, sectorId);
        if (operationScope !== currentScope.current) return;
        setDurableReceipt(receipt); setStopOpen(false); setOpen(false);
        await reload(0);
        return;
      }
      const result = await session.stop(applying, batchId, jobScope, client);
      if (operationScope !== currentScope.current) return;
      if (!['stopped', 'completed'].includes(result.state)) throw new Error('O servidor não confirmou a interrupção. Atualize a conciliação.');
      setProgress(result); setData(previous => previous ? { ...previous, latest: result } : previous);
      setStopOpen(false); setOpen(false);
      const fresh = await reload(0);
      if (fresh) setProgress(null);
      onApplied?.();
    } catch (failure) { if (operationScope === currentScope.current) setError(failure.message); }
    finally { busy.current = false; if (operationScope === currentScope.current) setWorking(false); }
  };

  const download = async id => {
    if (busy.current) return;
    const operationScope = scope;
    busy.current = true; setWorking(true); setError('');
    try { await downloadExternalPackagingFile(id, sectorId); }
    catch (failure) { if (operationScope === currentScope.current) setError(failure.message); }
    finally { busy.current = false; if (operationScope === currentScope.current) setWorking(false); }
  };

  const resolve = async resolution => {
    if (busy.current || !canMutate || !preview || draftDirty) return;
    const operationScope = scope;
    busy.current = true; setWorking(true); setError('');
    try {
      if (resolution?.sourceRows) await resolveExternalPackagingMany({ importId: preview.id, ...resolution }, sectorId);
      else if (resolution) await resolveExternalPackaging({ importId: preview.id, ...resolution }, sectorId);
      else await refreshExternalPackagingPreview(preview.id, sectorId);
      if (operationScope !== currentScope.current) return;
      setProgress(null);
      await reload(0);
    } catch (failure) { if (operationScope === currentScope.current) setError(failure.message); }
    finally { busy.current = false; if (operationScope === currentScope.current) setWorking(false); }
  };

  // The authorization comes from the supervisor/administrator sign-in; the
  // preview is then recalculated with the operator's own session.
  const authorizeCustomerDivergence = async authorization => {
    if (busy.current || !canMutate || !preview || draftDirty) return;
    const operationScope = scope;
    busy.current = true; setWorking(true); setError('');
    try {
      await authorizeExternalPackagingCustomerDivergence({ importId: preview.id, ...authorization }, sectorId);
      if (operationScope !== currentScope.current) return;
      await refreshExternalPackagingPreview(preview.id, sectorId);
      if (operationScope !== currentScope.current) return;
      setProgress(null);
      await reload(0);
    } catch (failure) { if (operationScope === currentScope.current) setError(failure.message); }
    finally { busy.current = false; if (operationScope === currentScope.current) setWorking(false); }
  };

  return <section className="block1-csv-panel space-y-4 rounded-2xl border border-border/60 bg-card p-4 shadow-sm sm:p-5" aria-label="Conciliação de embalagem por CSV">
    <div className="block1-csv-header flex flex-wrap items-start justify-between gap-3">
      <div><h2 className="flex flex-wrap items-center gap-2 font-semibold"><PackageCheck className="size-5" />{title}{data?.active && <span className="block1-csv-state">{stateLabels[data.active.state] || data.active.state}</span>}</h2>
        <p className="mt-1 text-sm text-muted-foreground">{data?.active ? `${data.active.file_name} · ${number(data.active.declared_missing_quantity ?? data.active.missing_count)} faltantes · ${number(data.active.completion_count)} peças concluídas no complemento` : 'Consulte o arquivo vigente ou envie o relatório oficial de peças ainda não embaladas.'}</p></div>
      <div className="block1-csv-primary">
        {canMutate && <Button disabled={loading || working || Boolean(applying)} onClick={() => { setOpen(true); setError(''); }}><Upload className="mr-2 size-4" />Conciliar faltantes por CSV</Button>}
      </div>
    </div>
    <div className="block1-csv-bottom">
    {data?.active && <dl role="group" className="block1-csv-statistics" aria-label="Estatísticas do arquivo vigente">{[
      ['Faltantes declarados', data.active.declared_missing_quantity ?? data.active.missing_count],
      ['Registros do arquivo', data.active.source_row_count],
      ['Complemento do PCP', data.active.completion_count],
      ['Pendências', data.active.conflict_count == null || data.active.invalid_count == null ? null : Number(data.active.conflict_count) + Number(data.active.invalid_count)],
    ].map(([label, value]) => <div key={label}><dd>{value == null ? '—' : number(value)}</dd><dt>{label}</dt></div>)}</dl>}
      <div className="block1-csv-actions">
        {data?.active && <Button aria-label="Baixar arquivo vigente" variant="outline" size="sm" disabled={working} onClick={() => download(data.active.id)}><FileDown className="mr-2 size-4" />Baixar arquivo</Button>}
        <Button variant="ghost" aria-label={`${expanded ? 'Recolher' : 'Ver'} ${detailsLabel}`} aria-expanded={expanded} aria-controls={showOfficialRows ? detailsId : `${detailsId} ${rowsSectionId}`} onClick={() => setExpanded(value => !value)}><ChevronDown className={`mr-2 size-4 transition-transform ${expanded ? 'rotate-180' : ''}`} />{expanded ? 'Recolher' : 'Ver'} {showOfficialRows ? 'histórico' : 'faltantes'}</Button>
      </div>
    </div>
    {loading && <UploadProgress title="Carregando conciliação" description="Consultando o arquivo vigente e os faltantes deste lote." />}
    {!loading && data?.can_mutate === false && <p role="status" className="text-sm text-muted-foreground">Seu perfil tem acesso de consulta. Para enviar ou aplicar um CSV, é necessária a permissão “Conciliar faltantes por CSV”.</p>}
    {data?.waiting_pcp && <p role="status" className="text-sm text-muted-foreground">A composição PCP ainda está sendo recebida. O relatório pode aguardar a conclusão do PCP antes de validar a prévia.</p>}
    {error && <p role="alert" className="rounded-xl border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive">{error}</p>}
    {jobError && <p role="alert" className="rounded-xl border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive">{jobError}</p>}
    {applying && <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950">
      <p role="status">{preparing ? `CSV recebido. ${fileJobStateLabel(durable)}. ${processing ? 'A aplicação começa automaticamente se a prévia for válida. Mantenha a consulta aberta até a confirmação.' : 'Revise a prévia quando estiver pronta para confirmar a aplicação.'}` : <>{durableActive ? `${fileJobStateLabel(durable)}: ` : 'Conciliação em processamento: '}{number(applying.processed)} de {number(applying.total)} peças. O arquivo vigente anterior é preservado até a conclusão.</>}{durableActive && !processing && ' O trabalho aceito continua no servidor após fechar esta página.'}</p>
      {retryMessage && <p role="status" className="text-sm text-amber-800">{retryMessage}</p>}
      {canMutate && <div className="flex flex-wrap gap-2">{!durableActive && <Button variant="outline" disabled={working} onClick={() => reconcile({ resume: true })}>Retomar processamento</Button>}
        <Button variant="outline" onClick={() => { session.pause(); setStopOpen(true); }}>Interromper restante</Button></div>}
    </div>}
    {latest?.state === 'stopped' && <p role="status" className="rounded-xl border border-border bg-muted/30 p-3 text-sm">Conciliação interrompida após {number(latest.processed)} de {number(latest.total)} peças. Os efeitos aplicados, o CSV original e as evidências foram preservados. Você pode carregar um novo arquivo para gerar outra prévia.</p>}
    {preview && !open && <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border p-3 text-sm">
      <div role="status"><p>Prévia salva: {preview.file_name}. Nenhuma baixa desta prévia foi aplicada.</p>
        <p className="text-muted-foreground">{number(preview.declared_missing_quantity ?? preview.missing_count)} peças faltantes declaradas.</p></div>
      {canMutate && <Button variant="outline" onClick={() => { setOpen(true); setDeclared(false); }}>Revisar prévia</Button>}
    </div>}
    <div id={detailsId} hidden={!expanded} className="space-y-4 border-t border-border pt-4">
        <Button variant="outline" disabled={loading || working} onClick={() => reload(offset)} aria-label="Atualizar conciliação de embalagem"><RefreshCw className="mr-2 size-4" />Atualizar</Button>
    <p className="max-w-3xl text-sm text-muted-foreground">O relatório oficial lista somente as peças ainda não embaladas do lote completo. Ao aplicar um novo arquivo, as peças que continuam nele permanecem em reposição; as ausentes são concluídas e saem da fila ativa, inclusive as enviadas pela consulta. As demais recebem baixa externa até Embalagem. O histórico é preservado, sem duplicar solicitações existentes.</p>
    {data?.active ? <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
        <div><p className="font-semibold break-all">Arquivo vigente: {data.active.file_name}</p>
          <p className="text-xs text-muted-foreground">Carregado em {new Date(data.active.created_at).toLocaleString('pt-BR')} · mantido até nova conciliação; remoção somente com a exclusão do lote.</p></div>
        <Button variant="outline" size="sm" disabled={working} onClick={() => download(data.active.id)}><FileDown className="mr-2 size-4" />Baixar CSV original</Button>
      </div>
      <p role="status" className="rounded-xl border border-emerald-300 bg-emerald-50 p-3 text-sm text-emerald-950">Relatório oficial aplicado: {number(data.active.completion_count)} peças do complemento concluídas até Embalagem. Os {number(data.active.declared_missing_quantity ?? data.active.missing_count)} faltantes declarados no arquivo não receberam baixa por esta conciliação.</p>
      <Counts summary={data.active} />
    </div> : !loading && <p className="text-sm text-muted-foreground">Nenhum arquivo de faltantes foi confirmado para este lote.</p>}
    {preview && !open && <Counts summary={preview} />}
    {data?.history?.length > 0 && <details className="text-sm"><summary className="cursor-pointer font-medium">Histórico dos arquivos ({data.history.length})</summary>
      <ul className="mt-2 space-y-2">{data.history.map(item => <li key={item.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border p-3">
        <div><p className="break-all font-medium">{item.file_name}</p><p className="text-xs text-muted-foreground">{new Date(item.created_at).toLocaleString('pt-BR')} · {stateLabels[item.state] || item.state}{item.id === data.active?.id ? ' · Vigente' : item.state === 'completed' ? ' · Histórico preservado' : ''}</p></div>
        <Button variant="outline" size="sm" disabled={working} onClick={() => download(item.id)}>Baixar original</Button>
      </li>)}</ul>
    </details>}
    </div>
    <div id={rowsSectionId} hidden={!hasRows || (!expanded && !showOfficialRows)} className="space-y-2">
      {showOfficialRows && <p role="status" className="text-sm text-muted-foreground">Exibindo as peças do CSV vigente enquanto a consulta completa do lote é atualizada.</p>}
      {hasRows && <>
      <div className="flex flex-wrap items-center justify-between gap-2"><h3 className="text-sm font-semibold">{preview || applying ? 'Faltantes e pendências da conciliação em análise' : data?.latest?.state === 'stopped' ? `Faltantes da conciliação interrompida · ${data.latest.file_name}` : 'Faltantes do arquivo persistido'}</h3>
        {hasExpandableRows && <Button variant="outline" size="sm" disabled={loading || working} aria-expanded={rowsExpanded} aria-controls={rowsId} onClick={toggleRows}>{rowsExpanded ? 'Recolher faltantes' : 'Ver mais faltantes'}</Button>}
      </div>
      <div id={rowsId} aria-busy={loading} className="overflow-x-auto rounded-xl border border-border"><table className="w-full text-left text-sm">
        <thead className="bg-muted/50 text-xs text-muted-foreground"><tr><th className="p-3">Pedido / Rastreabilidade</th><th className="p-3">Peça</th><th className="p-3">Situação</th><th className="p-3">Reposição / Observação</th></tr></thead>
        <tbody>{visibleRows.map((row, index) => <tr key={`${row.source_row}:${row.piece_id || index}`} className="border-t border-border align-top">
          <td className="space-y-1 p-3"><p className="font-bold">{row.order_number || 'Pedido no LeoFlow não identificado'}</p>
            <p className="break-all text-xs">{isQuantityMatch(row) ? 'Peça vinculada ao grupo no LeoFlow: ' : 'Rastreabilidade no LeoFlow: '}<span className="font-mono">{row.piece_id && row.traceability_code ? row.traceability_code : 'Não identificada'}</span></p>
            {isQuantityMatch(row) && <p className="text-xs text-muted-foreground">Sem identificação física individual pelo código de barras.</p>}
            {row.source_identifier && (!row.piece_id || row.match_method === 'order_item' || isQuantityMatch(row) || row.source_identifier !== row.traceability_code) && <p className="break-all text-xs">Código no CSV: <span className="font-mono">{row.source_identifier}</span></p>}
            {row.source_machining && <p className="break-all text-xs">Item no CSV: <span className="font-mono">{row.source_machining || '—'}</span></p>}
            {row.source_quantity !== undefined && row.source_quantity !== null && <p className="text-xs text-muted-foreground">Quantidade declarada na linha do CSV: {number(row.source_quantity)}</p>}
            {isQuantityMatch(row) && row.source_unit && <p className="text-xs text-muted-foreground">Unidade alocada na linha: {number(row.source_unit)}/{number(row.source_quantity)}</p>}
            {isQuantityMatch(row) && Number.isSafeInteger(row.match_context?.group_population) && Number.isSafeInteger(row.match_context?.group_missing_requested) && row.match_context.group_population >= row.match_context.group_missing_requested && <p className="text-xs text-muted-foreground">Grupo: {number(row.match_context.group_population)} peças · {number(row.match_context.group_missing_requested)} faltantes · {number(row.match_context.group_population - row.match_context.group_missing_requested)} no complemento.</p>}
            <p className="text-xs text-muted-foreground">{matchLabel(row)} · linha {row.source_row}</p>
          </td>
          <td className="space-y-1 p-3">{row.piece_name ? <p>{row.piece_name}</p> : !row.source_description && <p>—</p>}
            {row.source_description && <p className="text-xs text-muted-foreground">Descrição no CSV: {row.source_description}</p>}
            {row.source_customer && <p className="text-xs text-muted-foreground">Cliente no CSV: {row.source_customer}</p>}
            {row.match_context?.customer_divergence && <p className="text-xs text-destructive">Cliente no PCP: {row.match_context.customer_divergence.pcp_customer || 'sem cliente'} · aguarda autorização de supervisor ou administrador</p>}
            {row.match_context?.customer_divergence_authorized && <p className="text-xs text-amber-800">Cliente no PCP: {row.match_context.pcp_customer || 'sem cliente'} · divergência autorizada por {row.match_context.authorized_by_name || 'responsável'}</p>}
          </td><td className="p-3">{row.match_method === 'order_scope' ? 'Faltante do pedido · associado por lote + pedido' : resultLabels[row.result] || row.result || 'Pendente'}</td>
          <td className="p-3">{[row.replacement_code, row.reason, row.match_context?.reason].filter(Boolean).join(' · ') || '—'}</td>
        </tr>)}</tbody>
      </table></div>
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground"><span>Exibindo {number(visibleRows.length ? offset + 1 : 0)}–{number(offset + visibleRows.length)} unidades ou pendências da conciliação{!rowsExpanded && hasExpandableRows ? ' · há mais resultados' : ''}</span>
        {rowsExpanded && <div className="flex gap-2"><Button variant="outline" size="sm" disabled={loading || working || offset === 0} onClick={() => reload(Math.max(0, offset - 100))}>Anterior</Button>
          <Button variant="outline" size="sm" disabled={loading || working || !data.has_more} onClick={() => reload(offset + 100)}>Próxima</Button></div>}</div>
      </>}
    </div>
    <Dialog open={open} onOpenChange={value => { if (!working) setOpen(value); }}>
      <DialogContent className="csv-reference-dialog">
        <DialogHeader className="csv-reference-header"><FileText aria-hidden="true" /><div><DialogTitle>Conciliar faltantes por CSV</DialogTitle><DialogDescription>Importe a lista de peças ainda não embaladas do lote completo.</DialogDescription></div><Button className="csv-reference-close" variant="ghost" disabled={working} aria-label="Fechar" onClick={() => setOpen(false)}><X aria-hidden="true" /></Button></DialogHeader>
        <div className="csv-reference-body">
          <div className="csv-reference-steps">
            <section className="csv-reference-step"><h3><span className="csv-reference-step-number">1</span>Selecionar arquivo</h3>
              <div className="csv-reference-upload-row">
                <label className={`csv-reference-dropzone ${draggingFile ? 'is-dragging' : ''}`} onDragOver={event => { event.preventDefault(); if (!working) setDraggingFile(true); }} onDragLeave={() => setDraggingFile(false)} onDrop={event => { event.preventDefault(); setDraggingFile(false); if (!working) void chooseFile({ target: { files: event.dataTransfer.files, value: '' } }); }}>
                  <Upload aria-hidden="true" /><span><strong>Selecione um arquivo CSV ou TSV</strong><small>Arraste e solte aqui ou clique para selecionar</small><small>Formatos aceitos: .csv, .tsv (até 2 MB)</small></span>
                  <Input className="sr-only" aria-label="CSV de peças ainda não embaladas" type="file" accept=".csv,.tsv,text/csv,text/tab-separated-values" disabled={working} onChange={chooseFile} />
                </label>
                {file && <div className="csv-reference-selected-file"><FileText aria-hidden="true" /><div><strong>{file.name}</strong><small>{number(Math.ceil(file.size / 1024))} KB · {number(parsed?.rows.length)} linhas</small></div><Button variant="ghost" aria-label="Remover arquivo selecionado" disabled={working} onClick={() => chooseFile({ target: { files: [], value: '' } })}><X aria-hidden="true" /></Button></div>}
              </div>
              {readingFile && <UploadProgress title="Lendo e validando o CSV" description={readingName} />}
            </section>
            <section className="csv-reference-step"><h3><span className="csv-reference-step-number">2</span>Reconhecimento e mapeamento de colunas</h3><p className="csv-reference-step-note">Revise se as colunas do arquivo foram identificadas corretamente.</p>
              <div className="csv-reference-primary-mapping">
                {['machining', 'quantity'].map(field => <label key={field} className="csv-reference-mapping-field"><span>{field === 'machining' ? 'Código da peça' : 'Quantidade'}{field === 'quantity' && <span className="text-destructive"> *</span>}</span>{field === 'machining' && <span className="sr-only">Item / código da peça na origem (opcional)</span>}<select aria-label={`Coluna: ${EXTERNAL_CSV_FIELDS[field]}`} disabled={working || !parsed} value={mapping?.[field] ?? -1} onChange={event => { setMapping(previous => ({ ...previous, [field]: Number(event.target.value) })); setProgress(null); setDraftDirty(true); }}><option value={-1}>Não informada</option>{parsed?.headers.map((header, index) => <option key={index} value={index}>{header}</option>)}</select></label>)}
                {['location', 'observation'].map(field => <label key={field} className="csv-reference-mapping-field"><span>{field === 'location' ? 'Localização' : 'Observação'} <em>(opcional)</em></span><select aria-label={`Coluna: ${field === 'location' ? 'Localização' : 'Observação'}`} disabled={working || !parsed} value={referenceMapping[field]} onChange={event => setReferenceMapping(previous => ({ ...previous, [field]: Number(event.target.value) }))}><option value={-1}>Não informada</option>{parsed?.headers.map((header, index) => <option key={index} value={index}>{header}</option>)}</select></label>)}
              </div>
              {parsed && <details className="csv-reference-extra-mapping"><summary>Conferir colunas do arquivo · lote, pedido e identificação{invalidRows.length > 0 ? ' · revisão necessária' : ' · reconhecidas automaticamente'}</summary><div className="csv-reference-extra-mapping-grid">{EXTERNAL_PACKAGING_MAPPING_FIELDS.filter(field => !['machining', 'quantity'].includes(field)).map(field => <label key={field} className="csv-reference-mapping-field"><span>{EXTERNAL_CSV_FIELDS[field]}{field === 'identifier' ? ' (opcional)' : ['description', 'customer'].includes(field) ? ' (obrigatório sem código de barras e Item)' : ' *'}</span><select aria-label={`Coluna: ${EXTERNAL_CSV_FIELDS[field]}`} disabled={working} value={mapping?.[field] ?? -1} onChange={event => { setMapping(previous => ({ ...previous, [field]: Number(event.target.value) })); setProgress(null); setDraftDirty(true); }}><option value={-1}>Não informada</option>{parsed.headers.map((header, index) => <option key={index} value={index}>{header}</option>)}</select></label>)}</div><p className="mt-2">{file.name} · {number(parsed.rows.length)} registros · {parsed.encoding} · {parsed.delimiter} · {number(rowSummary.quantity)} peças faltantes declaradas</p><p className="mt-1">Quantidade por linha: inteiro positivo. Limite total do arquivo: 20.000 peças.</p></details>}
              <details className="csv-reference-extra-mapping"><summary>Localização e observação na prévia do arquivo</summary><p className="mt-2">Estes campos mostram referências de cada linha nesta prévia. As colunas originais são preservadas no CSV; não alteram o cadastro, a localização operacional ou a associação das peças.</p>{parsed && <div className="mt-2 overflow-x-auto"><table className="w-full text-left"><thead><tr>{['Linha', 'Código na origem', 'Localização', 'Observação'].map(label => <th key={label} className="p-1">{label}</th>)}</tr></thead><tbody>{parsed.rows.slice(0, 5).map((row, index) => <tr key={index}><td className="p-1">{index + 2}</td><td className="p-1">{row[mapping?.machining] || row[mapping?.identifier] || 'Não informado'}</td><td className="p-1">{row[referenceMapping.location] || 'Não informada'}</td><td className="p-1">{row[referenceMapping.observation] || 'Não informada'}</td></tr>)}</tbody></table>{parsed.rows.length > 5 && <p className="mt-1">Primeiras 5 linhas. O arquivo original preserva todas as linhas.</p>}</div>}</details>
              {validatingRows && <p role="status" className="mt-2 text-xs text-muted-foreground">Conferindo as colunas e quantidades do CSV…</p>}
              {parsed?.rows.length === 0 && <p className="mt-2 text-xs font-medium text-amber-800 dark:text-amber-200">Este arquivo contém somente o cabeçalho: declara zero peças faltantes. Ao aplicar o relatório oficial, todas as peças deste lote serão consideradas no complemento para baixa até Embalagem.</p>}
              {invalidRows.length > 0 && <div role="alert" className="mt-3 rounded-xl border border-destructive/30 p-3 text-sm text-destructive"><p>{number(rowSummary.invalidCount)} linha(s) precisam de correção. Nenhuma baixa será confirmada.</p><ul className="mt-1 space-y-1">{invalidRows.slice(0, 5).map((row, index) => <li key={index}>{row.row_number ? `Linha ${row.row_number}: ` : ''}{row.errors.join(' ')}</li>)}</ul></div>}
            </section>
            <section className="csv-reference-step"><h3><span className="csv-reference-step-number">3</span>Declaração e processamento</h3>
              <label className="csv-reference-declaration"><Checkbox aria-label="Declaro que o CSV contém a lista completa de peças ainda não embaladas deste lote" disabled={working} checked={declared} onCheckedChange={checked => setDeclared(checked === true)} /><span>Este arquivo contém a lista completa de peças ainda não embaladas do lote {data?.lot_code}.<small>Ao confirmar, as peças ausentes do arquivo receberão baixa externa até Embalagem.</small></span></label>
              <div className="csv-reference-actions"><Button variant="outline" disabled={working || !file || !declared || invalidRows.length > 0 || !canMutate} onClick={() => reconcile({ previewOnly: true })}><Eye aria-hidden="true" />Gerar prévia sem aplicar</Button><Button disabled={working || !canMutate || !declared || (draftDirty || !preview ? !file || invalidRows.length > 0 : !preview.can_apply)} onClick={() => reconcile()}><Play aria-hidden="true" />Aplicar relatório oficial</Button></div>
              <details className="csv-reference-method"><summary>Como o sistema aplica este arquivo</summary><p>A aplicação abrange o lote inteiro, independente dos filtros da consulta. As peças presentes continuam em reposição; as ausentes são concluídas e saem da fila ativa. O histórico é preservado.</p><p>A conclusão é registrada como conciliação externa. Não gera leitura fictícia de coletor, produção de operador, pontuação ou OEE.</p><p>O código de barras é opcional. O sistema busca código de barras, Lote + pedido + Item e grupos com cliente, descrição e especificações correspondentes. Peças repetidas são conciliadas por quantidade. Quando o produto não tem um Item correspondente no PCP, lote + pedido existentes bastam para aceitar a linha do relatório oficial. O produto continua faltante no pedido com os dados do CSV, sem atribuir um código físico de componente. Lote diferente, pedido inexistente, quantidade inválida e conflitos de peças físicas exigem correção.</p></details>
            </section>
            {preview && <div className="space-y-3 rounded-xl border border-border p-3"><div className="flex flex-wrap items-center justify-between gap-2"><h3 className="font-semibold">Prévia salva · {preview.file_name}</h3><Button variant="outline" disabled={working || !canMutate} onClick={() => resolve(null)}>Recalcular arquivo salvo</Button></div><Counts summary={preview} compact />{preview.errors?.length > 0 && <div role="alert" className="space-y-1 text-sm text-destructive">{preview.errors.map((message, index) => <p key={index}>{message}</p>)}</div>}{!preview.can_apply && <p className="flex gap-2 text-sm text-destructive"><AlertTriangle className="size-4 shrink-0" />Há conflitos ou linhas inválidas. Revise as associações abaixo ou corrija os dados de origem e gere uma nova prévia.</p>}{preview.can_apply && <p className="text-sm">Ao clicar em <strong>Aplicar relatório oficial</strong>, o sistema confirma o lote {data?.lot_code} e processa as baixas do complemento e as reposições dos faltantes.</p>}</div>}
            {preview && canMutate && Number(preview.customer_divergence_count) > 0 && <ExternalPackagingCustomerDivergence importId={preview.id} sectorId={sectorId} count={Number(preview.customer_divergence_count)} disabled={working} onAuthorize={authorizeCustomerDivergence} />}
            {preview && canMutate && <ExternalPackagingResolution importId={preview.id} sectorId={sectorId} rows={data?.pending_rows} disabled={working} onResolve={resolve} />}
            {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
            {processing && <UploadProgress title={preparing ? 'Preparando a prévia do relatório' : applying ? 'Aplicando relatório oficial' : 'Validando e enviando relatório'} completed={applying && !preparing ? Number(applying.processed) : undefined} total={applying && !preparing ? Number(applying.total) : undefined} description={preparing ? 'A prévia será conferida antes de iniciar a aplicação. Mantenha esta consulta aberta até a confirmação.' : applying ? `${number(applying.processed)} de ${number(applying.total)} peças confirmadas. Aguarde a conclusão.` : 'Conferindo o lote, as associações e as reposições antes da baixa.'} />}
          </div>
          <aside className="csv-reference-aside" aria-label="Resumo e progresso do arquivo">
            <section><h3>Resumo do arquivo</h3><div className="csv-reference-file-summary"><FileText aria-hidden="true" /><div><strong>{file?.name || !draftDirty && latest?.file_name || 'Nenhum arquivo selecionado'}</strong><p>{file ? `${number(Math.ceil(file.size / 1024))} KB · ${number(parsed?.rows.length)} linhas` : !draftDirty && latest?.id ? 'Relatório salvo no servidor' : 'CSV ou TSV · até 2 MB'}</p><p>{!file && !draftDirty && latest?.created_at ? new Date(latest.created_at).toLocaleString('pt-BR') : `Lote ${data?.lot_code || '—'}`}</p></div></div></section>
            <section><h3>Progresso</h3><ol className="csv-reference-progress">{[
              ['Arquivo lido', Boolean(parsed || !file && !draftDirty && latest?.id), readingFile],
              ['Colunas conferidas', Boolean(parsed && !validatingRows && !invalidRows.length || !file && !draftDirty && ['preview', 'applying', 'completed'].includes(latest?.state)), validatingRows],
              ['Prévia geral', Boolean(preview && !draftDirty || !file && !draftDirty && ['applying', 'completed'].includes(latest?.state)), processing && !applying],
              ['Aplicação confirmada', !file && !draftDirty && latest?.state === 'completed', Boolean(applying)],
            ].map(([label, done, active]) => <li key={label} className={done ? 'is-done' : active ? 'is-active' : ''}><span className="csv-reference-progress-marker" aria-hidden="true">{done && <Check />}</span><span>{label}</span><strong>{done ? 'Concluído' : active ? 'Em processamento' : 'Pendente'}</strong></li>)}</ol></section>
            <section className="csv-reference-preview"><h3>Prévia da conciliação</h3><dl>{[
              ['metric-file', 'Peças no arquivo', parsed && !validatingRows ? rowSummary.quantity : !draftDirty ? latest?.declared_missing_quantity : undefined],
              ['metric-packaged', 'Peças já embaladas (no lote)', preview?.packaged_count],
              ['metric-completion', 'Peças a baixar até Embalagem', preview?.completion_count],
              ['metric-conflict', 'Conflitos de associação', preview?.conflict_count],
              ['metric-invalid', 'Linhas inválidas / não identificadas', preview?.invalid_count],
            ].map(([kind, label, value]) => <div key={kind} className={kind}><dt>{label}</dt><dd>{value === undefined || value === null ? '—' : number(value)}</dd></div>)}</dl>{!preview && <p className="csv-reference-method">Ao aplicar o relatório oficial, a prévia será gerada e validada antes de iniciar as baixas.</p>}</section>
          </aside>
        </div>
      </DialogContent>
    </Dialog>
    <Dialog open={stopOpen && Boolean(applying)} onOpenChange={value => { if (!working) setStopOpen(value); }}>
      <DialogContent className="max-w-xl">
        <DialogHeader><DialogTitle>Interromper restante da conciliação?</DialogTitle>
          <DialogDescription>Foram processadas {number(applying?.processed)} de {number(applying?.total)} peças do lote {data?.lot_code}. A interrupção impede o processamento das peças restantes.</DialogDescription></DialogHeader>
        <div className="space-y-3 text-sm">
          <p>As baixas, reposições e evidências já gravadas permanecem no sistema. Esta ação não desfaz os blocos aplicados.</p>
          <p>O CSV original e o histórico serão preservados. O arquivo vigente anterior continua vigente; você poderá carregar outro CSV e gerar uma nova prévia.</p>
          {working && <p role="status">Aguarde a conclusão do bloco em andamento. Nenhum novo bloco será iniciado.</p>}
          {error && <p role="alert" className="text-destructive">{error}</p>}
        </div>
        <DialogFooter className="gap-2"><Button variant="outline" disabled={working} onClick={() => setStopOpen(false)}>Voltar</Button>
          <Button disabled={working || !applying || !canMutate} onClick={stop}>Confirmar interrupção</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  </section>;
}

