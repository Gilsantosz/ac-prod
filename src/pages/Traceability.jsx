import { toast } from 'sonner';
import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import '@/styles/kanban-design.css';
import { useTraceability } from '@/hooks/useTraceability';
import LotKanban from '@/components/traceability/LotKanban';
import LotSearch from '@/components/traceability/LotSearch';
import LotTimeline from '@/components/traceability/LotTimeline';
import UpdateKpiModal from '@/components/traceability/UpdateKpiModal';

import {
  Layers,
  Search,
  GitBranch,
  RefreshCw,
  Clock,
  CheckCircle2,
  Lock,
  TrendingUp,
} from 'lucide-react';

import { Button } from '@/components/ui/button';
import { ReferencePage, ReferencePageHeader, ReferenceMetric } from '@/components/design/ReferencePage';
import { cn } from '@/lib/utils';

export default function Traceability() {
  const trace = useTraceability();
  const [searchParams, setSearchParams] = useSearchParams();
  const [isKpiModalOpen, setIsKpiModalOpen] = useState(false);
  const requestedTab = searchParams.get('tab');
  const activeTab = ['kanban', 'search', 'timeline'].includes(requestedTab)
    ? requestedTab
    : 'kanban';

  const handleTabChange = (value) => {
    setSearchParams(value === 'kanban' ? {} : { tab: value }, {
      replace: true,
    });
  };

  const boardConfirmed = Boolean(trace.lots.dataUpdatedAt);
  const totalLots = trace.stats.total || 0;
  const blockedLots = trace.stats.blocked || 0;
  const lateLots = trace.stats.late || 0;
  const completedLots = trace.stats.completed || 0;

  const blockedPercent =
    totalLots > 0 ? Math.round((blockedLots / totalLots) * 100) : 0;
  const latePercent =
    totalLots > 0 ? Math.round((lateLots / totalLots) * 100) : 0;
  const completedPercent =
    totalLots > 0 ? Math.round((completedLots / totalLots) * 100) : 0;

  return (
    <ReferencePage className="lf-kanban-workspace" data-reference-page="kanban">
      <ReferencePageHeader eyebrow={activeTab === 'search' ? 'Kanban' : 'Produção'} title={activeTab === 'search' ? 'Buscar' : 'Kanban'}
        description={activeTab === 'search' ? 'Localize peças, códigos, pedidos e lotes e acompanhe o roteiro produtivo.' : 'Acompanhe cada lote e peça em tempo real — do Promob à expedição.'} icon={Layers}
        actions={<><span className="text-xs text-muted-foreground">{trace.lots.isFetching ? 'Atualizando…' : trace.lots.dataUpdatedAt ? `Atualizado às ${new Date(trace.lots.dataUpdatedAt).toLocaleTimeString('pt-BR')}` : 'Aguardando consulta'}</span>
          <Button variant="outline" size="sm" disabled={trace.lots.isFetching} onClick={() => trace.refetch().catch(e => toast.error(e?.message || 'Falha ao atualizar indicadores.'))} aria-label="Atualizar dados agora"><RefreshCw className={cn('mr-2 h-4 w-4', trace.lots.isFetching && 'animate-spin')} />Atualizar</Button>
          <Button size="sm" onClick={() => setIsKpiModalOpen(true)}><TrendingUp className="mr-2 h-4 w-4" />Atualizar KPIs</Button></>} />
      {trace.lots.isError && <p role="alert" className="text-sm text-destructive">Falha na última atualização. Os valores podem estar desatualizados; tente atualizar novamente.</p>}
      <details className="lf-kanban-summary" open={activeTab === 'kanban'} key={activeTab}>
        <summary>Resumo dos lotes</summary>
        <div className="lf-reference-metrics">
          <ReferenceMetric label="Lotes no painel" value={boardConfirmed ? totalLots : '—'} icon={Layers} caption={!boardConfirmed ? trace.lots.isError ? 'Consulta indisponível' : 'Consultando lotes' : totalLots ? '100% dos lotes carregados' : 'Sem lotes carregados'} />
          <ReferenceMetric label="Bloqueados" value={boardConfirmed ? blockedLots : '—'} icon={Lock} tone="rose" caption={boardConfirmed ? `${blockedPercent}% do total` : 'Aguardando consulta'} />
          <ReferenceMetric label="Em Atraso" value={boardConfirmed ? lateLots : '—'} icon={Clock} tone="amber" caption={boardConfirmed ? `${latePercent}% do total` : 'Aguardando consulta'} />
          <ReferenceMetric label="Concluídos" value={boardConfirmed ? completedLots : '—'} icon={CheckCircle2} tone="green" caption={boardConfirmed ? `${completedPercent}% do total` : 'Aguardando consulta'} />
        </div>
      </details>

      {/* ── Abas de Navegação ────────────────────────────────────────── */}
      <Tabs
        value={activeTab}
        onValueChange={handleTabChange}
        className="space-y-3"
      >
        <div className="kanban-tabs">
          <TabsList className="lf-reference-tabs">
            <TabsTrigger
              value="kanban"
              className="gap-2 text-xs sm:text-sm px-4 py-2 rounded-xl data-[state=active]:bg-background data-[state=active]:shadow-sm"
            >
              <Layers className="w-4 h-4 text-emerald-600" /> Kanban
            </TabsTrigger>
            <TabsTrigger
              value="search"
              className="gap-2 text-xs sm:text-sm px-4 py-2 rounded-xl data-[state=active]:bg-background data-[state=active]:shadow-sm"
            >
              <Search className="w-4 h-4 text-blue-500" /> Buscar
            </TabsTrigger>
            <TabsTrigger
              value="timeline"
              className="gap-2 text-xs sm:text-sm px-4 py-2 rounded-xl data-[state=active]:bg-background data-[state=active]:shadow-sm"
            >
              <GitBranch className="w-4 h-4 text-purple-500" /> Histórico
            </TabsTrigger>
          </TabsList>
        </div>

        <TabsContent value="kanban">
          <LotKanban trace={trace} />
        </TabsContent>

        <TabsContent value="search">
          <LotSearch />
        </TabsContent>

        <TabsContent value="timeline">
          <LotTimeline trace={trace} />
        </TabsContent>
      </Tabs>

      {/* ── Indicador do Rodapé e Espaçamento para Barra Horizontal ─── */}
      {activeTab === 'kanban' && (
        <div className="flex flex-wrap items-center justify-center gap-2 pt-6 text-xs font-medium text-muted-foreground/60 select-none border-t border-border/30 mt-8">
          <span>Fim do Kanban</span>
          <span>•</span>
          <span>Use os botões Voltar e Avançar ou escolha uma etapa</span>
        </div>
      )}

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
