import { useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, Boxes, CheckCircle2, ChevronRight, ClipboardCheck, FileDown, Loader2, PackageCheck, RefreshCw, RotateCcw, Search, Share2, Truck } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { ReferenceMetric, ReferencePage, ReferencePageHeader } from '@/components/design/ReferencePage';
import { useSectorWorkspace } from '@/components/sectors/SectorWorkspace';
import CompleteLoadDialog from '@/components/loading/CompleteLoadDialog';
import ReopenLoadDialog from '@/components/loading/ReopenLoadDialog';
import ShareReportDialog from '@/components/loading/ShareReportDialog';
import { completeLoad, getBatchLoads, getLoadReport, getPackedReport, listLoadLots, loadState, loadTitle, reopenLoad } from '@/lib/packagingLoadService';
import { REWORK_KINDS } from '@/lib/pcpRework.mjs';
import { shareFiles } from '@/lib/shareFile';
import '@/components/loading/packagingLoads.css';

const n = value => Number(value || 0).toLocaleString('pt-BR');
const dateTime = value => value ? new Date(value).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' }) : '';
const percent = (part, total) => total > 0 ? Math.min(100, Math.floor(part * 100 / total)) : 0;
const plural = (count, one, many) => `${n(count)} ${Number(count) === 1 ? one : many}`;

function LotList({ query, selected, onSelect, term, onTerm }) {
  const lots = query.data || [];
  return <section className="loads-lots" aria-label="Lotes">
    <label className="loads-search"><Search aria-hidden="true" /><input type="search" value={term} onChange={event => onTerm(event.target.value)} aria-label="Buscar lote, carga ou pedido" placeholder="Lote, carga ou pedido" /></label>
    {query.error ? <div role="alert" className="loads-empty"><strong>Lotes indisponíveis</strong><span>{query.error.message}</span><Button size="sm" variant="outline" onClick={() => query.refetch()}>Tentar de novo</Button></div>
      : query.isPending ? <ul aria-busy="true" aria-label="Carregando lotes">{[0, 1, 2, 3, 4].map(index => <li key={index} className="loads-skeleton" />)}</ul>
        : !lots.length ? <div role="status" className="loads-empty"><strong>Nada encontrado</strong><span>{term ? 'Digite o número completo da carga ou do pedido, ou parte do lote.' : 'Os lotes importados no PCP aparecem aqui.'}</span></div>
          : <ul>{lots.map(lot => {
            const total = lot.loads || 1, done = lot.loads_completed, kind = REWORK_KINDS[lot.kind];
            return <li key={lot.batch_id}><button type="button" aria-pressed={selected === lot.batch_id} onClick={() => onSelect(lot.batch_id)}>
              <span className="loads-lot-code"><strong>{lot.lot}</strong>{kind && <em data-kind={lot.kind}>{kind.short}</em>}{lot.closed && <em>Encerrado</em>}</span>
              <small>{plural(lot.pieces, 'peça', 'peças')} · {lot.loads ? plural(lot.loads, 'carga', 'cargas') : 'sem carga vinculada'}</small>
              {done > 0 && <span className="loads-lot-done"><CheckCircle2 aria-hidden="true" />{n(done)} de {n(Math.max(total, done))} com carregamento</span>}
              <ChevronRight aria-hidden="true" />
            </button></li>;
          })}</ul>}
  </section>;
}

function PdfButton({ busy, busyKey, icon: Icon = FileDown, children, disabled = false, ...props }) {
  return <Button type="button" variant="outline" disabled={Boolean(busy) || disabled} {...props}>
    {busy === busyKey ? <Loader2 className="size-4 animate-spin" /> : <Icon className="size-4" />}{children}</Button>;
}

/** Baixar e compartilhar o mesmo relatório, lado a lado. `onPdf(true)` compartilha sem baixar. */
function ReportButtons({ name, busyKey, icon, onPdf, ...props }) {
  return <div className="load-report" role="group" aria-label={name}>
    <PdfButton busyKey={busyKey} icon={icon} onClick={() => onPdf(false)} {...props}>{name}</PdfButton>
    <PdfButton busyKey={`share:${busyKey}`} icon={Share2} onClick={() => onPdf(true)} aria-label={`Compartilhar ${name.toLowerCase()}`} {...props}>Compartilhar</PdfButton>
  </div>;
}

function LoadCard({ load, single, data, busy, onComplete, onPdf, onPacked, onReopen }) {
  const state = loadState(load), waiting = load.pieces - load.loaded, canComplete = data.can_complete && (load.ready > 0 || load.produced > 0);
  const shown = Math.max(load.packed, load.loaded);
  return <article className="load-card" data-state={state.key} aria-label={loadTitle(load.load_code, single)}>
    <header><div><h3>{loadTitle(load.load_code, single)}</h3><p>{plural(load.orders, 'pedido', 'pedidos')} · {plural(load.customers, 'cliente', 'clientes')} · {Number(load.area_m2 || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} m²</p></div>
      <span className="load-state">{state.key === 'done' ? <CheckCircle2 aria-hidden="true" /> : <i aria-hidden="true" />}{state.label}</span></header>
    <div className="load-progress">
      <div role="meter" aria-label="Peças embaladas" aria-valuemin={0} aria-valuemax={load.pieces} aria-valuenow={shown}><u style={{ width: `${percent(shown, load.pieces)}%` }} /><b style={{ width: `${percent(load.loaded, load.pieces)}%` }} /></div>
      <dl><div data-tone="loaded"><dt>Carregadas</dt><dd>{n(load.loaded)}</dd></div><div data-tone="packed"><dt>Embaladas, na doca</dt><dd>{n(load.ready)}</dd></div><div><dt>Faltam embalar</dt><dd>{n(state.missing)}</dd></div><div><dt>Total</dt><dd>{n(load.pieces)}</dd></div></dl>
    </div>
    {(waiting > 0 || load.packed > 0) && <div className="load-actions">
      {waiting > 0 && data.can_complete && <Button type="button" onClick={() => onComplete(load)} disabled={Boolean(busy) || !canComplete}><Truck className="size-4" />Concluir carregamento</Button>}
      <ReportButtons name="Relatório de embalagem" busy={busy} busyKey={`packed:${load.load_code || ''}`} icon={ClipboardCheck} disabled={!load.packed} onPdf={share => onPacked({ loadCode: load.load_code, share })} />
      {waiting > 0 && <PdfButton busy={busy} busyKey={`pdf:${load.load_code || ''}`} variant="ghost" onClick={() => onPdf({ loadCode: load.load_code })}>Prévia do carregamento</PdfButton>}
      {!load.packed && <small>{data.can_complete && !canComplete ? 'O carregamento e o relatório de embalagem liberam' : 'O relatório de embalagem libera'} quando a primeira peça for embalada.</small>}
    </div>}
    {load.trips.length > 0 && <ul className="load-trips" aria-label="Viagens">{load.trips.map(trip => <li key={trip.id} data-status={trip.status}>
      <div><strong>{trip.trip}ª viagem{trip.status === 'reaberto' ? ' · reaberta' : ''}</strong>
        <small>{dateTime(trip.completed_at)}{trip.completed_by ? ` · ${trip.completed_by}` : ''}</small>
        <small>{plural(trip.loaded, 'peça', 'peças')}{trip.missing > 0 && `, ${n(trip.missing)} faltando`}{trip.plate && ` · placa ${trip.plate}`}{trip.volumes && ` · ${plural(trip.volumes, 'volume', 'volumes')}`}</small>
        {trip.reopened_reason && <small>Motivo: {trip.reopened_reason}</small>}</div>
      <div><ReportButtons name="Relatório de carregamento" busy={busy} busyKey={`pdf:${trip.id}`} size="sm" variant={trip.status === 'concluido' ? 'default' : 'outline'} onPdf={share => onPdf({ shipmentId: trip.id, share })} />
        {data.can_reopen && trip.status === 'concluido' && <Button type="button" size="sm" variant="ghost" onClick={() => onReopen(load, trip)} disabled={Boolean(busy)}><RotateCcw className="size-4" />Reabrir</Button>}</div>
    </li>)}</ul>}
  </article>;
}

/** Carregamento: fecha cada carga com o que foi embalado e emite o relatório em PDF. */
export default function PackagingLoads() {
  const sector = useSectorWorkspace()?.context;
  const sectorId = sector?.id || 'legacy';
  const queryClient = useQueryClient();
  const [params, setParams] = useSearchParams();
  const [term, setTerm] = useState(params.get('busca') || ''), [search, setSearch] = useState(term.trim());
  const [completing, setCompleting] = useState(null), [reopening, setReopening] = useState(null), [sharing, setSharing] = useState(null), [busy, setBusy] = useState(null), [failure, setFailure] = useState('');
  const running = useRef(false), detail = useRef(null);
  const selected = params.get('lote');
  useEffect(() => { const timer = setTimeout(() => setSearch(term.trim()), 300); return () => clearTimeout(timer); }, [term]);
  const lots = useQuery({ queryKey: ['packaging-load-lots', sectorId, search], queryFn: ({ signal }) => listLoadLots(search, signal), placeholderData: keepPreviousData });
  const loads = useQuery({ queryKey: ['packaging-loads', sectorId, selected], queryFn: ({ signal }) => getBatchLoads(selected, signal), enabled: Boolean(selected), refetchInterval: 60_000 });
  const data = loads.data, list = data?.loads || [], single = list.length === 1;
  // Deixa o gerador de PDF carregado: o envio direto só abre se o arquivo ficar pronto em até 5 segundos do toque.
  const ready = Boolean(list.length);
  useEffect(() => {
    if (!ready) return undefined;
    const timer = setTimeout(() => { void Promise.all([import('@/lib/exportPackagingPacked'), import('@/lib/exportPackagingLoad'), import('jspdf')]).catch(() => { /* O botão tenta de novo. */ }); }, 1200);
    return () => clearTimeout(timer);
  }, [ready]);
  const select = batchId => {
    setParams(current => { const next = new URLSearchParams(current); if (batchId) next.set('lote', batchId); else next.delete('lote'); return next; }, { replace: !batchId });
    if (batchId) requestAnimationFrame(() => { if (window.matchMedia?.('(max-width: 900px)')?.matches) detail.current?.scrollIntoView({ block: 'start' }); });
  };
  const refresh = () => Promise.all([queryClient.invalidateQueries({ queryKey: ['packaging-loads', sectorId] }), queryClient.invalidateQueries({ queryKey: ['packaging-load-lots', sectorId] })]);
  // Um clique duplo nunca conclui a carga duas vezes; o banco também recusa.
  const run = async (key, task) => {
    if (running.current) return;
    running.current = true; setBusy(key); setFailure('');
    try { await task(); } catch (error) { setFailure(error.message); toast.error(error.message); }
    finally { running.current = false; setBusy(null); }
  };
  const loadFile = async report => (await import('@/lib/exportPackagingLoad')).packagingLoadFile(report, { sector });
  // Fora do `run`: alguns aparelhos nunca avisam que a lista de aplicativos fechou, e isso travaria os botões.
  const share = async (pdf, images) => {
    try { pdf.assertCurrent(); } catch (reason) { setSharing(null); toast.error(reason.message); return; }
    const { outcome, detail } = await shareFiles(images || [pdf.file], pdf.title);
    if (['expired', 'refused', 'unsupported'].includes(outcome)) { setSharing({ pdf, outcome: images ? 'refused' : outcome, detail, imagesRefused: Boolean(images) }); return; }
    setSharing(null);
    if (outcome === 'shared') toast.success('Relatório entregue ao aplicativo escolhido.');
  };
  const deliver = async (key, toApp, make, done) => {
    let pdf = null;
    await run(`${toApp ? 'share:' : ''}${key}`, async () => { pdf = await make(); if (!toApp) { pdf.download(); done?.(pdf); } });
    if (pdf && toApp) await share(pdf);
  };
  const pdf = ({ loadCode = null, shipmentId = null, share: toApp = false }) => deliver(`pdf:${shipmentId || loadCode || ''}`, toApp,
    async () => loadFile(await getLoadReport({ batchId: selected, loadCode, shipmentId })));
  const packed = ({ loadCode = null, wholeLot = false, share: toApp = false }) => deliver(`packed:${wholeLot ? '*' : loadCode || ''}`, toApp,
    async () => {
      const report = await getPackedReport({ batchId: selected, loadCode, wholeLot });
      return (await import('@/lib/exportPackagingPacked')).packagingPackedFile(report, { sector });
    }, ({ pieces }) => toast.success(`Relatório de embalagem gerado com ${plural(pieces, 'peça', 'peças')}.`));
  const confirm = payload => run('complete', async () => {
    const load = completing;
    const report = await completeLoad({ batchId: selected, loadCode: load.load_code, payload });
    setCompleting(null);
    void refresh();
    const done = `${loadTitle(load.load_code, single)}: carregamento concluído com ${plural(report.totals.loaded, 'peça', 'peças')}.`;
    // A carga já está concluída; uma falha só no PDF não desfaz nem repete a conclusão.
    try {
      const file = await loadFile(report);
      file.download(); toast.success(done, { duration: 12_000, action: { label: 'Compartilhar', onClick: () => { void share(file); } } });
    } catch { toast.success(done); toast.error('Carregamento concluído, mas o PDF não foi gerado. Use “Relatório de carregamento” na viagem.'); }
  });
  const reopen = reason => run('reopen', async () => {
    await reopenLoad(reopening.trip.id, reason);
    setReopening(null); await refresh(); toast.success('Carregamento reaberto.');
  });
  const totals = list.reduce((sum, load) => ({ pieces: sum.pieces + load.pieces, packed: sum.packed + load.packed, ready: sum.ready + load.ready, loaded: sum.loaded + load.loaded, done: sum.done + (loadState(load).key === 'done' ? 1 : 0) }), { pieces: 0, packed: 0, ready: 0, loaded: 0, done: 0 });
  return <ReferencePage className="loads-page" data-detail={Boolean(selected)}>
    <ReferencePageHeader eyebrow="Embalagem" title="Carregamento" icon={Truck} description="Tire o relatório do que foi embalado, feche cada carga e gere o relatório do que saiu."
      actions={<Button type="button" variant="outline" onClick={() => { void lots.refetch(); if (selected) void loads.refetch(); }} disabled={lots.isFetching || loads.isFetching}><RefreshCw className={`mr-2 size-4 ${lots.isFetching || loads.isFetching ? 'animate-spin' : ''}`} />Atualizar</Button>} />
    <div className="loads-columns">
      <LotList query={lots} selected={selected} onSelect={select} term={term} onTerm={setTerm} />
      <section ref={detail} className="loads-detail" aria-label="Cargas do lote" aria-live="polite">
        {!selected ? <div className="loads-empty loads-choose"><Boxes aria-hidden="true" /><strong>Escolha um lote</strong><span>As cargas aparecem aqui com o que já foi embalado e o que falta.</span></div>
          : <><Button type="button" variant="ghost" size="sm" className="loads-back" onClick={() => select(null)}><ArrowLeft className="mr-2 size-4" />Todos os lotes</Button>
            {loads.error ? <div role="alert" className="loads-empty"><strong>Não foi possível abrir as cargas</strong><span>{loads.error.message}</span><Button variant="outline" onClick={() => loads.refetch()}>Tentar de novo</Button></div>
              : loads.isPending ? <div aria-busy="true" aria-label="Carregando cargas" className="loads-cards">{[0, 1].map(index => <div key={index} className="load-card loads-skeleton" />)}</div>
                : <><div className="loads-detail-head"><h2>Lote {data.lot}</h2>
                  {list.length > 1 && <ReportButtons name="Relatório de embalagem do lote" busy={busy} busyKey="packed:*" icon={ClipboardCheck} disabled={!totals.packed} onPdf={share => packed({ wholeLot: true, share })} />}</div>
                  <div className="lf-reference-metrics loads-metrics">
                    <ReferenceMetric label="Cargas concluídas" value={`${n(totals.done)}/${n(list.length)}`} icon={CheckCircle2} tone="green" caption="Com todas as peças" />
                    <ReferenceMetric label="Prontas na doca" value={n(totals.ready)} icon={PackageCheck} caption="Peças embaladas a carregar" />
                    <ReferenceMetric label="Carregadas" value={n(totals.loaded)} icon={Truck} tone="violet" caption={`De ${plural(totals.pieces, 'peça', 'peças')} do lote`} />
                  </div>
                  {!list.length ? <div className="loads-empty" role="status"><strong>Lote sem peças ativas</strong><span>Não há o que carregar neste lote.</span></div>
                    : <div className="loads-cards">{list.map(load => <LoadCard key={load.load_code || ''} load={load} single={single} data={data} busy={busy} onPdf={pdf} onPacked={packed}
                      onComplete={value => { setFailure(''); setCompleting(value); }} onReopen={(owner, trip) => { setFailure(''); setReopening({ load: owner, trip }); }} />)}</div>}</>}
          </>}
      </section>
    </div>
    {completing && <CompleteLoadDialog lot={data.lot} load={completing} single={single} busy={busy === 'complete'} error={failure} onCancel={() => setCompleting(null)} onConfirm={confirm} />}
    {sharing && <ShareReportDialog {...sharing} onClose={() => setSharing(null)} onShare={images => share(sharing.pdf, images)}
      onDownload={() => { setSharing(null); try { sharing.pdf.download(); } catch (error) { toast.error(error.message); } }} />}
    {reopening && <ReopenLoadDialog trip={reopening.trip} title={loadTitle(reopening.load.load_code, single)} busy={busy === 'reopen'} error={failure} onCancel={() => setReopening(null)} onConfirm={reopen} />}
  </ReferencePage>;
}
