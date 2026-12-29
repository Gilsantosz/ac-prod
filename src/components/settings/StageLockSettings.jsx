import { useEffect, useRef, useState } from 'react';
import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query';
import { Loader2, Lock, LockOpen, PackagePlus, RefreshCw, Search, ShieldCheck, Wrench } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { ReferenceMetric } from '@/components/design/ReferencePage';
import { useSectorWorkspace } from '@/components/sectors/SectorWorkspace';
import { listLotFlowModes, setLotFlowMode } from '@/lib/lotFlowModeService';
import { REWORK_KINDS } from '@/lib/pcpRework.mjs';
import './stageLockSettings.css';

const FILTERS = [['all', 'Todos os lotes'], ['open', 'Em produção'], ['livre', 'Sem trava']];
const n = value => Number(value || 0).toLocaleString('pt-BR');
const date = value => value ? new Date(value).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' }) : '';

function ReleaseDialog({ lot, busy, onCancel, onConfirm }) {
  const [reason, setReason] = useState('');
  const valid = reason.trim().length >= 5;
  return <Dialog open onOpenChange={open => { if (!open && !busy) onCancel(); }}>
    <DialogContent className="leoflow-design-dialog stage-lock-dialog">
      <DialogHeader>
        <DialogTitle>Coletar o lote {lot.lot} sem a trava?</DialogTitle>
        <DialogDescription>Vale para todas as {n(lot.pieces)} peças do lote, em todos os postos, a partir de agora.</DialogDescription>
      </DialogHeader>
      <ul className="stage-lock-effects">
        <li><LockOpen aria-hidden="true" /><span><strong>Na Embalagem</strong> a leitura é aceita e dá baixa sozinha nas etapas anteriores que faltarem.</span></li>
        <li><LockOpen aria-hidden="true" /><span><strong>Nos outros postos</strong> a leitura é aceita, e as etapas puladas continuam pendentes até a Embalagem.</span></li>
        <li><ShieldCheck aria-hidden="true" /><span>A baixa automática não conta como produção do Corte, do Bordo ou da Furação.</span></li>
      </ul>
      <form id="stage-lock-form" onSubmit={event => { event.preventDefault(); if (valid && !busy) onConfirm(reason.trim()); }}>
        <label className="stage-lock-reason"><span>Motivo da liberação</span>
          <textarea rows={3} maxLength={500} value={reason} onChange={event => setReason(event.target.value)} disabled={busy} autoFocus
            placeholder="Ex.: peças conferidas na bancada, leitor do Bordo parado" />
          <small>Fica registrado com seu nome nos Logs do sistema.</small></label>
      </form>
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onCancel} disabled={busy}>Cancelar</Button>
        <Button type="submit" form="stage-lock-form" disabled={!valid || busy}>{busy && <Loader2 className="mr-2 size-4 animate-spin" />}Liberar o lote {lot.lot}</Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>;
}

function LotRow({ lot, busy, onRequire, onRelease }) {
  const kind = REWORK_KINDS[lot.kind], Icon = lot.kind === 'complemento' ? PackagePlus : Wrench;
  const free = lot.mode === 'livre', percent = Math.max(0, Math.min(100, Number(lot.progress) || 0));
  return <li className="stage-lock-lot" data-mode={lot.mode}>
    <div className="stage-lock-lot-name">
      <strong>Lote {lot.lot}</strong>
      <span>{kind && <em data-kind={lot.kind}><Icon aria-hidden="true" />{kind.short}{lot.original_lot ? ` do lote ${lot.original_lot}` : ''}</em>}{lot.closed && <em>Encerrado</em>}{!kind && !lot.closed && <small>Importado em {date(lot.imported_at)}</small>}</span>
    </div>
    <div className="stage-lock-progress"><span><b>{n(lot.completed)}</b> de {n(lot.pieces)} peças</span><i role="meter" aria-label={`Produção do lote ${lot.lot}`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(percent)}><u style={{ width: `${percent}%` }} /></i></div>
    <div className="stage-lock-choice" role="group" aria-label={`Coleta do lote ${lot.lot}`}>
      <button type="button" aria-pressed={!free} disabled={busy} onClick={() => free && onRequire(lot)}><Lock aria-hidden="true" /><span>Etapas obrigatórias<small>{lot.default_mode === 'obrigatorio' ? 'padrão' : ''}</small></span></button>
      <button type="button" aria-pressed={free} disabled={busy} onClick={() => !free && onRelease(lot)}>{busy ? <Loader2 className="animate-spin" aria-hidden="true" /> : <LockOpen aria-hidden="true" />}<span>Sem trava<small>{lot.default_mode === 'livre' ? 'padrão' : ''}</small></span></button>
    </div>
    {(lot.reason || lot.updated_by) && <p className="stage-lock-history">{lot.reason ? `“${lot.reason}”` : 'Alterado'}{lot.updated_by ? ` — ${lot.updated_by}` : ''}{lot.updated_at ? `, ${date(lot.updated_at)}` : ''}</p>}
  </li>;
}

/** Configurações > Trava das etapas: por padrão todo lote exige as etapas; aqui um lote pode ser liberado. */
export default function StageLockSettings() {
  const sectorId = useSectorWorkspace()?.context?.id || 'legacy';
  const queryClient = useQueryClient();
  const [term, setTerm] = useState(''), [search, setSearch] = useState(''), [filter, setFilter] = useState('all');
  const [asking, setAsking] = useState(null), [saving, setSaving] = useState(null);
  const lock = useRef(false);
  useEffect(() => { const timer = setTimeout(() => setSearch(term.trim()), 300); return () => clearTimeout(timer); }, [term]);
  const query = useQuery({ queryKey: ['lot-flow-modes', sectorId, search, filter], queryFn: ({ signal }) => listLotFlowModes({ search, filter }, signal), placeholderData: keepPreviousData });
  const data = query.data, lots = data?.lots || [];
  const save = async (lot, mode, reason) => {
    if (lock.current) return;
    lock.current = true; setSaving(lot.batch_id);
    try {
      await setLotFlowMode(lot.batch_id, mode, reason);
      await queryClient.invalidateQueries({ queryKey: ['lot-flow-modes', sectorId] });
      setAsking(null);
      toast.success(mode === 'livre' ? `Lote ${lot.lot} liberado para coleta sem trava.` : `Lote ${lot.lot} voltou a exigir todas as etapas.`);
    } catch (error) { toast.error(error.message); }
    finally { lock.current = false; setSaving(null); }
  };
  return <div className="stage-lock">
    <section className="stage-lock-intro" aria-label="Como funciona">
      <span><Lock aria-hidden="true" /></span>
      <div><h2>Trava das etapas de produção</h2>
        <p>Por padrão, uma peça só é coletada quando as etapas anteriores já foram feitas. Aqui você libera um lote específico para ser coletado sem essa exigência. Assistência técnica e complemento já entram liberados.</p></div>
    </section>
    <div className="lf-reference-metrics stage-lock-metrics">
      <ReferenceMetric label="Lotes no sistema" value={data ? n(data.total) : '—'} icon={Lock} caption="Neste setor" />
      <ReferenceMetric label="Sem trava agora" value={data ? n(data.released) : '—'} icon={LockOpen} tone="amber" caption="Lotes ainda em produção" />
      <ReferenceMetric label="Assistências e complementos" value={data ? n(data.rework) : '—'} icon={Wrench} tone="violet" caption="Em produção" />
    </div>
    <div className="stage-lock-tools">
      <label className="stage-lock-search"><Search aria-hidden="true" /><input type="search" aria-label="Buscar lote" placeholder="Número do lote" value={term} onChange={event => setTerm(event.target.value)} /></label>
      <div className="stage-lock-filters" role="group" aria-label="Filtrar lotes">{FILTERS.map(([value, label]) => <button key={value} type="button" aria-pressed={filter === value} onClick={() => setFilter(value)}>{label}</button>)}</div>
      <Button type="button" variant="outline" size="sm" onClick={() => query.refetch()} disabled={query.isFetching}><RefreshCw className={`mr-2 size-4 ${query.isFetching ? 'animate-spin' : ''}`} />Atualizar</Button>
    </div>
    {query.error ? <div role="alert" className="stage-lock-empty"><strong>Não foi possível carregar os lotes</strong><span>{query.error.message}</span><Button type="button" variant="outline" onClick={() => query.refetch()}>Tentar de novo</Button></div>
      : query.isPending ? <ul className="stage-lock-list" aria-busy="true" aria-label="Carregando lotes">{[0, 1, 2, 3].map(index => <li key={index} className="stage-lock-lot stage-lock-skeleton" />)}</ul>
        : !lots.length ? <div role="status" className="stage-lock-empty"><strong>{search ? `Nenhum lote com “${search}”` : filter === 'livre' ? 'Nenhum lote sem trava' : 'Nenhum lote importado'}</strong><span>{search ? 'Confira o número do lote ou mude o filtro.' : filter === 'livre' ? 'Todos os lotes seguem as etapas obrigatórias.' : 'Os lotes aparecem aqui depois da importação no PCP.'}</span></div>
          : <ul className="stage-lock-list" aria-label="Lotes">{lots.map(lot => <LotRow key={lot.batch_id} lot={lot} busy={saving === lot.batch_id} onRelease={setAsking} onRequire={value => save(value, 'obrigatorio', null)} />)}</ul>}
    {lots.length > 0 && !search && filter === 'all' && data.total > lots.length && <p className="stage-lock-note">Mostrando os {n(lots.length)} lotes mais recentes de {n(data.total)}. Busque pelo número para achar os outros.</p>}
    {asking && <ReleaseDialog lot={asking} busy={saving === asking.batch_id} onCancel={() => setAsking(null)} onConfirm={reason => save(asking, 'livre', reason)} />}
  </div>;
}
