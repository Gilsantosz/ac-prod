import { useState, useEffect, useRef } from 'react';
import { useQuery, useInfiniteQuery } from '@tanstack/react-query';
import { supabase } from '@/lib/supabaseClient';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { ReferencePageHeader as PageHeader, ReferenceMetric } from '@/components/design/ReferencePage';
import '@/components/reports/standbyOperations.css';
import '@/styles/operations-reference-v3.css';
import { getWorkspaceContext } from '@/lib/sectorWorkspaceRuntime.mjs';
import {
  Box, Plus, CheckCircle, RefreshCw, Package,
  Lock, Unlock, Trash2, QrCode, Play, AlertCircle, Search, Layers, Truck, Info
} from 'lucide-react';
import { cn } from '@/lib/utils';
import { PackagingConsultation } from '@/components/stations/StationConsultation';
import {
  createVolume,
  scanPieceToVolume,
  removePieceFromVolume,
  closeVolume,
  reopenVolumeWithPermission,
  getVolumeItems,
  getPackingProgress
} from '@/lib/packingService';
import { createCoverVolume, getCustomerCoverDetails } from '@/lib/customerCoverService';
import { printVolumeLabel } from '@/lib/volumeLabelPrinter';

const LOT_STATUS_LABELS = {
  planned: 'Planejado', pending: 'Pendente', released: 'Liberado',
  in_progress: 'Em produção', in_production: 'Em produção',
  ready_to_pack: 'Pronto para embalar', waiting_packaging: 'Aguardando embalagem',
  packing: 'Em embalagem', packed: 'Embalado', waiting_shipping: 'Aguardando expedição',
  shipped: 'Expedido', completed: 'Concluído', blocked: 'Bloqueado', cancelled: 'Cancelado',
};

const playBeep = (type) => {
  try {
    const AudioContext = window.AudioContext || window.webkitAudioContext;
    if (!AudioContext) return;
    const ctx = new AudioContext();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.connect(gain);
    gain.connect(ctx.destination);

    if (type === 'success') {
      osc.frequency.setValueAtTime(880, ctx.currentTime); // La (A5)
      gain.gain.setValueAtTime(0.08, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.15);
      osc.start(ctx.currentTime);
      osc.stop(ctx.currentTime + 0.15);
    } else {
      osc.frequency.setValueAtTime(150, ctx.currentTime); // Grave
      gain.gain.setValueAtTime(0.2, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.4);
      osc.start(ctx.currentTime);
      osc.stop(ctx.currentTime + 0.4);
    }
  } catch (err) {
    console.warn('Erro ao tocar feedback sonoro:', err);
  }
};

export default function PackagingPage({ readOnly = true }) {
  const scopeId = getWorkspaceContext()?.id || 'legacy';
  const [activeTab, setActiveTab] = useState('covers'); // 'covers' | 'lots'
  const [selectedOrderId, setSelectedOrderId] = useState(null); // Used for lot mode
  const [selectedCoverId, setSelectedCoverId] = useState(null); // Used for cover mode
  const [activeVolumeId, setActiveVolumeId] = useState(null);
  const [barcodeInput, setBarcodeInput] = useState('');
  const [isSubmittingScan, setIsSubmittingScan] = useState(false);
  const [searchTerm, setSearchTerm] = useState('');
  const [queueSearch, setQueueSearch] = useState('');
  const [queueStatus, setQueueStatus] = useState('all');
  const [scanFeedback, setScanFeedback] = useState(null);
  const scannerInputRef = useRef(null);

  // 1. Query: Lotes individuais (Legado)
  const { data: lotPages, isLoading: isLoadingLots, error: lotsError, refetch: refetchLots, fetchNextPage: moreLots, hasNextPage: hasMoreLots, isFetchingNextPage: loadingMoreLots } = useInfiniteQuery({
    queryKey: ['mes-packaging-lots', scopeId],
    initialPageParam: 0,
    getNextPageParam: (last, pages) => last.length === 200 ? pages.length : undefined,
    queryFn: async ({ pageParam }) => {
      const { data, error } = await supabase
        .from('production_lots')
        .select(`
          id,
          lot_code,
          status,
          order_id,
          deadline,
          created_at,
          production_orders:production_orders!production_order_id (
            id,
            order_code,
            customer_name
          )
        `)
        .in('status', ['waiting_packaging', 'in_progress', 'ready_to_pack', 'packed'])
        .order('created_at', { ascending: false }).range(pageParam * 200, pageParam * 200 + 199);
      if (error) throw error;
      return data || [];
    },
    enabled: activeTab === 'lots', staleTime: 30000,
  });

  const lots = lotPages?.pages.flat() || [];

  const readyOrders = lots.filter(l =>
    (queueStatus === 'all' || (queueStatus === 'packed' ? l.status === 'packed' : l.status !== 'packed'))
    && [l.lot_code, l.production_orders?.customer_name, l.production_orders?.order_code].some(value => String(value || '').toLocaleLowerCase('pt-BR').includes(queueSearch.toLocaleLowerCase('pt-BR')))
  );

  // 2. Query: Capas de cliente
  const { data: coverPages, isLoading: isLoadingCovers, error: coversError, refetch: refetchCovers, fetchNextPage: moreCovers, hasNextPage: hasMoreCovers, isFetchingNextPage: loadingMoreCovers } = useInfiniteQuery({
    queryKey: ['mes-packaging-covers', scopeId],
    initialPageParam: 0,
    getNextPageParam: (last, pages) => last.length === 200 ? pages.length : undefined,
    queryFn: async ({ pageParam }) => {
      const { data, error } = await supabase.from('v_customer_cover_summary').select('*').in('status', ['planned', 'ready_to_pack', 'packing', 'in_production', 'packed']).order('cover_code', { ascending: true }).range(pageParam * 200, pageParam * 200 + 199);
      if (error) throw error;
      return data || [];
    },
    enabled: activeTab === 'covers', staleTime: 30000,
  });
  const covers = coverPages?.pages.flat() || [];

  const activeCovers = covers.filter(c => c.status !== 'shipped' && c.status !== 'cancelled'
    && (queueStatus === 'all' || (queueStatus === 'packed' ? c.status === 'packed' : c.status !== 'packed'))
    && [c.cover_code, c.customer_name_exact, c.general_lot_code].some(value => String(value || '').toLocaleLowerCase('pt-BR').includes(queueSearch.toLocaleLowerCase('pt-BR'))));

  // 3. Query: Detalhes da capa selecionada
  const { data: selectedCover } = useQuery({
    queryKey: ['cover-details', selectedCoverId, scopeId],
    queryFn: () => getCustomerCoverDetails(selectedCoverId),
    enabled: !readOnly && activeTab === 'covers' && !!selectedCoverId,
  });

  // 4. Query principal de progresso (Capa ou Lote)
  const targetProgressId = activeTab === 'covers' ? selectedCoverId : selectedOrderId;
  const { data: progressData, isLoading: isLoadingProgress, error: progressError, refetch: refetchProgress } = useQuery({
    queryKey: ['packing-progress', targetProgressId, activeTab, scopeId],
    queryFn: () => getPackingProgress(targetProgressId, activeTab === 'covers'),
    enabled: !!targetProgressId,
  });

  const selectedLot = activeTab === 'lots' ? lots.find(l => l.id === selectedOrderId) : null;
  const activeVolume = progressData?.volumes?.find(v => v.id === activeVolumeId);

  // 5. Query: Peças do volume selecionado
  const { data: activeVolumeItems = [], error: itemsError, isFetching: itemsLoading, refetch: refetchItems } = useQuery({
    queryKey: ['packing-volume-items', activeVolumeId, scopeId],
    queryFn: () => getVolumeItems(activeVolumeId),
    enabled: !!activeVolumeId,
    initialData: [],
  });

  // 6. Query: Peças da capa/lote para o checklist na coluna 3
  const { data: checklistPieces = [], isFetching: isLoadingChecklist, error: checklistError, refetch: refetchChecklist } = useQuery({
    queryKey: ['checklist-pieces', targetProgressId, activeTab, scopeId],
    queryFn: async () => {
      if (activeTab === 'covers') {
        if (!selectedCoverId) return [];
        const { data: coverLots, error: coverLotsError } = await supabase
          .from('production_lots')
          .select('id')
          .eq('customer_cover_id', selectedCoverId);
        if (coverLotsError) throw coverLotsError;
        const lotIds = coverLots?.map(l => l.id) || [];
        if (lotIds.length === 0) return [];

        const { data, error } = await supabase
          .from('production_pieces')
          .select('id, piece_name, piece_uid, status, current_stage, lot_id, width, height, length, thickness, requires_packaging')
          .in('lot_id', lotIds);
        if (error) throw error;
        return data || [];
      } else {
        if (!selectedOrderId) return [];
        const { data, error } = await supabase
          .from('production_pieces')
          .select('id, piece_name, piece_uid, status, current_stage, lot_id, width, height, length, thickness, requires_packaging')
          .eq('lot_id', selectedOrderId);
        if (error) throw error;
        return data || [];
      }
    },
    enabled: !!targetProgressId,
    initialData: []
  });

  // 7. Realtime KPIs
  const { data: realKpis } = useQuery({
    queryKey: ['mes-packaging-real-kpis', scopeId],
    queryFn: async () => {
      const { count: closedVolumesCount } = await supabase
        .from('packing_volumes')
        .select('*', { count: 'exact', head: true })
        .eq('status', 'closed');

      const { data: completedPieces } = await supabase
        .from('production_pieces')
        .select('id')
        .eq('status', 'completed');

      const pieceIds = completedPieces?.map(p => p.id) || [];
      let packedCount = 0;
      if (pieceIds.length > 0) {
        const { count } = await supabase
          .from('packing_volume_items')
          .select('*', { count: 'exact', head: true })
          .in('piece_id', pieceIds);
        packedCount = count || 0;
      }

      const pendingCount = Math.max(0, pieceIds.length - packedCount);

      return {
        closedVolumes: closedVolumesCount || 0,
        pendingPieces: pendingCount || 0
      };
    },
    enabled: !readOnly,
    staleTime: 60000,
    initialData: { closedVolumes: 0, pendingPieces: 0 }
  });

  const kpis = {
    waiting: activeTab === 'covers'
      ? activeCovers.filter(c => c.status === 'planned' || c.status === 'ready_to_pack').length
      : readyOrders.filter(l => l.status === 'waiting_packaging' || l.status === 'ready_to_pack').length,
    inProgress: activeTab === 'covers'
      ? activeCovers.filter(c => c.status === 'packing' || c.status === 'in_production').length
      : readyOrders.filter(l => l.status === 'in_progress').length,
    packed: activeTab === 'covers'
      ? activeCovers.filter(c => c.status === 'packed').length
      : readyOrders.filter(l => l.status === 'packed').length,
    totalVolumes: realKpis.closedVolumes,
    pendingPieces: realKpis.pendingPieces
  };

  useEffect(() => {
    if (progressData?.volumes && progressData.volumes.length > 0) {
      if (!activeVolumeId || !progressData.volumes.some(v => v.id === activeVolumeId)) {
        setActiveVolumeId(progressData.volumes[0].id);
      }
    } else {
      setActiveVolumeId(null);
    }
  }, [progressData, activeVolumeId]);

  useEffect(() => {
    if (activeVolume && activeVolume.status === 'open' && scannerInputRef.current) {
      scannerInputRef.current.focus();
    }
  }, [activeVolume, activeVolumeId, isSubmittingScan]);

  const handleCreateVolume = async () => {
    if (readOnly) return;
    try {
      let vol;
      if (activeTab === 'covers') {
        if (!selectedCoverId) return;
        vol = await createCoverVolume(selectedCoverId);
      } else {
        if (!selectedLot) return;
        vol = await createVolume(selectedLot.id, selectedLot.production_orders?.id);
      }
      toast.success(`📦 Volume ${vol.volume_code} criado com sucesso!`);
      refetchProgress();
      setActiveVolumeId(vol.id);
      playBeep('success');
    } catch (e) {
      toast.error(e?.message || 'Falha ao criar volume');
      playBeep('error');
    }
  };

  const handleScanSubmit = async (e) => {
    e.preventDefault();
    if (readOnly || isSubmittingScan) return;
    if (!activeVolumeId || !barcodeInput.trim()) return;
    setIsSubmittingScan(true);
    setScanFeedback(null);
    try {
      const res = await scanPieceToVolume(activeVolumeId, barcodeInput);
      if (res.success) {
        toast.success(`peça bipada com sucesso!`);
        refetchItems();
        refetchProgress();
        setScanFeedback({ type: 'success', message: `Peça ${barcodeInput} adicionada ao volume.` });
        setBarcodeInput('');
        playBeep('success');
      } else {
        throw new Error(res.error);
      }
    } catch (err) {
      toast.error(err.message || 'Erro ao bipar peça');
      setScanFeedback({ type: 'error', message: err.message });
      playBeep('error');
    } finally {
      setIsSubmittingScan(false);
    }
  };

  const handleRemoveItem = async (itemId) => {
    if (readOnly) return;
    try {
      await removePieceFromVolume(itemId);
      toast.success('Peça removida do volume.');
      refetchProgress();
      refetchItems();
      playBeep('success');
    } catch {
      toast.error('Erro ao remover peça');
      playBeep('error');
    }
  };

  const handleReleaseToShipping = async () => {
    if (readOnly) return;
    try {
      if (activeTab === 'covers') {
        if (!selectedCoverId) return;
        const { data: coverLots } = await supabase
          .from('production_lots')
          .select('id')
          .eq('customer_cover_id', selectedCoverId);
        const lotIds = coverLots?.map(l => l.id) || [];

        await supabase
          .from('customer_covers')
          .update({ status: 'packed', closed_at: new Date().toISOString() })
          .eq('id', selectedCoverId);

        for (const lId of lotIds) {
          await supabase.rpc('update_production_lot_status_safely', {
            p_lot_id: lId,
            p_new_status: 'packed'
          });
        }
        toast.success('🚀 Capa liberada para expedição com sucesso!');
        refetchCovers();
        refetchProgress();
      } else {
        if (!selectedOrderId) return;
        const { error } = await supabase
          .from('production_lots')
          .update({ status: 'packed' })
          .eq('id', selectedOrderId);
        if (error) throw error;
        toast.success('🚀 Lote liberado para expedição com sucesso!');
        refetchLots();
        refetchProgress();
      }
      playBeep('success');
    } catch {
      toast.error('Erro ao liberar para expedição');
      playBeep('error');
    }
  };

  const handlePrintLabel = (volume) => {
    printVolumeLabel({
      volumeCode: volume.volume_code,
      lotCode: selectedCover ? selectedCover.general_lot_code : selectedLot?.lot_code,
      customerName: selectedCover ? selectedCover.customer_name_exact : selectedLot?.production_orders?.customer_name,
      status: volume.status === 'closed' ? 'FECHADO & LACRADO' : 'ABERTO',
      generatedAt: new Date().toLocaleDateString('pt-BR'),
    });
  };

  const filteredPieces = checklistPieces.filter(p =>
    String(p.piece_name || '').toLowerCase().includes(searchTerm.toLowerCase()) ||
    String(p.piece_uid || '').toLowerCase().includes(searchTerm.toLowerCase())
  );

  const scopeTabs = (
      <div className="standby-operation-tabs">
        <Button
          variant={activeTab === 'covers' ? 'default' : 'ghost'}
          onClick={() => {
            setActiveTab('covers');
            setSelectedOrderId(null);
            setActiveVolumeId(null);
          }}
          className="rounded-xl px-4 py-2 font-bold"
        >
          <Layers className="size-4" aria-hidden="true" /> Capas de Cliente
        </Button>
        <Button
          variant={activeTab === 'lots' ? 'default' : 'ghost'}
          onClick={() => {
            setActiveTab('lots');
            setSelectedCoverId(null);
            setActiveVolumeId(null);
          }}
          className="rounded-xl px-4 py-2 font-bold"
        >
          <Package className="size-4" aria-hidden="true" /> Lotes Individuais
        </Button>
      </div>
  );

  if (readOnly) {
    const coversMode = activeTab === 'covers';
    const clearSelection = () => { setSelectedCoverId(null); setSelectedOrderId(null); setActiveVolumeId(null); setSearchTerm(''); };
    const refresh = () => { (coversMode ? refetchCovers : refetchLots)(); if (targetProgressId) { refetchProgress(); refetchChecklist(); } if (activeVolumeId) refetchItems(); };
    return <PackagingConsultation
      queue={{ tab:activeTab, rows:coversMode?activeCovers:readyOrders, selectedId:targetProgressId,
        onSelect:id=>{ (coversMode ? setSelectedCoverId : setSelectedOrderId)(id); setActiveVolumeId(null); setSearchTerm(''); },
        search:queueSearch, onSearch:value=>{ setQueueSearch(value); clearSelection(); }, loading:coversMode?isLoadingCovers:isLoadingLots, error:coversMode?coversError:lotsError,
        hasMore:coversMode?hasMoreCovers:hasMoreLots, loadingMore:coversMode?loadingMoreCovers:loadingMoreLots, onMore:coversMode?moreCovers:moreLots, onRefresh:refresh }}
      changeTab={tab=>{ if (tab!==activeTab) { clearSelection(); setQueueSearch(''); setActiveTab(tab); } }}
      queueStatus={queueStatus} setQueueStatus={value=>{ setQueueStatus(value); clearSelection(); }} selection={targetProgressId}
      progress={progressData} volume={activeVolume} items={activeVolumeItems} pieces={filteredPieces} search={searchTerm} setSearch={setSearchTerm}
      setVolume={setActiveVolumeId} clear={clearSelection} busy={Boolean(targetProgressId) && isLoadingProgress}
      itemsLoading={itemsLoading} piecesLoading={isLoadingChecklist} errors={{progress:progressError,items:itemsError,pieces:checklistError}}/>;
  }

  return (
    <div className="lf-reference-page standby-operation-page standby-packaging">

      <PageHeader eyebrow="Produção" title="Embalagem (Scan-to-Pack)" description="Organize capas e lotes, confira peças e acompanhe os volumes." icon={Package} actions={<>{scopeTabs}<Button variant="outline" onClick={() => { if (activeTab === 'covers') refetchCovers(); else refetchLots(); if (targetProgressId) refetchProgress(); }}><RefreshCw className="size-4" />Atualizar</Button><Button disabled={readOnly || !targetProgressId} onClick={handleCreateVolume}><Plus className="size-4" />Novo volume</Button></>} />
      {readOnly && <div className="lf-operation-notice" role="status"><Info /><div><strong>Embalagem pelo Promob · consulta no LeoFlow</strong><p>Consulte os registros de capas, peças e volumes disponíveis. Novas bipagens e liberações permanecem na operação do Promob.</p></div></div>}
      {(lotsError || coversError || progressError) && <div className="lf-operation-error" role="alert">Não foi possível carregar os registros. Atualize a consulta para tentar novamente.</div>}

      {/* ── Layout Operacional 3 Colunas ─────────────────────── */}
      <div className="standby-operation-grid">

        {/* Coluna 1: Fila de Lotes / Capas */}
        <div className="standby-operation-queue space-y-3">
          <div className="flex justify-between items-center">
            <h3 className="text-xs font-bold text-muted-foreground uppercase tracking-wider">
              {activeTab === 'covers' ? 'Capas de Cliente' : 'Lotes Individuais'}
            </h3>
            <Badge variant="outline" className="text-[10px] bg-secondary/20">
              {activeTab === 'covers' ? activeCovers.length : readyOrders.length}
            </Badge>
          </div>
          <div className="lf-operation-search"><Search /><Input aria-label="Buscar capa, cliente ou pedido" placeholder="Buscar capa, cliente ou pedido..." value={queueSearch} onChange={event => setQueueSearch(event.target.value)} /></div>
          <select className="lf-operation-select" aria-label="Fila de produção" value={queueStatus} onChange={event => setQueueStatus(event.target.value)}><option value="all">Todas as filas</option><option value="pending">Aguardando embalagem</option><option value="packed">Embaladas</option></select>

          {activeTab === 'covers' ? (
            isLoadingCovers ? (
              <div className="text-center py-10 text-muted-foreground">
                <RefreshCw className="w-5 h-5 animate-spin mx-auto mb-2" />
                <p className="text-xs">Carregando capas...</p>
              </div>
            ) : activeCovers.length === 0 ? (
              <div className="text-center py-10 border border-dashed border-border/40 rounded-2xl text-muted-foreground">
                <Package className="w-6 h-6 mx-auto mb-2 opacity-35" />
                <p className="text-xs">Nenhuma capa pendente</p>
              </div>
            ) : (
              <div className="space-y-2 max-h-[65vh] overflow-y-auto pr-1">
                {activeCovers.map(cover => {
                  const isSelected = selectedCoverId === cover.id;
                  return (
                    <div
                      key={cover.id}
                      className={cn(
                        'p-3.5 rounded-xl border transition-all duration-200 flex flex-col justify-between space-y-2.5',
                        isSelected
                          ? 'border-emerald-500/50 bg-emerald-500/5 shadow-sm ring-1 ring-emerald-500/20'
                          : 'border-border/50 bg-card hover:border-border/80'
                      )}
                    >
                      <div className="flex justify-between items-start gap-2">
                        <div>
                          <span className="font-bold text-sm text-foreground">{cover.customer_name_exact}</span>
                          <p className="text-[10px] text-muted-foreground font-mono mt-0.5">{cover.cover_code}</p>
                        </div>
                        <Badge className="text-[9px] bg-secondary text-foreground border-0">
                          {cover.total_lots} lotes
                        </Badge>
                      </div>

                      <div className="text-[10px] text-muted-foreground">
                        Lote Geral: <strong>{cover.general_lot_code}</strong>
                      </div>

                      <div className="flex items-center gap-2">
                        <Button
                          size="sm"
                          onClick={() => {
                            setSelectedCoverId(cover.id);
                            setActiveVolumeId(null);
                          }}
                          className={cn(
                            'w-full text-xs font-semibold h-8 rounded-lg',
                            isSelected
                              ? 'bg-primary hover:bg-primary/90 text-primary-foreground'
                              : 'bg-secondary hover:bg-secondary/80 text-foreground'
                          )}
                        >
                          {isSelected ? 'Capa Ativa' : 'Abrir Capa'}
                        </Button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )
          ) : (
            isLoadingLots ? (
              <div className="text-center py-10 text-muted-foreground">
                <RefreshCw className="w-5 h-5 animate-spin mx-auto mb-2" />
                <p className="text-xs">Carregando fila de lotes...</p>
              </div>
            ) : readyOrders.length === 0 ? (
              <div className="text-center py-10 border border-dashed border-border/40 rounded-2xl text-muted-foreground">
                <Package className="w-6 h-6 mx-auto mb-2 opacity-35" />
                <p className="text-xs">Nenhum lote pendente</p>
              </div>
            ) : (
              <div className="space-y-2 max-h-[65vh] overflow-y-auto pr-1">
                {readyOrders.map(lot => {
                  const isSelected = selectedOrderId === lot.id;
                  const clientName = lot.production_orders?.customer_name || 'Móvel Planejado';
                  const isLate = new Date(lot.deadline) < new Date() && lot.status !== 'packed';

                  return (
                    <div
                      key={lot.id}
                      className={cn(
                        'p-3.5 rounded-xl border transition-all duration-200 flex flex-col justify-between space-y-2.5',
                        isSelected
                          ? 'border-emerald-500/50 bg-emerald-500/5 shadow-sm ring-1 ring-emerald-500/20'
                          : 'border-border/50 bg-card hover:border-border/80'
                      )}
                    >
                      <div className="flex justify-between items-start gap-2">
                        <div>
                          <div className="flex items-center gap-1.5">
                            <span className="font-bold text-sm text-foreground">{lot.lot_code}</span>
                            {isLate && (
                              <AlertCircle className="w-3.5 h-3.5 text-rose-500 shrink-0" title="Lote em atraso!" />
                            )}
                          </div>
                          <p className="text-xs text-muted-foreground mt-0.5 truncate max-w-[150px]">{clientName}</p>
                        </div>
                        <Badge className={cn(
                          'text-[9px] font-bold px-1.5 py-0.5 rounded border-0',
                          lot.status === 'packed' ? 'bg-emerald-500 text-white' :
                          lot.status === 'in_progress' ? 'bg-amber-500 text-white animate-pulse' :
                          'bg-blue-500 text-white'
                        )}>
                          {lot.status === 'packed' ? 'Embalado' :
                           lot.status === 'in_progress' ? 'Em Embalagem' : 'Aguardando'}
                        </Badge>
                      </div>

                      <div className="text-[10px] text-muted-foreground flex justify-between items-center gap-2">
                        <span>Prazo: {lot.deadline ? new Date(lot.deadline).toLocaleDateString('pt-BR') : 'Sem prazo'}</span>
                        <span className="font-mono">Pedido: #{lot.production_orders?.order_code || lot.order_id || 'N/A'}</span>
                      </div>

                      <div className="flex items-center gap-2">
                        <Button
                          size="sm"
                          onClick={() => {
                            setSelectedOrderId(lot.id);
                            setActiveVolumeId(null);
                          }}
                          className={cn(
                            'w-full text-xs font-semibold h-8 rounded-lg',
                            isSelected
                              ? 'bg-primary hover:bg-primary/90 text-primary-foreground'
                              : 'bg-secondary hover:bg-secondary/80 text-foreground'
                          )}
                        >
                          {isSelected ? 'Lote Ativo' : 'Abrir Lote'}
                        </Button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )
          )}
          {(activeTab === 'covers' ? hasMoreCovers : hasMoreLots) && <div className="lf-operation-load-more"><p>A busca considera os registros carregados.</p><Button variant="outline" disabled={loadingMoreCovers || loadingMoreLots} onClick={() => activeTab === 'covers' ? moreCovers() : moreLots()}>{loadingMoreCovers || loadingMoreLots ? 'Carregando...' : 'Carregar mais registros'}</Button></div>}

        </div>

        {/* Coluna 2: Operação de Volume & Scanner */}
        <div className="standby-operation-center space-y-4">
          {!targetProgressId ? (
            <div className="text-center py-24 border border-dashed border-border/40 bg-card/25 rounded-2xl text-muted-foreground flex flex-col items-center justify-center space-y-3">
              <Package className="w-12 h-12 text-muted-foreground/30" />
              <div>
                <p className="font-bold text-foreground text-sm">
                  {activeTab === 'covers' ? 'Nenhuma capa selecionada' : 'Nenhum lote selecionado'}
                </p>
                <p className="text-xs text-muted-foreground mt-1 max-w-[280px] mx-auto">
                  {activeTab === 'covers' ? 'Abra uma capa de cliente na lista ao lado para iniciar.' : 'Abra um lote individual na lista ao lado para iniciar.'}
                </p>
              </div>
            </div>
          ) : (
            <div className="space-y-4">

              {/* Header do lote / capa ativo */}
              <div className="bg-card border border-border/60 rounded-2xl p-4 flex flex-col md:flex-row md:items-center justify-between gap-4 shadow-sm">
                <div>
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="text-[10px] text-muted-foreground uppercase font-bold tracking-wider">Destinatário</span>
                    <Badge variant="outline" className="text-[9px] bg-secondary/35 text-foreground py-0.5">
                      {activeTab === 'covers' ? 'Capa Multi-Lote' : 'Lote Único'}
                    </Badge>
                  </div>
                  <h2 className="font-extrabold text-foreground text-lg mt-0.5">
                    {activeTab === 'covers' ? selectedCover?.customer_name_exact : selectedLot?.production_orders?.customer_name}
                  </h2>
                  <p className="text-xs text-muted-foreground mt-0.5 font-mono">
                    {activeTab === 'covers' ? 'Capa' : 'Lote'}: {activeTab === 'covers' ? selectedCover?.cover_code : selectedLot?.lot_code}
                  </p>
                </div>

                <div className="flex items-center gap-2.5">
                  <div className="text-right">
                    <span className="text-[10px] text-muted-foreground uppercase font-bold tracking-wider block">Progresso Embalagem</span>
                    <strong className="text-foreground text-base tabular-nums">{progressData?.percent || 0}%</strong>
                  </div>
                  {!readOnly && <Button
                    onClick={handleCreateVolume}
                    disabled={readOnly}
                    className="bg-primary hover:bg-primary/90 text-primary-foreground rounded-xl h-10 font-bold px-4 gap-1.5"
                  >
                    <Plus className="w-4 h-4" /> Criar Volume
                  </Button>}
                </div>
              </div>

              {/* Exibir Lotes Separados e Progresso (Somente em Modo Capa) */}
              {activeTab === 'covers' && selectedCover?.lots && (
                <div className="bg-card border border-border/40 rounded-2xl p-4 space-y-3">
                  <h4 className="text-xs font-bold text-muted-foreground uppercase tracking-wider flex items-center gap-1.5">
                    <Layers className="w-3.5 h-3.5" /> Lotes integrados nesta capa
                  </h4>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    {selectedCover.lots.map(lot => (
                      <div key={lot.id} className="p-3 rounded-xl bg-secondary/30 border border-border/40 flex flex-col justify-between space-y-1.5">
                        <div className="flex justify-between items-center">
                          <span className="font-bold text-xs text-foreground">{lot.lot_code}</span>
                          <Badge className="text-[9px] bg-[#2d9c4a]/10 text-[#2d9c4a] border-0">{LOT_STATUS_LABELS[lot.status] || 'Situação não informada'}</Badge>
                        </div>
                        <div className="flex justify-between text-[10px] text-muted-foreground">
                          <span>Peças: {lot.planned_quantity}</span>
                          <span>Faltam: {lot.pending_quantity}</span>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Seção de Volumes Ativos */}
              {isLoadingProgress ? (
                <div className="flex items-center gap-2.5 py-6 text-sm text-muted-foreground">
                  <RefreshCw className="w-4 h-4 animate-spin" /> Carregando volumes...
                </div>
              ) : progressData?.volumes?.length === 0 ? (
                <div className="text-center py-10 border border-dashed border-border/40 rounded-2xl text-muted-foreground bg-card/20">
                  <Box className="w-8 h-8 mx-auto mb-2 opacity-35" />
                  <p className="text-xs font-semibold">Nenhum volume aberto nesta capa</p>
                  <p className="text-[10px] text-muted-foreground mt-1">Clique em "Criar Volume" para iniciar a bipagem.</p>
                </div>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-3 gap-4">

                  {/* Fila de Volumes */}
                  <div className="md:col-span-1 space-y-1.5 max-h-[35vh] overflow-y-auto pr-1">
                    {progressData?.volumes?.map(v => (
                      <button
                        key={v.id}
                        onClick={() => {
                          setActiveVolumeId(v.id);
                          setScanFeedback(null);
                        }}
                        className={cn(
                          'w-full text-left p-2.5 rounded-xl border flex items-center justify-between transition-all duration-150',
                          activeVolumeId === v.id
                            ? 'border-emerald-500/50 bg-emerald-500/5 shadow-sm'
                            : 'border-border/50 bg-card hover:border-border/80'
                        )}
                      >
                        <div className="flex items-center gap-2">
                          <Box className={cn('w-4 h-4', v.status === 'closed' ? 'text-emerald-500' : 'text-muted-foreground')} />
                          <span className="text-xs font-bold text-foreground">Vol. {v.volume_code.substring(v.volume_code.lastIndexOf('-V') + 2)}</span>
                        </div>
                        <Badge className={cn(
                          'text-[9px] px-1.5 py-0.5 rounded border-0',
                          v.status === 'closed' ? 'bg-emerald-500 text-white' : 'bg-secondary text-foreground'
                        )}>
                          {v.status === 'closed' ? 'Lacre' : 'Aberto'}
                        </Badge>
                      </button>
                    ))}
                  </div>

                  {/* Detalhe do Volume Selecionado */}
                  <div className="md:col-span-2 border border-border/60 bg-card rounded-2xl p-4 space-y-4 relative flex flex-col justify-between">
                    {activeVolume ? (
                      <>
                        <div className="flex justify-between items-start gap-2 flex-wrap pb-2 border-b border-border/40">
                          <div>
                            <span className="text-[10px] text-muted-foreground font-bold uppercase tracking-wider block">Volume Selecionado</span>
                            <span className="font-extrabold text-foreground text-sm">{activeVolume.volume_code}</span>
                          </div>

                          <div className="flex gap-1.5">
                            <Button
                              size="sm"
                              variant="outline"
                              className="text-[10px] h-7 px-2.5 rounded-lg border-border/60"
                              onClick={() => handlePrintLabel(activeVolume)}
                            >
                              Imprimir
                            </Button>
                            {activeVolume.status === 'open' ? (
                              <Button
                                size="sm"
                                className="bg-primary hover:bg-primary/90 text-primary-foreground text-[10px] h-7 px-2.5 rounded-lg gap-1"
                                disabled={readOnly}
                                onClick={() => { if (!readOnly) closeVolume(activeVolume.id).then(() => { refetchProgress(); refetchItems(); }).catch(error => toast.error(error.message)); }}
                              >
                                <Lock className="w-3 h-3" /> Fechar
                              </Button>
                            ) : (
                              <Button
                                size="sm"
                                variant="destructive"
                                className="text-[10px] h-7 px-2.5 rounded-lg gap-1"
                                disabled={readOnly}
                                onClick={() => { if (!readOnly) reopenVolumeWithPermission(activeVolume.id).then(() => { refetchProgress(); refetchItems(); }).catch(error => toast.error(error.message)); }}
                              >
                                <Unlock className="w-3 h-3" /> Reabrir
                              </Button>
                            )}
                          </div>
                        </div>

                        {/* Scanner e Feedback */}
                        {activeVolume.status === 'open' ? (
                          <div className="space-y-3">
                            <form onSubmit={handleScanSubmit} className="flex gap-2">
                              <div className="relative flex-1">
                                <QrCode className="absolute left-3 top-2.5 w-4 h-4 text-muted-foreground animate-pulse" />
                                <Input
                                  ref={scannerInputRef}
                                  aria-label="Código da peça para embalagem"
                                  placeholder="BIPE O CÓDIGO DA PEÇA..."
                                  value={barcodeInput}
                                  onChange={(e) => setBarcodeInput(e.target.value)}
                                  className="pl-9 h-9 text-xs font-mono uppercase bg-secondary/25 border-border/60 focus:border-[#76FB91]/60 focus:ring-1 focus:ring-[#76FB91]/20 rounded-xl"
                                  disabled={readOnly || isSubmittingScan}
                                  autoFocus
                                />
                              </div>
                              <Button
                                type="submit"
                                aria-label="Adicionar peça informada ao volume"
                                size="sm"
                                className="bg-primary hover:bg-primary/90 text-primary-foreground h-9 px-3.5 rounded-xl font-bold"
                                disabled={readOnly || isSubmittingScan || !barcodeInput.trim()}
                              >
                                {isSubmittingScan ? <RefreshCw className="w-4 h-4 animate-spin" /> : <Play className="w-4 h-4" />}
                              </Button>
                            </form>

                            {scanFeedback && (
                              <div className={cn(
                                'p-3 rounded-xl border text-xs font-medium flex items-start gap-2.5 transition-all duration-200 animate-in fade-in slide-in-from-bottom-2',
                                scanFeedback.type === 'success'
                                  ? 'bg-emerald-500/10 border-emerald-500/20 text-emerald-700 dark:text-emerald-400'
                                  : 'bg-rose-500/10 border-rose-500/20 text-rose-700 dark:text-rose-400'
                              )}>
                                <div className="space-y-0.5">
                                  <p className="font-bold">{scanFeedback.type === 'success' ? '✔ Leitura Confirmada' : '✖ Erro de Validação'}</p>
                                  <p className="text-[10px] opacity-80 leading-relaxed font-normal">{scanFeedback.message}</p>
                                </div>
                              </div>
                            )}
                          </div>
                        ) : (
                          <div className="bg-emerald-500/5 border border-emerald-500/20 text-emerald-600 rounded-xl p-3 flex items-center gap-2 text-xs">
                            <CheckCircle className="w-4 h-4 shrink-0" />
                            <span>Volume selado.</span>
                          </div>
                        )}

                        {/* Relação de Peças Embaladas neste Volume */}
                        <div className="space-y-2">
                          <span className="text-[10px] font-bold text-muted-foreground uppercase tracking-wider block">Itens no Volume ({activeVolumeItems.length})</span>
                          {activeVolumeItems.length === 0 ? (
                            <p className="text-[11px] text-muted-foreground italic">Nenhuma peça embalada neste volume.</p>
                          ) : (
                            <div className="space-y-1 max-h-[15vh] overflow-y-auto pr-1">
                              {activeVolumeItems.map(item => (
                                <div
                                  key={item.id}
                                  className="flex items-center justify-between gap-2 p-2 bg-secondary/35 hover:bg-secondary/65 rounded-lg text-xs"
                                >
                                  <p className="font-bold text-foreground truncate">{item.production_pieces?.piece_name}</p>
                                  {activeVolume.status === 'open' && (
                                    <button disabled={readOnly} aria-label="Remover peça do volume" onClick={() => handleRemoveItem(item.id)} className="text-muted-foreground hover:text-red-500 disabled:opacity-40"><Trash2 className="w-3.5 h-3.5" /></button>
                                  )}
                                </div>
                              ))}
                            </div>
                          )}
                        </div>
                      </>
                    ) : (
                      <div className="text-center py-10 text-muted-foreground">
                        <Box className="w-6 h-6 mx-auto mb-2 opacity-30" />
                        <p className="text-xs font-semibold">Selecione ou crie um volume</p>
                      </div>
                    )}
                  </div>
                </div>
              )}

              {/* Botão de Liberação Completa */}
              {progressData && (
                <div className="pt-2 border-t border-border/40 flex justify-between items-center gap-3 flex-wrap">
                  <div className="text-xs text-muted-foreground">
                    {progressData.percent === 100 ? (
                      <span className="text-emerald-500 font-bold">✔ Capa totalmente embalada. Pronto para liberação.</span>
                    ) : (
                      <span>Ainda faltam {progressData.totalExpected - progressData.totalPacked} peças para finalizar a embalagem.</span>
                    )}
                  </div>

                  <Button
                    onClick={handleReleaseToShipping}
                    disabled={readOnly || progressData.percent < 100 || progressData.totalExpected === 0}
                    className={cn(
                      'gap-2 rounded-xl h-10 font-bold px-5 text-white',
                      progressData.percent === 100
                        ? 'bg-emerald-600 hover:bg-emerald-700 animate-bounce'
                        : 'bg-secondary text-muted-foreground cursor-not-allowed border border-border/60 hover:bg-secondary'
                    )}
                  >
                    <Truck className="w-4 h-4" /> Liberar para Expedição
                  </Button>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Coluna 3: Checklist de Peças */}
        <div className="standby-operation-checklist bg-card border border-border/60 rounded-2xl p-4 space-y-4">
          <div className="flex justify-between items-center">
            <h3 className="text-xs font-bold text-muted-foreground uppercase tracking-wider">Relação de Peças</h3>
            <Badge variant="outline" className="text-[10px] bg-secondary/20">{filteredPieces.length}</Badge>
          </div>

          <div className="relative">
            <Search className="absolute left-3 top-2.5 w-3.5 h-3.5 text-muted-foreground" />
            <Input
              aria-label="Buscar peça da capa ou lote"
              placeholder="Buscar peça..."
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              className="pl-9 h-9 text-xs rounded-xl"
            />
          </div>

          {!targetProgressId ? (
            <div className="text-center py-10 text-muted-foreground text-xs italic">
              {activeTab === 'covers' ? 'Selecione uma capa para carregar as peças.' : 'Selecione um lote para carregar as peças.'}
            </div>
          ) : isLoadingChecklist ? (
            <div className="flex items-center justify-center py-10 text-muted-foreground gap-2">
              <RefreshCw className="w-4 h-4 animate-spin text-primary" />
              <span className="text-xs">Carregando checklist...</span>
            </div>
          ) : filteredPieces.length === 0 ? (
            <p className="text-xs text-muted-foreground italic text-center py-6">Nenhuma peça encontrada.</p>
          ) : (
            <div className="lf-operation-piece-table"><table><thead><tr><th>#</th><th>Cód. peça</th><th>Descrição</th><th>Dimensões (mm)</th><th>Status</th></tr></thead><tbody>
              {filteredPieces.map((piece, index) => {
                const inVolume = activeVolumeItems.some(item => item.piece_id === piece.id);
                const isPacked = inVolume || piece.status === 'packed';
                const dimensions = [piece.length || piece.height, piece.width, piece.thickness].filter(value => Number(value) > 0).map(value => Number(value).toLocaleString('pt-BR')).join(' × ');
                return <tr key={piece.id}><td>{String(index + 1).padStart(2, '0')}</td><td>{piece.piece_uid || '—'}</td><td>{piece.piece_name || 'Sem descrição'}</td><td>{dimensions || '—'}</td><td><span data-state={isPacked ? 'included' : 'pending'}>{isPacked ? <CheckCircle /> : <AlertCircle />}{inVolume ? 'Incluída' : isPacked ? 'Embalada' : 'Pendente'}</span></td></tr>;
              })}
            </tbody></table></div>
          )}
        </div>
      </div>
      {!readOnly && <details className="standby-operation-context"><summary>Indicadores da fila e fluxo de produção</summary><div className="standby-operation-metrics"><ReferenceMetric label="Aguardando embalagem" value={kpis.waiting} icon={Layers} tone="blue" /><ReferenceMetric label="Em embalagem" value={kpis.inProgress} icon={Package} tone="amber" /><ReferenceMetric label="Peças pendentes" value={kpis.pendingPieces} icon={AlertCircle} tone="rose" /><ReferenceMetric label="Volumes fechados" value={kpis.totalVolumes} icon={Box} tone="violet" /><ReferenceMetric label="Prontos para expedição" value={kpis.packed} icon={CheckCircle} tone="green" /></div><p>PCP → Produção → Embalagem → Expedição → Concluído</p></details>}
    </div>
  );
}

