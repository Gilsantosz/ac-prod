import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { CheckCheck, RefreshCw } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { adminBatchCompletionScope, assertAdminBatchCompletionScope, confirmAdminBatchCompletion, getAdminBatchCompletion, previewAdminBatchCompletion } from '@/lib/adminBatchCompletionService';
import { getAdminBatchCompletionSession } from '@/lib/adminBatchCompletionSession';

const counts = [
  ['total_roots', 'Peças originais'], ['total_pieces', 'Peças e reposições'], ['pending_steps', 'Etapas pendentes'],
  ['pending_replacements', 'Reposições em aberto'], ['blocked_pieces', 'Peças bloqueadas'],
  ['rework_pieces', 'Peças em retrabalho'], ['open_nonconformities', 'Não conformidades abertas'],
];
export default function AdminBatchCompletionControl({ user, context, batch, onCompleted, actionLabel = 'Encerrar produção' }) {
  const actor = useRef(user); actor.current = user;
  const getActor = useCallback(() => actor.current, []);
  if (user?.role !== 'admin' || user.active === false) return null;
  return <AdminBatchCompletionAdmin user={user} context={context} batch={batch} onCompleted={onCompleted} getActor={getActor} actionLabel={actionLabel} />;
}
function AdminBatchCompletionAdmin({ user, context, batch, onCompleted, getActor, actionLabel }) {
  const queryClient = useQueryClient();
  const scope = useMemo(() => adminBatchCompletionScope(user, context, getActor), [user, context, getActor]);
  const session = useMemo(() => getAdminBatchCompletionSession(scope, batch.id), [scope.accountId, scope.sectorId, scope.generation, scope.actorKey, batch.id]);
  const state = useSyncExternalStore(session.subscribe, session.getSnapshot);
  const [open, setOpen] = useState(false), [preview, setPreview] = useState(null);
  const [loading, setLoading] = useState(false), [error, setError] = useState('');
  const [reason, setReason] = useState(''), [confirmation, setConfirmation] = useState('');
  const identity = JSON.stringify([scope.accountId, scope.sectorId, scope.generation, scope.actorKey, batch.id]);
  const current = useRef(identity); current.current = identity;
  const mounted = useRef(true), inFlight = useRef(false), previewRequest = useRef(0);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; previewRequest.current++; }; }, []);
  useEffect(() => { setOpen(false); setPreview(null); setLoading(false); setError(''); setReason(''); setConfirmation(''); inFlight.current = false; }, [identity]);
  const live = () => { if (!mounted.current || current.current !== identity) return false; try { assertAdminBatchCompletionScope(scope); return true; } catch { return false; } };
  const completed = async job => { if (live()) await onCompleted?.(job); };
  async function loadPreview() {
    if (inFlight.current) return;
    const request = ++previewRequest.current;
    inFlight.current = true;
    setLoading(true); setError('');
    try {
      const result = await previewAdminBatchCompletion(batch.id, scope);
      if (live() && request === previewRequest.current) { setPreview(result); setReason(''); setConfirmation(''); }
    } catch (failure) { if (live() && request === previewRequest.current) setError(failure.message); }
    finally { if (mounted.current && current.current === identity && request === previewRequest.current) { inFlight.current = false; setLoading(false); } }
  }
  // The saved state is read without waiting for the batch lock the server
  // worker holds; a closure in progress is followed (read-only) at once.
  async function openSaved() {
    if (inFlight.current) return;
    const request = ++previewRequest.current;
    inFlight.current = true; setLoading(true); setError('');
    let saved = null;
    try { saved = await getAdminBatchCompletion(batch.id, scope); } catch { saved = null; }
    if (!live() || request !== previewRequest.current) return;
    inFlight.current = false; setLoading(false);
    if (saved?.state === 'applying' && saved.summary.can_resume === true) {
      setPreview(saved);
      try { void session.watch(saved, scope, queryClient, completed); } catch (failure) { setError(failure.message); }
      return;
    }
    void loadPreview();
  }
  function openDetails() {
    setOpen(true);
    if (!state.job) void openSaved();
    else if (state.job.state === 'applying' && ['error', 'paused'].includes(state.status) && !inFlight.current) {
      try { void session.watch(state.job, scope, queryClient, completed); } catch { /* the saved state stays visible */ }
    }
  }
  async function confirm(event) {
    event.preventDefault();
    if (inFlight.current || !preview || !canConfirm) return;
    inFlight.current = true; setLoading(true); setError('');
    try {
      const accepted = await confirmAdminBatchCompletion(preview, reason, confirmation, scope);
      if (!live()) return;
      setPreview(accepted);
      if (accepted.state === 'applying') void session.start(accepted, scope, queryClient, completed);
      else if (accepted.state === 'completed') await session.resume(accepted, scope, queryClient, completed);
      else throw new Error('O servidor não autorizou iniciar este encerramento. Atualize a prévia.');
    } catch (failure) { if (live()) setError(failure.message); }
    finally { if (mounted.current && current.current === identity) { inFlight.current = false; setLoading(false); } }
  }
  async function resume(job) {
    if (inFlight.current) return;
    inFlight.current = true; setLoading(true); setError('');
    try { await session.resume(job, scope, queryClient, completed); }
    catch (failure) { if (live()) setError(failure.message); }
    finally { if (mounted.current && current.current === identity) { inFlight.current = false; setLoading(false); } }
  }
  async function stop(job) {
    if (inFlight.current) return;
    inFlight.current = true; setLoading(true); setError('');
    try { await session.stop(job, scope); }
    catch (failure) { if (live()) setError(failure.message); }
    finally { if (mounted.current && current.current === identity) { inFlight.current = false; setLoading(false); } }
  }
  const job = state.job || preview;
  const confirmedBatch = job?.batch || batch;
  const administrativeClosed = Boolean(confirmedBatch.production_closed_at || job?.state === 'completed');
  const closed = administrativeClosed || confirmedBatch.production_archived === true;
  const watching = state.status === 'watching';
  const running = state.status === 'running' || watching;
  const resumable = job?.state === 'applying' && job.summary.can_resume === true && !running;
  const stoppable = job?.state === 'applying' && job.summary.can_resume === true && (watching || !running);
  const canConfirm = !closed && preview?.state === 'preview' && preview.summary.can_apply === true
    && reason.trim().length >= 10 && reason.trim().length <= 2000 && confirmation === preview.confirmation_text;
  return <>
    <Button size="sm" variant="outline" onClick={openDetails} aria-label={`${administrativeClosed ? 'Ver encerramento' : closed ? 'Ver conclusão' : actionLabel} do lote ${batch.general_lot_code || batch.file_name}`}>
      {running ? <RefreshCw className="mr-1.5 h-4 w-4 animate-spin" /> : <CheckCheck className="mr-1.5 h-4 w-4" />}
      {administrativeClosed ? 'Produção encerrada' : closed ? 'Produção concluída' : running ? 'Acompanhar encerramento' : actionLabel}
    </Button>
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{administrativeClosed ? 'Produção encerrada' : closed ? 'Produção concluída' : 'Encerrar produção'} · lote {batch.general_lot_code || batch.file_name}</DialogTitle>
          <DialogDescription>{closed ? 'O lote e seus detalhes permanecem disponíveis no Histórico PCP.' : 'Confirme a conclusão administrativa de todas as etapas restantes e das reposições deste lote. O lote encerrado permanece no Histórico PCP.'}</DialogDescription>
        </DialogHeader>
        {!closed && <p className="text-xs text-muted-foreground">Esta confirmação fica registrada com seu usuário e motivo. Ela não cria coleta de operador, pontuação ou OEE.</p>}
        {closed && <p role="status" className="rounded-xl border border-green-500/30 p-4 text-sm">{administrativeClosed ? 'Produção encerrada. O lote e o registro da confirmação permanecem disponíveis no Histórico PCP.' : 'A produção deste lote já está concluída. Não é necessário um encerramento administrativo.'}{(job?.batch.production_closed_reason || batch.production_closed_reason) && <span className="mt-2 block">Motivo registrado: {job?.batch.production_closed_reason || batch.production_closed_reason}</span>}</p>}
        {loading && <p role="status" className="text-sm">Consultando o estado confirmado do lote…</p>}
        {(error || state.error) && <p role="alert" className="text-sm text-destructive">{error || state.error}</p>}
        {state.offline && <p role="status" className="text-sm text-muted-foreground">Sem resposta do servidor agora. O encerramento continua lá; esta tela volta a mostrar o progresso assim que a conexão responder.</p>}
        {job?.state === 'applying' && job.summary.verify_pending === true && <p role="status" className="text-sm text-muted-foreground">Conferindo no servidor se o lote continua igual à prévia. Nenhuma peça é alterada antes dessa conferência; em lotes grandes ela leva cerca de 1 minuto.</p>}
        {job?.state === 'applying' && typeof job.summary.worker_error === 'string' && <p role="status" className="text-sm text-amber-700">O servidor encontrou um problema neste trecho e tenta de novo sozinho em instantes: {job.summary.worker_error}</p>}
        {state.retrying && <p role="status" className="text-sm text-muted-foreground">O servidor está ocupado. Conferindo o progresso salvo antes de continuar…</p>}
        {job && <>
          <dl className="grid grid-cols-2 gap-3 rounded-xl border p-4 text-sm">
            {counts.filter(([key]) => Number.isSafeInteger(job.summary[key])).map(([key, label]) => <div key={key}><dt className="text-xs text-muted-foreground">{label}{job.state !== 'preview' && !key.startsWith('total_') ? ' na prévia' : ''}</dt><dd className="font-semibold">{job.summary[key].toLocaleString('pt-BR')}</dd></div>)}
          </dl>
          {Array.isArray(job.summary.errors) && job.summary.errors.length > 0 && <div role="alert" className="space-y-1 text-sm text-destructive">{job.summary.errors.map((message, index) => <p key={index}>{message}</p>)}</div>}
          {(running || ['paused', 'error'].includes(state.status) || job.state === 'applying') && <div role="status" className="space-y-2 rounded-xl border p-4 text-sm">
            <p>{job.processed.toLocaleString('pt-BR')} de {job.total.toLocaleString('pt-BR')} peças confirmadas.</p>
            <p className="text-xs text-muted-foreground">{job.state === 'applying' ? 'O encerramento continua no servidor, mesmo que você feche esta janela ou o sistema. Os números atualizam sozinhos.' : 'Os blocos confirmados foram preservados. Consulte o estado salvo para continuar.'}</p>
          </div>}
          {job.state === 'stopped' && <p role="status" className="text-sm">Encerramento interrompido. Os blocos já confirmados foram preservados; gere uma nova prévia para continuar.</p>}
          {state.refreshing && <p role="status" className="text-xs text-muted-foreground">Atualizando indicadores e Histórico…</p>}
          {state.refreshFailed && <p role="alert" className="text-sm text-amber-700">O encerramento foi confirmado, mas os indicadores precisam ser atualizados. Use Atualizar histórico.</p>}
          {!closed && preview?.state === 'preview' && !state.job && <form onSubmit={confirm} className="space-y-4">
            <div className="space-y-2"><Label htmlFor={`batch-reason-${batch.id}`}>Motivo do encerramento</Label><Input id={`batch-reason-${batch.id}`} value={reason} maxLength={2000} onChange={event => setReason(event.target.value)} disabled={loading} placeholder="Descreva a conferência realizada" /><p className="text-xs text-muted-foreground">De 10 a 2.000 caracteres.</p></div>
            <div className="space-y-2"><Label htmlFor={`batch-confirm-${batch.id}`}>Digite {preview.confirmation_text}</Label><Input id={`batch-confirm-${batch.id}`} value={confirmation} onChange={event => setConfirmation(event.target.value)} disabled={loading} autoComplete="off" /></div>
            <Button type="submit" disabled={!canConfirm || loading}>Confirmar encerramento do lote</Button>
          </form>}
        </>}
        <DialogFooter className="flex-wrap gap-2">
          <Button variant="outline" onClick={() => setOpen(false)}>{running ? 'Fechar e continuar em segundo plano' : 'Fechar'}</Button>
          {running && !watching && <Button variant="outline" onClick={() => session.pause()}>Pausar após o bloco atual</Button>}
          {stoppable && <Button variant="outline" onClick={() => stop(job)} disabled={loading}>Interromper encerramento</Button>}
          {resumable && <Button onClick={() => resume(job)} disabled={loading}>Consultar e retomar encerramento</Button>}
          {!running && !resumable && !closed && job && <Button onClick={() => { session.reset(); setPreview(null); void loadPreview(); }} disabled={loading}>{job.state === 'stopped' ? 'Gerar nova prévia' : 'Atualizar prévia'}</Button>}
          {!job && !loading && <Button onClick={loadPreview}>Consultar prévia</Button>}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  </>;
}
