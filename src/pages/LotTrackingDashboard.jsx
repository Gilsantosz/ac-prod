import { useAuth } from '@/lib/AuthContext';
import { useSectorWorkspace } from '@/components/sectors/SectorWorkspace';
import GradientBarShape from '@/components/ui/GradientBarShape';
import { useEffect, useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link, useSearchParams } from 'react-router-dom';
import {
  AlertTriangle,
  CalendarClock,
  ChartNoAxesCombined,
  CheckCircle2,
  Clock3,
  Layers3,
  Loader2,
  PackageCheck,
  RefreshCw,
  ShieldCheck,
} from 'lucide-react';
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import PageHeader from '@/components/ui/PageHeader';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import {
  GeneralLotSummaryCard,
  ProductionRouteFlow,
  StageProgressGrid,
} from '@/components/lot-tracking/LotTrackingCards';
import {
  fetchGeneralLotTracking, fetchLotTrackingPage, findTrackingBatch,
  formatDuration,
  formatForecastDate,
  getConfidenceMeta,
  getForecastStatusMeta,
} from '@/lib/lotTrackingService';

function KpiCard({ label, value, helper, icon: Icon, tone = 'text-primary bg-primary/10' }) {
  return (
    <Card className="p-4 border-border/60">
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">{label}</p>
          <p className="mt-1 text-3xl font-black text-foreground">{value}</p>
          <p className="mt-1 text-[11px] text-muted-foreground">{helper}</p>
        </div>
        <div className={`w-10 h-10 rounded-xl flex items-center justify-center ${tone}`}><Icon className="w-5 h-5" /></div>
      </div>
    </Card>
  );
}

function ForecastTooltip({ active, payload, label }) {
  if (!active || !payload?.length) return null;
  return (
    <div className="rounded-xl border border-border bg-card p-3 shadow-lg text-xs">
      <p className="font-bold text-foreground">{label}</p>
      <p className="mt-1 text-primary">Média: {payload[0]?.value} min/peça</p>
      <p className="text-amber-600">Faixa segura: {payload[1]?.value} min/peça</p>
    </div>
  );
}

export default function LotTrackingDashboard() {
  const { user } = useAuth();
  const workspace = useSectorWorkspace();
  const [searchParams, setSearchParams] = useSearchParams();
  const cacheScope = [user?.id, user?.permission_version, workspace?.context?.id || searchParams.get('sector')];
  const refreshMeta = { manualRecoveryOnError: true, minRefreshIntervalMs: 60_000 };
  const [selectedBatchId, setSelectedBatchId] = useState('');
  const [page, setPage] = useState(0);
  const requestedCode = searchParams.get('generalLot') || '';
  const requestedBatchId = searchParams.get('batchId') || '';
  const pcpReturn = searchParams.get('pcpReturn');
  const { data: linkedBatch, error: linkedError, isPending: linking, refetch: refetchLink } = useQuery({ queryKey: ['lot-tracking-dashboard', 'link', ...cacheScope, requestedCode, requestedBatchId], queryFn: ({ signal }) => findTrackingBatch(requestedCode,requestedBatchId,signal), enabled: Boolean(requestedCode||requestedBatchId), retry: false, retryOnMount: false, refetchOnReconnect: false, refetchOnWindowFocus: false, staleTime: 60_000, meta: refreshMeta });

  const { data: tracking, isLoading, refetch, isFetching, error: trackingError } = useQuery({
    queryKey: ['lot-tracking-dashboard', 'overview', ...cacheScope, page],
    queryFn: ({ signal }) => fetchLotTrackingPage({ page, signal }),
    retry: false,
    retryOnMount: false,
    refetchOnReconnect: false,
    meta: refreshMeta,
    staleTime: 60_000,
    refetchOnWindowFocus: false,
    refetchInterval: query => query.state.error ? false : 60_000,
  });

  const generalLots = tracking?.general_lots || [];

  useEffect(() => {
    if (requestedCode||requestedBatchId) {
      // Selecting a catalogue row already supplies the canonical batch ID.
      // Do not cancel/restart its detail requests while the URL is validated.
      if (linking && !linkedError && requestedBatchId === selectedBatchId) return;
      setSelectedBatchId(linkedBatch || ''); return;
    }
    if (!selectedBatchId && generalLots.length) setSelectedBatchId(generalLots[0].batch_id);
  }, [requestedCode, requestedBatchId, linkedBatch, linking, linkedError, selectedBatchId, generalLots]);

  const { data: selectedTracking, isLoading: loadingDetails, isFetching: fetchingDetails, error: detailError, refetch: refetchDetails } = useQuery({
    queryKey: ['lot-tracking-dashboard', 'batch', ...cacheScope, selectedBatchId],
    queryFn: ({ signal }) => fetchGeneralLotTracking({ batchId: selectedBatchId, limit: 1, signal }),
    enabled: Boolean(selectedBatchId),
    retry: false,
    retryOnMount: false,
    refetchOnReconnect: false,
    meta: refreshMeta,
    staleTime: 60_000,
    refetchOnWindowFocus: false,
    refetchInterval: query => query.state.error ? false : 60_000,
  });

  const selectedLot = detailError ? null : selectedTracking?.general_lots?.find(lot => lot.batch_id === selectedBatchId) || null;
  const refresh = () => Promise.allSettled([
    refetch(),
    ...(requestedCode || requestedBatchId ? [refetchLink()] : []),
    ...(selectedBatchId ? [refetchDetails()] : []),
  ]);

  useEffect(() => {
    if (!selectedLot) return;
    const next = new URLSearchParams(searchParams);
    next.set('generalLot', selectedLot.general_lot_code);
    next.set('batchId', selectedLot.batch_id);
    if (next.toString() !== searchParams.toString()) {
      setSearchParams(next, { replace: true });
    }
  }, [searchParams, selectedLot, setSearchParams]);

  const totals = useMemo(() => selectedLot ? ({
    pieces: Number(selectedLot.total_pieces || 0),
    ready: Number(selectedLot.ready_for_separation_pieces || 0),
    attention: ['attention', 'delayed'].includes(selectedLot.forecast_status) ? 1 : 0,
  }) : null, [selectedLot]);

  const allClientLots = useMemo(() => {
    const clientLotsById = new Map();
    const lotsWithDetails = selectedLot
      ? [
          ...generalLots.filter((generalLot) => generalLot.batch_id !== selectedLot.batch_id),
          selectedLot,
        ]
      : generalLots;

    lotsWithDetails.forEach((generalLot) => {
      (generalLot.client_lots || []).forEach((cl) => {
        clientLotsById.set(cl.lot_id, {
        ...cl,
        general_lot_code: generalLot.general_lot_code,
        });
      });
    });

    return Array.from(clientLotsById.values());
  }, [generalLots, selectedLot]);

  const advancedLots = useMemo(() => {
    return allClientLots
      .filter((lot) => {
        const stages = lot.stages || [];
        const cutStage = stages.find((s) => s.stage_code === 'cut');
        const edgeStage = stages.find((s) => s.stage_code === 'edge');
        const drillStage = stages.find((s) => s.stage_code === 'drill');
        const cncStage = stages.find((s) => s.stage_code === 'cnc');
        const joineryStage = stages.find((s) => s.stage_code === 'joinery');

        const cutCompleted = !cutStage || cutStage.remaining_pieces === 0;
        const edgeCompleted = !edgeStage || edgeStage.remaining_pieces === 0;
        const drillCompleted = !drillStage || drillStage.remaining_pieces === 0;
        const cncCompleted = !cncStage || cncStage.remaining_pieces === 0;
        const joineryPending = joineryStage && joineryStage.required_pieces > 0 && joineryStage.remaining_pieces > 0;

        return cutCompleted && edgeCompleted && drillCompleted && cncCompleted && joineryPending;
      })
      .sort((a, b) => {
        const aJoinery = a.stages.find((s) => s.stage_code === 'joinery');
        const bJoinery = b.stages.find((s) => s.stage_code === 'joinery');
        const aPercent = aJoinery ? (aJoinery.progress_percent || 0) : 0;
        const bPercent = bJoinery ? (bJoinery.progress_percent || 0) : 0;
        return bPercent - aPercent;
      });
  }, [allClientLots]);

  const modelData = (selectedTracking?.stage_models || []).map((model) => ({
    name: model.stage_label,
    media: Number(model.minutes_per_piece || 0),
    segura: Number(model.p80_minutes_per_piece || 0),
  }));
  const requestedClientLot = String(searchParams.get('clientLot') || '').trim().toUpperCase();

  return (
    <div className="p-4 sm:p-6 lg:p-8 max-w-[1700px] mx-auto space-y-6">
      <div className="flex flex-col xl:flex-row xl:items-end justify-between gap-4">
        <PageHeader
          title="Acompanhamento e Previsão de Lotes"
          subtitle="Andamento dos lotes gerais e previsão adaptativa até ficarem prontos para a separação."
          icon={ChartNoAxesCombined}
        />
        <div className="flex flex-wrap gap-2">
          {pcpReturn && <Button asChild variant="outline"><Link to={`/pcp?${new URLSearchParams(pcpReturn)}`}>Voltar ao planejamento</Link></Button>}
          <Button asChild variant="outline" className="rounded-xl gap-2 border-border/60">
            <Link to={`/integridade-lote${selectedLot?.general_lot_code ? `?generalLot=${encodeURIComponent(selectedLot.general_lot_code)}${searchParams.get('clientLot') ? `&clientLot=${encodeURIComponent(searchParams.get('clientLot'))}` : ''}` : ''}`}><ShieldCheck className="w-4 h-4" /> Abrir integridade</Link>
          </Button>
          <Button onClick={refresh} disabled={isFetching || fetchingDetails} variant="outline" className="rounded-xl gap-2 border-border/60">
            <RefreshCw className={`w-4 h-4 ${isFetching || fetchingDetails ? 'animate-spin' : ''}`} /> Atualizar
          </Button>
        </div>
      </div>

      <Card className="border-primary/20 bg-primary/[0.035] p-4">
        <div className="flex gap-3">
          <CalendarClock className="w-5 h-5 text-primary shrink-0 mt-0.5" />
          <div>
            <p className="text-sm font-extrabold text-foreground">O prazo mostrado termina antes da embalagem</p>
            <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
              A previsão considera Corte, Borda, Furação, Usinagem CNC e Marcenaria. Quando todas as etapas exigidas terminarem, o lote aparece como <strong className="text-foreground">pronto para separação</strong>. Embalagem e expedição são realizadas no Promob validado pela empresa, fora deste sistema. A Marcenaria possui ritmo próprio e aprende separadamente com as baixas manuais e futuras coletas.
            </p>
          </div>
        </div>
      </Card>

      {trackingError || linkedError ? (<Card role="alert" className="p-6">Falha ao consultar lotes. Atualize para tentar novamente; o erro não representa lista vazia.</Card>) : isLoading ? (
        <Card className="flex justify-center py-20 border-border/60"><Loader2 className="w-8 h-8 animate-spin text-primary" /></Card>
      ) : (
        <>
          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
            <KpiCard label="Lotes gerais no catálogo" value={tracking.totalBatches ?? "—"} helper="Total autorizado no catálogo; volumes do lote selecionado" icon={Layers3} />
            <KpiCard label="Peças em acompanhamento" value={totals?.pieces.toLocaleString('pt-BR') ?? '—'} helper="Lote selecionado" icon={ChartNoAxesCombined} tone="text-sky-600 bg-sky-500/10" />
            <KpiCard label="Prontas para separação" value={totals?.ready.toLocaleString('pt-BR') ?? '—'} helper="Lote selecionado; embalagem e expedição no Promob" icon={PackageCheck} tone="text-emerald-600 bg-emerald-500/10" />
            <KpiCard label="Lotes que exigem atenção" value={totals?.attention ?? '—'} helper="Desvio no lote selecionado" icon={AlertTriangle} tone="text-rose-600 bg-rose-500/10" />
          </div>

          {selectedLot && <div className="grid grid-cols-1 xl:grid-cols-5 gap-6">
            <Card className="xl:col-span-3 p-5 border-border/60 space-y-4">
              <div>
                <h2 className="text-sm font-extrabold text-foreground">Tempo aprendido por etapa</h2>
                <p className="text-xs text-muted-foreground mt-1">Mediana por peça e faixa conservadora dos últimos {selectedTracking?.model_window_days || 90} dias.</p>
              </div>
              <div className="h-72">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={modelData} margin={{ top: 10, right: 12, bottom: 0, left: -18 }}>
                    <CartesianGrid strokeDasharray="3 3" vertical={false} className="stroke-border/60" />
                    <XAxis dataKey="name" tick={{ fontSize: 11 }} axisLine={false} tickLine={false} />
                    <YAxis tick={{ fontSize: 10 }} axisLine={false} tickLine={false} unit="m" />
                    <Tooltip content={<ForecastTooltip />} />
                    <Bar shape={<GradientBarShape />} dataKey="media" fill="hsl(var(--primary))" radius={[6, 6, 0, 0]} />
                    <Bar shape={<GradientBarShape />} dataKey="segura" fill="#f59e0b" radius={[6, 6, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </Card>

            <Card className="xl:col-span-2 p-5 border-border/60 space-y-4">
              <div>
                <h2 className="text-sm font-extrabold text-foreground">Qualidade da previsão</h2>
                <p className="text-xs text-muted-foreground mt-1">A confiança aumenta automaticamente com novas coletas aprovadas.</p>
              </div>
              <div className="space-y-3">
                {(selectedTracking?.stage_models || []).map((model) => {
                  const confidence = getConfidenceMeta(model.confidence);
                  return (
                    <div key={model.stage_code} className="rounded-xl border border-border/60 p-3 flex items-center justify-between gap-3">
                      <div>
                        <p className="text-xs font-extrabold text-foreground">{model.stage_label}</p>
                        <p className="text-[10px] text-muted-foreground mt-0.5">
                          {model.sample_count || 0} leituras · {model.observed_days || 0} dias válidos
                        </p>
                      </div>
                      <Badge variant="outline" className={`text-[9px] ${confidence.className}`}>{confidence.label}</Badge>
                    </div>
                  );
                })}
              </div>
            </Card>
          </div>}

          {advancedLots.length > 0 && (
            <Card className="p-5 border-amber-300/40 bg-amber-500/[0.02] dark:border-amber-800/20 space-y-4">
              <div>
                <h2 className="text-base font-extrabold text-foreground flex items-center gap-2">
                  <span className="w-2.5 h-2.5 rounded-full bg-amber-500 animate-pulse" />
                  Pedidos do lote selecionado na fase final (apenas Marcenaria pendente)
                </h2>
                <p className="text-xs text-muted-foreground mt-1">
                  Lotes com Corte, Borda, Furação e Usinagem CNC concluídos, aguardando finalização das peças de Marcenaria.
                </p>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
                {advancedLots.map((lot) => {
                  const joineryStage = lot.stages.find((s) => s.stage_code === 'joinery');
                  const joineryPercent = joineryStage ? Math.round(joineryStage.progress_percent || 0) : 0;
                  const completed = joineryStage ? joineryStage.completed_pieces : 0;
                  const totalStagePieces = joineryStage ? joineryStage.required_pieces : 0;

                  return (
                    <Card key={lot.lot_id} className="p-4 border-border/60 space-y-3 hover:shadow-md transition-shadow bg-card">
                      <div className="flex justify-between items-start gap-2">
                        <div className="min-w-0">
                          <p className="text-[10px] uppercase font-bold tracking-wider text-muted-foreground">
                            Geral: {lot.general_lot_code}
                          </p>
                          <h3 className="font-extrabold text-sm text-foreground truncate mt-0.5">
                            Lote {lot.lot_code}
                          </h3>
                          <p className="text-xs text-muted-foreground truncate" title={lot.customer_name}>
                            {lot.customer_name}
                          </p>
                        </div>
                        <Badge variant="outline" className="text-[10px] border-amber-500/30 bg-amber-500/10 text-amber-700 shrink-0">
                          Marcenaria
                        </Badge>
                      </div>

                      <div className="space-y-1.5">
                        <div className="flex justify-between text-[11px] text-muted-foreground">
                          <span>Progresso da Marcenaria</span>
                          <span className="font-bold text-foreground">{completed}/{totalStagePieces} pçs ({joineryPercent}%)</span>
                        </div>
                        <div className="h-2 bg-secondary rounded-full overflow-hidden">
                          <div
                            className="h-full bg-amber-500 rounded-full transition-all duration-300"
                            style={{ width: `${joineryPercent}%` }}
                          />
                        </div>
                      </div>

                      <div className="flex justify-between items-center text-[11px] pt-1 text-muted-foreground border-t border-border/60">
                        <span>Previsão de término:</span>
                        <span className="font-bold text-foreground">{formatForecastDate(lot.predicted_ready_at)}</span>
                      </div>
                    </Card>
                  );
                })}
              </div>
            </Card>
          )}

          {requestedCode && !linking && !linkedBatch && <Card role="status" className="p-4">Lote solicitado não encontrado ou sem autorização. O endereço solicitado foi preservado.</Card>}
          <div className="flex items-center gap-3"><Button disabled={page === 0} onClick={() => setPage(p => p - 1)}>Anterior</Button><span>Página {page + 1}</span><Button disabled={(page + 1) * 10 >= (tracking.totalBatches || 0)} onClick={() => setPage(p => p + 1)}>Próxima</Button></div>
          <section className="space-y-3">
            <div>
              <h2 className="text-base font-extrabold text-foreground">Lotes gerais em produção</h2>
              <p className="text-xs text-muted-foreground">Clique no lote geral para abrir os pedidos e o andamento por célula produtiva.</p>
            </div>
            {generalLots.length === 0 ? (
              <Card className="p-10 border-dashed text-center text-sm text-muted-foreground">Nenhum lote geral ativo foi encontrado.</Card>
            ) : generalLots.map((lot) => (
              <GeneralLotSummaryCard
                key={lot.batch_id}
                lot={selectedLot?.batch_id === lot.batch_id ? selectedLot : lot}
                selected={selectedBatchId === lot.batch_id}
                onSelect={(nextLot) => { setSelectedBatchId(nextLot.batch_id); setSearchParams(previous => { const next = new URLSearchParams(previous); next.set('generalLot', nextLot.general_lot_code); next.set('batchId', nextLot.batch_id); next.delete('clientLot'); return next; }); }}
              />
            ))}
          </section>

          {selectedBatchId && (
            <Card className="p-5 border-border/60 space-y-5">
              {detailError ? <p role="alert">Falha ao consultar os detalhes. Atualize para tentar novamente.</p> : loadingDetails ? (
                <div className="flex justify-center py-12"><Loader2 className="w-7 h-7 animate-spin text-primary" /></div>
              ) : selectedLot && (
                <>
                  <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
                    <div>
                      <p className="text-[10px] font-bold uppercase tracking-widest text-muted-foreground">Detalhamento do lote geral</p>
                      <h2 className="text-2xl font-black text-foreground">{selectedLot.general_lot_code}</h2>
                    </div>
                    <div className="flex flex-wrap gap-2 text-xs">
                      <Badge variant="outline" className={getForecastStatusMeta(selectedLot.forecast_status).className}>
                        {getForecastStatusMeta(selectedLot.forecast_status).label}
                      </Badge>
                      <Badge variant="outline" className="gap-1"><Clock3 className="w-3.5 h-3.5" /> {formatDuration(selectedLot.estimated_remaining_minutes)}</Badge>
                      <Badge variant="outline" className="gap-1"><CalendarClock className="w-3.5 h-3.5" /> {formatForecastDate(selectedLot.predicted_ready_at)}</Badge>
                    </div>
                  </div>

                  <ProductionRouteFlow stages={selectedLot.stages} />
                  <StageProgressGrid stages={selectedLot.stages} />

                  <div className="overflow-x-auto rounded-xl border border-border/60">
                    <table className="w-full text-xs">
                      <thead className="bg-secondary/40 text-muted-foreground">
                        <tr>
                          <th className="px-4 py-3 text-left">Pedido</th>
                          <th className="px-4 py-3 text-left">Cliente</th>
                          <th className="px-4 py-3 text-right">Peças prontas</th>
                          <th className="px-4 py-3 text-right">Andamento do Pedido</th>
                          <th className="px-4 py-3 text-left">Gargalo</th>
                          <th className="px-4 py-3 text-left">Previsão</th>
                          <th className="px-4 py-3 text-center">Situação</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-border/50">
                        {(selectedLot.client_lots || []).map((lot) => {
                          const status = getForecastStatusMeta(lot.forecast_status);
                          return (
                            <tr
                              key={lot.lot_id}
                              className={String(lot.lot_code || '').trim().toUpperCase() === requestedClientLot
                                ? 'bg-primary/[0.07] ring-1 ring-inset ring-primary/30'
                                : 'hover:bg-secondary/20'}
                            >
                              <td className="px-4 py-3 font-black text-foreground">{lot.lot_code}</td>
                              <td className="px-4 py-3 max-w-xs truncate" title={lot.customer_name}>{lot.customer_name}</td>
                              <td className="px-4 py-3 text-right font-bold">{lot.ready_for_separation_pieces}/{lot.total_pieces}</td>
                              <td className="px-4 py-3 text-right font-bold">{Number(lot.progress_percent || 0).toFixed(1)}%</td>
                              <td className="px-4 py-3">{lot.bottleneck_stage}</td>
                              <td className="px-4 py-3">{formatForecastDate(lot.predicted_ready_at)}</td>
                              <td className="px-4 py-3 text-center">
                                {lot.ready_for_separation ? (
                                  <CheckCircle2 className="w-4 h-4 text-emerald-600 mx-auto" />
                                ) : (
                                  <Badge variant="outline" className={`text-[9px] ${status.className}`}>{status.label}</Badge>
                                )}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </>
              )}
            </Card>
          )}
        </>
      )}
    </div>
  );
}
