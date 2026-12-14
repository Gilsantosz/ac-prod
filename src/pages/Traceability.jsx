import { toast } from 'sonner';
import { useState, useEffect, useMemo } from 'react';
import { format } from 'date-fns';
import '@/styles/block1-history.css';
import '@/styles/block2-history-search.css';
import { useSectorWorkspace } from '@/components/sectors/SectorWorkspace';
import { useSearchParams } from 'react-router-dom';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import '@/styles/kanban-design.css';
import { useTraceability } from '@/hooks/useTraceability';
import LotKanban from '@/components/traceability/LotKanban';
import LotSearch from '@/components/traceability/LotSearch';
import LotTimeline from '@/components/traceability/LotTimeline';
import UpdateKpiModal from '@/components/traceability/UpdateKpiModal';
import KanbanKpiCards from '@/components/traceability/KanbanKpiCards';
import KanbanTvMode from '@/components/traceability/KanbanTvMode';
import { computeBoardKpis, summarizeLot } from '@/components/traceability/kanbanModel';

import {
  LayoutGrid,
  Search,
  RefreshCw,
  TrendingUp, Box, Columns3, List, MonitorPlay,
} from 'lucide-react';

import { Button } from '@/components/ui/button';
import { ReferencePage, ReferencePageHeader } from '@/components/design/ReferencePage';
import { cn } from '@/lib/utils';

export default function Traceability() {
  const trace = useTraceability();
  const searchWorkspace = useSectorWorkspace();
  const [searchShift, setSearchShift] = useState('all');
  const [searchCell, setSearchCell] = useState('all');
  const [searchOptions, setSearchOptions] = useState({ shifts: [], cells: [] });
  useEffect(() => { setSearchShift('all'); setSearchCell('all'); }, [searchWorkspace?.context?.id, searchWorkspace?.context?.generation]);
  const [searchParams, setSearchParams] = useSearchParams();
  const [isKpiModalOpen, setIsKpiModalOpen] = useState(false);
  const [historySector, setHistorySector] = useState('all');
  const [historyShift, setHistoryShift] = useState('all');
  const [historyShiftOptions, setHistoryShiftOptions] = useState([]);
  const [historyUntil, setHistoryUntil] = useState(() => format(new Date(), 'yyyy-MM-dd'));
  const sectors = [...new Map(trace.lots.data.filter(lot => lot.sector_id).map(lot => [lot.sector_id, { id: lot.sector_id, name: lot.sector_name || lot.sectors?.name || 'Setor atual' }])).values()];
  const shifts = [...new Set([...historyShiftOptions, ...trace.lots.data.flatMap(lot => lot.production_stage_readings || []).map(reading => String(reading.shift_id ?? reading.shift_number ?? reading.shift ?? reading.turno ?? '')).filter(Boolean)])].sort();
  const timelineTrace = { ...trace, lots: { ...trace.lots, data: historySector === 'all' ? trace.lots.data : trace.lots.data.filter(lot => lot.sector_id === historySector) } };
  useEffect(() => { if (historyShift !== 'all' && !shifts.includes(historyShift)) setHistoryShift('all'); }, [historyShift, shifts]);
  const requestedTab = searchParams.get('tab');
  const activeTab = ['kanban', 'search', 'timeline', 'overview'].includes(requestedTab)
    ? requestedTab
    : 'kanban';

  const handleTabChange = (value) => {
    setSearchParams(value === 'kanban' ? {} : { tab: value }, {
      replace: true,
    });
  };

  const boardConfirmed = Boolean(trace.lots.dataUpdatedAt);
  const [boardFilter, setBoardFilter] = useState('all');
  const boardKpis = useMemo(() => {
    const now = Date.now();
    return computeBoardKpis(trace.lots.data.map(lot => summarizeLot(lot, now)));
  }, [trace.lots.data, trace.lots.dataUpdatedAt]);
  const tvMode = searchParams.get('tv') === '1';
  const openTvMode = () => {
    setSearchParams({ tv: '1' }, { replace: true });
    document.documentElement.requestFullscreen?.().catch(() => {});
  };
  const closeTvMode = () => {
    setSearchParams({}, { replace: true });
    if (document.fullscreenElement) document.exitFullscreen?.().catch(() => {});
  };
  const filterBoard = (value) => {
    setBoardFilter(value);
    if (activeTab !== 'kanban') handleTabChange('kanban');
  };

  return (
    <ReferencePage className={`lf-kanban-workspace ${activeTab === 'timeline' ? 'lf-block1-history-page' : activeTab === 'search' ? 'lf-block2-search-page' : ''}`} data-reference-page="kanban">
      <ReferencePageHeader eyebrow={activeTab === 'search' ? 'Kanban' : 'Produção'} title={activeTab === 'search' ? 'Buscar' : 'Kanban'}
        description={activeTab === 'timeline' || activeTab === 'search' ? undefined : 'Acompanhe cada lote e peça em tempo real — do Promob à expedição.'} icon={activeTab === 'search' ? Box : LayoutGrid}
        filters={activeTab === 'search' ? <><select aria-label="Setor da busca" value={searchWorkspace?.context?.id || ''} disabled={searchWorkspace?.switching || !searchWorkspace?.sectors?.length} onChange={event => searchWorkspace.changeSector(event.target.value)}>{(searchWorkspace?.sectors?.length ? searchWorkspace.sectors : [searchWorkspace?.context].filter(Boolean)).map(sector => <option key={sector.id} value={sector.id}>{sector.name || 'Setor atual'}</option>)}</select><select aria-label="Turno da busca" value={searchShift} onChange={event => setSearchShift(event.target.value)}><option value="all">Todos os turnos</option>{searchOptions.shifts.map(shift => <option key={shift} value={shift}>{/^\d+$/.test(shift) ? `${shift}º Turno` : shift}</option>)}</select><select aria-label="Célula da busca" value={searchCell} onChange={event => setSearchCell(event.target.value)}><option value="all">Todas as células</option>{[...new Set([...(searchWorkspace?.context?.cells || []).map(cell => cell.name),...searchOptions.cells])].filter(Boolean).map(cell => <option key={cell} value={cell}>{cell}</option>)}</select></> : activeTab === 'timeline' && <><select aria-label="Setor do histórico" value={historySector} onChange={event => setHistorySector(event.target.value)}><option value="all">Todos os setores</option>{sectors.map(sector => <option key={sector.id} value={sector.id}>{sector.name}</option>)}</select><select aria-label="Turno do histórico" value={historyShift} onChange={event => setHistoryShift(event.target.value)}><option value="all">Todos os turnos</option>{shifts.map(shift => <option key={shift} value={shift}>{/^\d+$/.test(shift) ? `${shift}º Turno` : shift}</option>)}</select><input type="date" aria-label="Histórico até" value={historyUntil} onChange={event => setHistoryUntil(event.target.value)} /></>}
        actions={activeTab !== 'timeline' && activeTab !== 'search' && <><span className="text-xs text-muted-foreground">{trace.lots.isFetching ? 'Atualizando…' : trace.lots.dataUpdatedAt ? `Atualizado às ${new Date(trace.lots.dataUpdatedAt).toLocaleTimeString('pt-BR')}` : 'Aguardando consulta'}</span>
          <Button variant="outline" size="sm" disabled={trace.lots.isFetching} onClick={() => trace.refetch().catch(e => toast.error(e?.message || 'Falha ao atualizar indicadores.'))} aria-label="Atualizar dados agora"><RefreshCw className={cn('mr-2 h-4 w-4', trace.lots.isFetching && 'animate-spin')} />Atualizar</Button>
          <Button variant="outline" size="sm" onClick={openTvMode}><MonitorPlay className="mr-2 h-4 w-4" />Modo TV</Button>
          <Button size="sm" onClick={() => setIsKpiModalOpen(true)}><TrendingUp className="mr-2 h-4 w-4" />Atualizar KPIs</Button></>} />
      {trace.lots.isError && <p role="alert" className="text-sm text-destructive">Falha na última atualização. Os valores podem estar desatualizados; tente atualizar novamente.</p>}
      {activeTab !== 'timeline' && activeTab !== 'search' && <details className="lf-kanban-summary" open={activeTab === 'kanban' || activeTab === 'overview'} key={activeTab}>
        <summary>Resumo dos lotes</summary>
        <KanbanKpiCards
          kpis={boardKpis}
          ready={boardConfirmed}
          unavailableCaption={trace.lots.isError ? 'Consulta indisponível' : 'Aguardando consulta'}
          filter={boardFilter}
          onFilter={filterBoard}
        />
      </details>}

      {/* ── Abas de Navegação ────────────────────────────────────────── */}
      <Tabs
        value={activeTab}
        onValueChange={handleTabChange}
        className="space-y-3"
      >
        <div className="kanban-tabs">
          <TabsList className="lf-reference-tabs">
            {activeTab === 'search' ? <><TabsTrigger key="search" value="search" aria-label="Buscar"><Search />Buscar</TabsTrigger><TabsTrigger key="kanban" value="kanban" aria-label="Kanban"><Columns3 />Kanban</TabsTrigger><TabsTrigger key="timeline" value="timeline" aria-label="Lotes"><List />Lotes</TabsTrigger></> : <>

            <TabsTrigger key="overview" value="overview">Visão Geral</TabsTrigger>
            <TabsTrigger
              key="kanban"
              value="kanban" aria-label="Kanban"
              className="gap-2 text-xs sm:text-sm px-4 py-2 rounded-xl data-[state=active]:bg-background data-[state=active]:shadow-sm"
            >
              Quadro
            </TabsTrigger>

            <TabsTrigger
              key="timeline"
              value="timeline"
              className="gap-2 text-xs sm:text-sm px-4 py-2 rounded-xl data-[state=active]:bg-background data-[state=active]:shadow-sm"
            >
              Histórico
            </TabsTrigger>
            <TabsTrigger
              key="search"
              value="search" aria-label="Buscar"
              className="gap-2 text-xs sm:text-sm px-4 py-2 rounded-xl data-[state=active]:bg-background data-[state=active]:shadow-sm"
            >
              <Search className="w-4 h-4 text-blue-500" /><span className={activeTab === 'timeline' ? 'sr-only' : ''}>Buscar</span>
            </TabsTrigger>
            </>}
          </TabsList>
        </div>

<TabsContent value="overview"><div className="lf-reference-toolbar"><Button variant="outline" onClick={() => handleTabChange('search')}><Search className="mr-2 h-4 w-4" />Buscar peças e lotes</Button><Button variant="outline" onClick={() => handleTabChange('kanban')}>Abrir quadro de produção</Button></div></TabsContent>
        <TabsContent value="kanban">
          <LotKanban trace={trace} filter={boardFilter} onFilterChange={setBoardFilter} />
        </TabsContent>

        <TabsContent value="search">
          <LotSearch filters={{shift:searchShift,cell:searchCell}} onAvailableFilters={setSearchOptions} />
        </TabsContent>

        <TabsContent value="timeline">
          <LotTimeline trace={timelineTrace} onAvailableShifts={setHistoryShiftOptions} filters={{ shift: historyShift, until: historyUntil }} />
        </TabsContent>
      </Tabs>

      {/* ── Indicador do Rodapé e Espaçamento para Barra Horizontal ─── */}
      {activeTab === 'kanban' && (
        <div className="flex flex-wrap items-center justify-center gap-2 pt-6 text-xs font-medium text-muted-foreground/60 select-none border-t border-border/30 mt-8">
          <span>Fim do Kanban</span>
          <span>•</span>
          <span>Arraste um lote para a próxima etapa ou clique nele para ver a rota e agir</span>
        </div>
      )}

      {tvMode && <KanbanTvMode trace={trace} sectorName={searchWorkspace?.context?.name} onExit={closeTvMode} />}

      {/* ── Modal de Atualização de KPIs ────────────────────────────── */}
      <UpdateKpiModal
        open={isKpiModalOpen}
        onClose={() => setIsKpiModalOpen(false)}
        stats={trace.stats}
        updatedAt={trace.lots.dataUpdatedAt}
        onRefresh={trace.refetch}
      />
    </ReferencePage>
  );
}
