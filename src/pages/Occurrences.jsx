import '@/styles/settings-quality.css';
import { useState, useMemo, useRef } from 'react';
import { base44 } from '@/lib/localDb';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { format } from 'date-fns';
import { AlertOctagon } from 'lucide-react';
import { useCells } from '@/hooks/useCells';
import { Button } from '@/components/ui/button';
import OccurrenceForm from '@/components/occurrences/OccurrenceForm';
import ParetoChart from '@/components/occurrences/ParetoChart';
import RecentOccurrences from '@/components/occurrences/RecentOccurrences';
import ExportOccurrencesButton from '@/components/occurrences/ExportOccurrencesButton';
import { ReferencePageHeader as PageHeader, ReferenceMetric } from '@/components/design/ReferencePage';
import { useAuth } from '@/lib/AuthContext';
import { usePageAccess } from '@/hooks/usePageAccess';
import PageInsightsButton from '@/components/reports/PageInsightsButton';
import { occurrencePageInsights } from '@/lib/pageInsights';

export default function Occurrences() {
  const { canEdit, guardMutation } = usePageAccess('/ocorrencias');
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const [saving, setSaving] = useState(false);
  const chartRef = useRef(null);

  // Filtros de visualização e exportação
  const [date, setDate] = useState(format(new Date(), 'yyyy-MM-dd'));
  const [cell, setCell] = useState('all');
  const [shift, setShift] = useState('all');

  const { activeCells } = useCells();
  const cellsList = useMemo(() => activeCells.map((c) => c.name), [activeCells]);

  const { data: occurrences = [], isFetching, isError } = useQuery({
    queryKey: ['occurrences', date, cell, shift],
    queryFn: () => base44.entities.Occurrence.filter({
      date,
      ...(cell !== 'all' ? { cell } : {}),
      ...(shift !== 'all' ? { shift } : {}),
    }, '-created_date'),
    initialData: [],
  });

  // Filtra as ocorrências dinamicamente para os componentes da tela
  const filteredOccurrences = useMemo(() => {
    return occurrences.filter((o) => {
      if (date && o.date !== date) return false;
      if (cell !== 'all' && o.cell !== cell) return false;
      if (shift !== 'all' && o.shift !== shift) return false;
      return true;
    });
  }, [occurrences, date, cell, shift]);

  const create = useMutation({
    mutationFn: guardMutation((payload) => base44.entities.Occurrence.create(payload)),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['occurrences'] });
      toast.success('Ocorrência registrada');
    },
    onError: () => toast.error('Falha ao registrar ocorrência'),
  });

  const remove = useMutation({
    mutationFn: guardMutation((id) => base44.entities.Occurrence.delete(id)),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['occurrences'] });
      toast.success('Ocorrência removida');
    },
  });

  const handleSubmit = async (payload) => {
    setSaving(true);
    try {
      // Auto preenche a data atual se não informada pelo formulário
      await create.mutateAsync({
        date: date,
        ...payload
      });
      return true;
    } catch {
      // O aviso de falha vem do onError da mutação; o formulário mantém os dados.
      return false;
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="reference-page reference-occurrences mx-auto max-w-[1700px] p-4 sm:p-6 lg:p-8 space-y-4">
      <PageHeader
        title="Ocorrências e Paradas"
        description="Registre paradas não planejadas e priorize melhorias com o gráfico de Pareto."
        icon={AlertOctagon}
        actions={<PageInsightsButton title="Insights das Ocorrências" contextLabel={`${date.split('-').reverse().join('/')} · ${cell === 'all' ? 'Todas as células' : cell} · ${shift === 'all' ? 'Todos os turnos' : shift}`} revision={`${date}/${cell}/${shift}`} disabled={isFetching || isError} generate={() => occurrencePageInsights(filteredOccurrences)} />}
      />

      <div className="lf-reference-metrics">
        <ReferenceMetric icon={AlertOctagon} label="Ocorrências no recorte" value={isFetching && !filteredOccurrences.length ? '—' : filteredOccurrences.length} caption="Data, célula e turno selecionados" tone="amber" />
        <ReferenceMetric icon={AlertOctagon} label="Células com registro" value={new Set(filteredOccurrences.map(item => item.cell).filter(Boolean)).size} caption="Somente ocorrências carregadas" tone="cyan" />
        <ReferenceMetric icon={AlertOctagon} label="Motivos registrados" value={new Set(filteredOccurrences.map(item => item.reason).filter(Boolean)).size} caption="Classificações distintas" tone="violet" />
      </div>
      {/* Painel Coesivo de Filtros Industriais */}
      <div className="flex flex-col sm:flex-row sm:items-end flex-wrap gap-4 sm:gap-6 bg-card p-4 sm:p-5 rounded-2xl border border-border/60 shadow-sm w-full">
        <div className="space-y-1.5 w-full sm:w-auto">
          <span className="text-xs font-semibold text-muted-foreground uppercase tracking-wider">Dia das Ocorrências</span>
          <input 
            type="date"
            aria-label="Dia das ocorrências"
            value={date} 
            onChange={(e) => setDate(e.target.value)} 
            className="flex h-9 w-full sm:w-[160px] rounded-lg border border-input bg-transparent px-3 py-1 text-sm shadow-sm transition-colors file:border-0 file:bg-transparent file:text-sm file:font-medium placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50"
          />
        </div>

        <div className="space-y-1.5 w-full sm:w-auto max-w-full overflow-hidden">
          <span className="text-xs font-semibold text-muted-foreground uppercase tracking-wider block">Filtrar por Célula</span>
          <div className="flex gap-1 bg-muted p-1 rounded-lg border border-border/40 overflow-x-auto max-w-full scrollbar-none whitespace-nowrap">
            <Button 
              variant={cell === 'all' ? 'default' : 'ghost'} 
              size="sm" 
              onClick={() => setCell('all')}
              className="h-7 text-xs rounded-md px-3 font-medium transition-all shrink-0"
            >
              Todas
            </Button>
            {cellsList.map((c) => (
              <Button 
                key={c}
                variant={cell === c ? 'default' : 'ghost'} 
                size="sm" 
                onClick={() => setCell(c)}
                className="h-7 text-xs rounded-md px-3 font-medium transition-all shrink-0"
              >
                {c}
              </Button>
            ))}
          </div>
        </div>

        <div className="space-y-1.5 w-full sm:w-auto max-w-full overflow-hidden">
          <span className="text-xs font-semibold text-muted-foreground uppercase tracking-wider block">Filtrar por Turno</span>
          <div className="flex gap-1 bg-muted p-1 rounded-lg border border-border/40 overflow-x-auto max-w-full scrollbar-none whitespace-nowrap">
            <Button 
              variant={shift === 'all' ? 'default' : 'ghost'} 
              size="sm" 
              onClick={() => setShift('all')}
              className="h-7 text-xs rounded-md px-3 font-medium transition-all shrink-0"
            >
              Todos
            </Button>
            {['1º Turno', '2º Turno', '3º Turno'].map((s) => (
              <Button 
                key={s}
                variant={shift === s ? 'default' : 'ghost'} 
                size="sm" 
                onClick={() => setShift(s)}
                className="h-7 text-xs rounded-md px-3 font-medium transition-all shrink-0"
              >
                {s}
              </Button>
            ))}
          </div>
        </div>
        
        <div className="w-full sm:w-auto sm:ml-auto flex justify-end">
          <ExportOccurrencesButton 
            occurrences={occurrences} 
            date={date} 
            cell={cell} 
            shift={shift} 
            chartEl={chartRef.current} 
            generatedBy={user?.name || user?.email || ''}
          />
        </div>
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-3 gap-6">
        <div className="xl:col-span-1">
          {canEdit ?
          <OccurrenceForm onSubmit={handleSubmit} saving={saving} />
          : <p className="rounded-xl border p-4 text-sm text-muted-foreground">Somente consulta. O registro de ocorrências não está autorizado.</p>}
        </div>
        <div ref={chartRef} className="xl:col-span-2">
          <ParetoChart occurrences={filteredOccurrences} />
        </div>
      </div>

      <RecentOccurrences occurrences={filteredOccurrences} readOnly={!canEdit} onDelete={(id) => remove.mutate(id)} />
    </div>
  );
}
