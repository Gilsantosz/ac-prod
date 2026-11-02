import '@/components/users/adminDesignRevision.css';
import { Fragment, useState, useMemo, useEffect } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { cn } from '@/lib/utils';
import { Card } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import {
  Boxes,
  Target,
  CalendarRange,
  Plus,
  Trash2,
  ChevronLeft,
  ChevronRight,
  Factory,
  Pencil,
  Users,
  Search,
  RefreshCw,
  ExternalLink,
  CheckCircle2,
  LayoutGrid,
  List,
} from 'lucide-react';
import { Tabs, TabsList, TabsTrigger, TabsContent } from '@/components/ui/tabs';
import {
  CellIcon,
  CellLabel,
  ShiftLabel,
  UnitBadge,
  DailyTableTitle,
} from '@/components/daily/DailyTableElements';
import '@/components/cells/cellsGoalsDesign.css';
import CellForm from '@/components/cells/CellForm';
import DailyGoalEditor from '@/components/daily/DailyGoalEditor';
import MonthlyGoalsManager from '@/components/monthlygoals/MonthlyGoalsManager';
import { format, addDays, subDays, parseISO } from 'date-fns';
import { ptBR } from 'date-fns/locale';
import { toast } from 'sonner';
import { supabase } from '@/lib/supabaseClient';
import { Link, useSearchParams } from 'react-router-dom';
import { groupOperatorsByCells } from '@/lib/selectedSectorPresentation';
import { usePageAccess } from '@/hooks/usePageAccess';

import {
  getCells,
  createCell,
  updateCell,
  deleteCell,
  getWorkstations,
  createWorkstation,
  updateWorkstation,
  deleteWorkstation,
  getEffectiveProductionGoals,
  updateProductionGoal,
  deleteProductionGoal,
  getCellsGoalsSummary,
} from '@/lib/cellsGoalsService';
import {
  getProductionMetricRule,
  getUnitLabel,
  normalizeProductionUnit,
} from '@/lib/productionUnitRules';
import { getCanonicalCellKey } from '@/lib/productionStagePolicyService';

const todayStr = () =>
  new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/Sao_Paulo' }).format(
    new Date(),
  );
const SHIFTS = ['1º Turno', '2º Turno', '3º Turno'];
const fmt = (value) => Number(value ?? 0).toLocaleString('pt-BR');
const cellKey = (value) => getCanonicalCellKey(value);
const initials = (value) =>
  String(value || '')
    .split(/[\s/]+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0])
    .join('')
    .toUpperCase();

export default function CellsAndGoals() {
  const { canEdit, guardMutation } = usePageAccess('/celulas-metas');
  const queryClient = useQueryClient();
  const [searchParams,setSearchParams]=useSearchParams();
  const linkedDate=searchParams.get('date');
  const validLinkedDate=/^\d{4}-\d{2}-\d{2}$/.test(linkedDate||'')&&!Number.isNaN(Date.parse(`${linkedDate}T12:00:00Z`));
  const [activeTab, setActiveTab] = useState(['goals', 'links'].includes(searchParams.get('tab')) ? searchParams.get('tab') : 'cells');
  const [date, setDate] = useState(validLinkedDate?linkedDate:todayStr());
  useEffect(()=>{if(searchParams.get('tab')==='goals')setActiveTab('goals');if(validLinkedDate)setDate(linkedDate);},[searchParams,linkedDate,validLinkedDate]);

  // Modais de Célula
  const [cellDialogOpen, setCellDialogOpen] = useState(false);
  const [cellSaving, setCellSaving] = useState(false);
  const [editingCell, setEditingCell] = useState(null);
  const [detailCell, setDetailCell] = useState(null);

  // Modais de Máquina/Posto
  const [machineDialogOpen, setMachineDialogOpen] = useState(false);
  const [machineSaving, setMachineSaving] = useState(false);
  const [editingMachine, setEditingMachine] = useState(null);

  // Modais e edição de Meta Diária
  const [goalDialogOpen, setGoalDialogOpen] = useState(false);
  const [goalSaving, setGoalSaving] = useState(false);
  const [editingGoal, setEditingGoal] = useState(null);
  const [gCell, setGCell] = useState('');
  const [gShift, setGShift] = useState('1º Turno');
  const [gUnit, setGUnit] = useState('peças');
  const [gTarget, setGTarget] = useState('');
  const [gCapacity, setGCapacity] = useState('');
  const [gDate, setGDate] = useState('');

  // Estados de formulário de Máquina/Posto
  const [mName, setMName] = useState('');
  const [mCell, setMCell] = useState('');
  const [mStation, setMStation] = useState('');
  const [mUnit, setMUnit] = useState('peças');
  const [mActive, setMActive] = useState(true);

  // Filtros e buscas
  const [cellSearch, setCellSearch] = useState('');
  const [cellView, setCellView] = useState('list');
  const [expandedCells, setExpandedCells] = useState({});
  const [cellStatusFilter, setCellStatusFilter] = useState('all');
  const [machineSearch, setMachineSearch] = useState('');

  // ─── CONSULTAS ─────────────────────────────────────────────────────────────

  // Células
  const {
    data: cells = [],
    refetch: refetchCells,
    isLoading: cellsLoading,
    error: cellsError,
  } = useQuery({
    queryKey: ['cells-admin-list'],
    queryFn: getCells,
  });

  // Células ativas (para seletores)
  const activeCells = useMemo(
    () => cells.filter((c) => c.active !== false),
    [cells],
  );

  // Máquinas/Postos
  const {
    data: machines = [],
    refetch: refetchMachines,
    isLoading: machinesLoading,
    error: machinesError,
  } = useQuery({
    queryKey: ['machines-admin-list'],
    queryFn: getWorkstations,
  });

  // Metas efetivas: a última meta cadastrada continua vigente até ser substituída.
  const {
    data: effectiveGoals = [],
    refetch: refetchEffectiveGoals,
    isLoading: effectiveGoalsLoading,
    error: goalsError,
  } = useQuery({
    queryKey: ['production-effective-goals', date],
    queryFn: () => getEffectiveProductionGoals(date),
  });

  // Resumo de KPIs do dia
  const {
    data: summary,
    isLoading: summaryLoading,
    error: summaryError,
    refetch: refetchSummary,
  } = useQuery({
    queryKey: ['cells-goals-summary', date],
    queryFn: () => getCellsGoalsSummary(date),
  });

  // Operadores (para a aba de Vínculos)
  const {
    data: operators = [],
    isLoading: operatorsLoading,
    error: operatorsError,
  } = useQuery({
    queryKey: ['operators-admin-list'],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('operators')
        .select('*')
        .order('name');
      if (error) throw error;
      return data || [];
    },
  });

  const invalidateCellQueries = () => {
    queryClient.invalidateQueries({ queryKey: ['cells-admin-list'] });
    queryClient.invalidateQueries({ queryKey: ['cells'] });
  };

  const invalidateMachineQueries = () => {
    queryClient.invalidateQueries({ queryKey: ['machines-admin-list'] });
    queryClient.invalidateQueries({ queryKey: ['production-machines-admin'] });
    queryClient.invalidateQueries({ queryKey: ['production-machines'] });
  };

  const invalidateGoalQueries = () => {
    queryClient.invalidateQueries({ queryKey: ['people-goal-context'] });
    queryClient.invalidateQueries({ queryKey: ['people-dashboard-sources', 'production'] });
    queryClient.invalidateQueries({ queryKey: ['people-workspace'] });
    queryClient.invalidateQueries({ queryKey: ['production-daily-goals'] });
    queryClient.invalidateQueries({ queryKey: ['production-effective-goals'] });
    queryClient.invalidateQueries({ queryKey: ['productionDailyGoals'] });
    queryClient.invalidateQueries({ queryKey: ['dailyGoals'] });
    queryClient.invalidateQueries({ queryKey: ['cells-goals-summary'] });
  };

  // ─── MUTATIONS ─────────────────────────────────────────────────────────────

  // Células
  const mutationCreateCell = useMutation({
    mutationFn: guardMutation(createCell),
    onSuccess: () => {
      invalidateCellQueries();
      refetchSummary();
      toast.success('Célula cadastrada com sucesso');
      setCellDialogOpen(false);
    },
    onError: (err) => toast.error(`Erro ao cadastrar célula: ${err.message}`),
  });

  const mutationUpdateCell = useMutation({
    mutationFn: guardMutation(({ id, payload }) => updateCell(id, payload)),
    onSuccess: () => {
      invalidateCellQueries();
      invalidateMachineQueries();
      invalidateGoalQueries();
      refetchSummary();
      toast.success('Célula atualizada com sucesso');
      setEditingCell(null);
      setCellDialogOpen(false);
    },
    onError: (err) => toast.error(`Erro ao atualizar célula: ${err.message}`),
  });

  const mutationDeleteCell = useMutation({
    mutationFn: guardMutation(deleteCell),
    onSuccess: () => {
      invalidateCellQueries();
      refetchSummary();
      toast.success('Célula removida com sucesso');
    },
    onError: (err) => toast.error(`Erro ao remover célula: ${err.message}`),
  });

  const mutationToggleCellActive = useMutation({
    mutationFn: guardMutation(({ id, active }) => updateCell(id, { active })),
    onSuccess: () => {
      invalidateCellQueries();
      refetchSummary();
      toast.success('Status da célula atualizado');
    },
    onError: (err) => toast.error(`Erro ao atualizar status: ${err.message}`),
  });

  // Máquinas/Postos
  const mutationCreateMachine = useMutation({
    mutationFn: guardMutation(createWorkstation),
    onSuccess: () => {
      invalidateMachineQueries();
      refetchMachines();
      refetchSummary();
      toast.success('Máquina/Posto cadastrado com sucesso');
      setMachineDialogOpen(false);
    },
    onError: (err) => toast.error(`Erro ao cadastrar posto: ${err.message}`),
  });

  const mutationUpdateMachine = useMutation({
    mutationFn: guardMutation(({ id, payload }) => updateWorkstation(id, payload)),
    onSuccess: () => {
      invalidateMachineQueries();
      refetchMachines();
      refetchSummary();
      toast.success('Máquina/Posto atualizado com sucesso');
      setEditingMachine(null);
      setMachineDialogOpen(false);
    },
    onError: (err) => toast.error(`Erro ao atualizar posto: ${err.message}`),
  });

  const mutationDeleteMachine = useMutation({
    mutationFn: guardMutation(deleteWorkstation),
    onSuccess: () => {
      invalidateMachineQueries();
      refetchMachines();
      refetchSummary();
      toast.success('Máquina/Posto excluído com sucesso');
    },
    onError: (err) => toast.error(`Erro ao excluir posto: ${err.message}`),
  });

  const mutationToggleMachineActive = useMutation({
    mutationFn: guardMutation(({ id, active, name, cell_name, station_name, metric_unit }) =>
      updateWorkstation(id, {
        name,
        cell_name,
        station_name,
        metric_unit,
        active,
      })),
    onSuccess: () => {
      invalidateMachineQueries();
      refetchMachines();
      refetchSummary();
      toast.success('Status do posto atualizado');
    },
    onError: (err) => toast.error(`Erro ao atualizar status: ${err.message}`),
  });

  const refreshGoals = async () => {
    invalidateGoalQueries();
    await Promise.all([refetchEffectiveGoals(), refetchSummary()]);
  };

  // Metas
  const mutationUpdateGoal = useMutation({
    mutationFn: guardMutation(({ id, payload }) => updateProductionGoal(id, payload)),
    onSuccess: async () => {
      await refreshGoals();
      toast.success('Meta diária atualizada com sucesso');
      setGoalDialogOpen(false);
      setEditingGoal(null);
    },
    onError: (err) => toast.error(`Erro ao atualizar meta: ${err.message}`),
  });

  const mutationDeleteGoal = useMutation({
    mutationFn: guardMutation(deleteProductionGoal),
    onSuccess: async () => {
      await refreshGoals();
      toast.success('Meta diária removida com sucesso');
    },
    onError: (err) => toast.error(`Erro ao remover meta: ${err.message}`),
  });

  const openEditGoalDialog = (goal) => {
    setEditingGoal(goal);
    setGCell(goal.cell_name || goal.area_name || '');
    setGShift(goal.shift || '1º Turno');
    setGUnit(goal.metric_unit || 'peças');
    setGTarget(goal.target != null ? String(goal.target) : '');
    setGCapacity(goal.capacity != null ? String(goal.capacity) : '');
    setGDate(goal.date || date);
    setGoalDialogOpen(true);
  };

  const handleGoalSubmit = async (e) => {
    e.preventDefault();
    if (!gCell || !gTarget) {
      toast.error('Informe a célula e o valor da meta.');
      return;
    }
    setGoalSaving(true);
    try {
      const metricUnit = normalizeProductionUnit(gUnit);
      const metricRule = getProductionMetricRule({
        cell: gCell,
        metric_unit: metricUnit,
      });
      const payload = {
        date: gDate || date,
        shift: gShift,
        cell_name: gCell,
        metric_unit: metricUnit,
        metric_unit_label: getUnitLabel(metricUnit),
        metric_name: metricRule.metricName,
        target: Number(gTarget) || 0,
        capacity: Number(gCapacity) || 0,
      };
      if (editingGoal) {
        await mutationUpdateGoal.mutateAsync({ id: editingGoal.id, payload });
      }
    } finally {
      setGoalSaving(false);
    }
  };

  // ─── SUBSCRIÇÕES REALTIME ──────────────────────────────────────────────────

  useEffect(() => {
    // Sincroniza em tempo real alterações das três tabelas principais
    const channel = supabase
      .channel('cells-goals-realtime-page')
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'cells' },
        () => {
          refetchCells();
          refetchSummary();
        },
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'production_machines' },
        () => {
          refetchMachines();
          refetchSummary();
        },
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'production_daily_goals' },
        () => {
          refetchEffectiveGoals();
          refetchSummary();
        },
      )
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  }, [refetchCells, refetchMachines, refetchEffectiveGoals, refetchSummary]);

  // ─── AÇÕES DE FORMULÁRIO ───────────────────────────────────────────────────

  const handleCellSubmit = async (payload) => {
    setCellSaving(true);
    try {
      if (editingCell) {
        await mutationUpdateCell.mutateAsync({ id: editingCell.id, payload });
      } else {
        await mutationCreateCell.mutateAsync(payload);
      }
    } finally {
      setCellSaving(false);
    }
  };

  const openNewMachineDialog = (cellName = '') => {
    setEditingMachine(null);
    setMName('');
    setMCell(cellName || activeCells[0]?.name || '');
    setMStation('');
    setMUnit('peças');
    setMActive(true);
    setMachineDialogOpen(true);
  };

  const openEditMachineDialog = (mach) => {
    setEditingMachine(mach);
    setMName(mach.name || '');
    setMCell(mach.cell_name || '');
    setMStation(mach.station_name || '');
    setMUnit(mach.metric_unit || 'peças');
    setMActive(mach.active !== false);
    setMachineDialogOpen(true);
  };

  const handleMachineSubmit = async (e) => {
    e.preventDefault();
    if (!mName || !mCell) {
      toast.error('Informe o nome da máquina e a célula vinculada.');
      return;
    }

    setMachineSaving(true);
    const payload = {
      name: mName,
      cell_name: mCell,
      station_name: mStation || null,
      metric_unit: mUnit || 'peças',
      active: mActive,
    };

    try {
      if (editingMachine) {
        await mutationUpdateMachine.mutateAsync({
          id: editingMachine.id,
          payload,
        });
      } else {
        await mutationCreateMachine.mutateAsync(payload);
      }
    } finally {
      setMachineSaving(false);
    }
  };

  const navigateDate = (delta) => {
    const d =
      delta > 0 ? addDays(parseISO(date), 1) : subDays(parseISO(date), 1);
    setDate(format(d, 'yyyy-MM-dd'));
  };

  const formattedDate = useMemo(() => {
    try {
      return format(parseISO(date), "EEEE, dd 'de' MMMM", { locale: ptBR });
    } catch {
      return date;
    }
  }, [date]);

  // ─── FILTROS DE LISTAGENS ──────────────────────────────────────────────────

  const filteredCells = useMemo(() => {
    const cellQuery = cellSearch.trim().toLowerCase();
    const machineQuery = machineSearch.trim().toLowerCase();

    return cells.filter((c) => {
      const canonicalCell = getCanonicalCellKey(c.name);
      const cellMachines = machines.filter(
        (m) => getCanonicalCellKey(m.cell_name) === canonicalCell,
      );
      const matchesCellSearch =
        !cellQuery ||
        c.name.toLowerCase().includes(cellQuery) ||
        (c.description || '').toLowerCase().includes(cellQuery) ||
        (c.notes || '').toLowerCase().includes(cellQuery);
      const matchesMachineSearch =
        !machineQuery ||
        cellMachines.some(
          (m) =>
            m.name.toLowerCase().includes(machineQuery) ||
            (m.station_name || '').toLowerCase().includes(machineQuery) ||
            (m.metric_unit || '').toLowerCase().includes(machineQuery),
        );

      const matchesStatus =
        cellStatusFilter === 'all' ||
        (cellStatusFilter === 'active' && c.active !== false) ||
        (cellStatusFilter === 'inactive' && c.active === false);

      return matchesCellSearch && matchesMachineSearch && matchesStatus;
    });
  }, [cells, machines, cellSearch, machineSearch, cellStatusFilter]);

  const orphanMachines = useMemo(() => {
    const cellKeys = new Set(cells.map((c) => getCanonicalCellKey(c.name)));
    return machines.filter(
      (machine) =>
        machine.cell_name &&
        !cellKeys.has(getCanonicalCellKey(machine.cell_name)),
    );
  }, [cells, machines]);

  // Vínculos de operários por célula
  const operatorsByCell = useMemo(() => {
    return groupOperatorsByCells(operators, activeCells);
  }, [activeCells, operators]);

  const queryError =
    cellsError ||
    machinesError ||
    goalsError ||
    summaryError ||
    (activeTab === 'links' && operatorsError);
  const dateControls = (
    <div className="cells-date-controls">
      <Button
        variant="outline"
        size="icon"
        aria-label="Dia anterior"
        onClick={() => navigateDate(-1)}
      >
        <ChevronLeft className="size-5" />
      </Button>
      <Input
        type="date"
        aria-label="Data das metas"
        value={date}
        onChange={(e) => e.target.value && setDate(e.target.value)}
      />
      <Button
        variant="outline"
        size="icon"
        aria-label="Próximo dia"
        onClick={() => navigateDate(1)}
      >
        <ChevronRight className="size-5" />
      </Button>
      <span className="capitalize text-sm text-muted-foreground">
        {formattedDate}
      </span>
      {date !== todayStr() && (
        <Button variant="ghost" onClick={() => setDate(todayStr())}>
          Hoje
        </Button>
      )}
    </div>
  );

  return (
    <div className="cells-goals-page people-admin-cells">
      <header className="cells-page-header">
        <div className="flex min-w-0 items-center gap-4">
          <span className="cells-header-icon">
            <Boxes aria-hidden="true" className="size-8" />
          </span>
          <div className="min-w-0">
            <h1>Células, Máquinas e Metas</h1>
            <p>Gerencie células, postos de trabalho e metas operacionais.</p>
          </div>
        </div>
        <div className="cells-header-actions">
          <Button
            variant="outline"
            onClick={() => openNewMachineDialog()}
            disabled={!canEdit || activeCells.length === 0}
            className="cells-outline-button"
          >
            <Plus className="size-5" /> Novo Posto
          </Button>
          <Button
            onClick={() => {
              setEditingCell(null);
              setCellDialogOpen(true);
            }}
            disabled={!canEdit}
            className="cells-primary-button"
          >
            <Plus className="size-5" /> Nova Célula
          </Button>
        </div>
      </header>


      <div
        className="cells-kpi-grid"
        aria-label="Indicadores de células, postos e metas"
      >
        {[
          ['Total de células', 'totalCells', Boxes, 'blue'],
          ['Células ativas', 'activeCells', CheckCircle2, 'green'],
          ['Máquinas / postos', 'totalMachines', Factory, 'slate'],
          [
            date === todayStr() ? 'Metas no dia' : 'Metas na data',
            'activeGoals',
            Target,
            'blue',
          ],
          [
            date === todayStr() ? 'Sem meta hoje' : 'Sem meta na data',
            'cellsWithoutGoal',
            Target,
            'amber',
          ],
        ].map(([label, key, Icon, tone]) => (
          <Card key={key} className="cells-kpi-card">
            <span className={`cells-kpi-icon cells-tone-${tone}`}>
              <Icon aria-hidden="true" className="size-7" />
            </span>
            <div>
              <p>{label}</p>
              <strong
                className={
                  tone === 'green'
                    ? 'text-emerald-600 dark:text-emerald-400'
                    : tone === 'amber'
                      ? 'text-amber-600 dark:text-amber-400'
                      : ''
                }
              >
                {summaryLoading || !summary ? '—' : summary[key]}
              </strong>
            </div>
          </Card>
        ))}
      </div>
      {queryError && (
        <div
          role="alert"
          className="rounded-xl border border-destructive/30 bg-destructive/5 p-4 text-sm text-destructive"
        >
          Não foi possível carregar todos os cadastros: {queryError.message}
          <Button
            variant="outline"
            className="ml-3"
            onClick={() => queryClient.invalidateQueries()}
          >
            Tentar novamente
          </Button>
        </div>
      )}

      <Tabs
        value={activeTab}
        onValueChange={setActiveTab}
        className="space-y-6"
      >
        <TabsList
          aria-label="Gestão de células, metas e vínculos"
          className="cells-tabs"
        >
          {[
            ['cells', 'Células e Máquinas', Boxes],
            ['goals', 'Metas Produtivas', Target],
            ['links', 'Vínculos', Users],
          ].map(([id, label, Icon]) => (
            <TabsTrigger key={id} value={id} className="cells-tab">
              <Icon aria-hidden="true" className="size-5 shrink-0" />
              <span>{label}</span>
            </TabsTrigger>
          ))}
        </TabsList>

        <TabsContent value="cells" className="space-y-5">
          <div className="cells-filters">
            <div className="relative">
              <Search aria-hidden="true" className="cells-search-icon" />
              <Input
                aria-label="Pesquisar células"
                value={cellSearch}
                onChange={(e) => setCellSearch(e.target.value)}
                placeholder="Pesquisar células por nome ou descrição..."
              />
            </div>
            <div className="relative">
              <Factory aria-hidden="true" className="cells-search-icon" />
              <Input
                aria-label="Pesquisar máquinas e postos"
                value={machineSearch}
                onChange={(e) => setMachineSearch(e.target.value)}
                placeholder="Pesquisar máquinas, postos ou estações..."
              />
            </div>
            <Select
              value={cellStatusFilter}
              onValueChange={setCellStatusFilter}
            >
              <SelectTrigger aria-label="Status das células">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">Todos os status</SelectItem>
                <SelectItem value="active">Apenas ativas</SelectItem>
                <SelectItem value="inactive">Apenas inativas</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-sm text-muted-foreground">{filteredCells.length} célula(s) nos filtros atuais</p>
            <div role="group" aria-label="Visualização das células" className="flex gap-2">
              <Button variant={cellView === 'cards' ? 'default' : 'outline'} aria-pressed={cellView === 'cards'} onClick={() => setCellView('cards')} className="gap-2"><LayoutGrid className="size-4" />Cards</Button>
              <Button variant={cellView === 'list' ? 'default' : 'outline'} aria-pressed={cellView === 'list'} onClick={() => setCellView('list')} className="gap-2"><List className="size-4" />Lista</Button>
            </div>
          </div>
          {orphanMachines.length > 0 && (
            <Card className="border-amber-500/30 bg-amber-500/10 p-4">
              <p className="font-semibold">Postos com célula não encontrada</p>
              <p className="mt-1 text-sm text-muted-foreground">
                Edite o vínculo destes postos para usar uma célula do cadastro
                atual.
              </p>
              <div className="mt-3 flex flex-wrap gap-2">
                {orphanMachines.map((machine) => (
                  <Button
                    key={machine.id}
                    variant="outline"
                    disabled={!canEdit}
                    onClick={() => openEditMachineDialog(machine)}
                  >
                    {machine.name} · {machine.cell_name}
                  </Button>
                ))}
              </div>
            </Card>
          )}
          {cellsLoading || machinesLoading ? (
            <Loading label="Carregando células e postos..." />
          ) : filteredCells.length === 0 ? (
            <div className="cells-empty">
              <Boxes className="size-10" />
              <h2>Nenhuma célula encontrada</h2>
              <p>
                Cadastre uma célula ou limpe os filtros para ver os cadastros.
              </p>
              {(cellSearch || machineSearch || cellStatusFilter !== 'all') && (
                <Button
                  variant="outline"
                  onClick={() => {
                    setCellSearch('');
                    setMachineSearch('');
                    setCellStatusFilter('all');
                  }}
                >
                  Limpar filtros
                </Button>
              )}
            </div>
          ) : cellView === 'list' ? (
            <div className="overflow-x-auto rounded-2xl border border-border bg-card" role="region" aria-label="Lista de células" tabIndex={0}>
              <table className="w-full min-w-[760px] text-left text-sm">
                <thead className="bg-secondary/50 text-xs text-muted-foreground"><tr>{['Célula / área','Situação','1º Turno','2º Turno','3º Turno','Postos','Metas','Ações'].map(label => <th key={label} className="p-3">{label}</th>)}</tr></thead>
                <tbody>{filteredCells.map(c => {
                  const cellMachines = machines.filter(m => cellKey(m.cell_name) === cellKey(c.name));
                  const shownMachines = cellMachines.filter(m => !machineSearch.trim() || [m.name, m.station_name, m.metric_unit].some(value => String(value || '').toLowerCase().includes(machineSearch.trim().toLowerCase())));
                  const expanded = expandedCells[c.id] ?? c.id === filteredCells[0]?.id;
                  return <Fragment key={c.id}><tr className="border-t border-border align-top cell-expandable-row">
                    <td className="p-3"><button className="cell-expand-control" type="button" aria-expanded={expanded} aria-controls={`cell-machines-${c.id}`} aria-label={`${expanded ? 'Recolher' : 'Expandir'} postos de ${c.name}`} onClick={() => setExpandedCells(current => ({ ...current, [c.id]: !expanded }))}><ChevronRight className={expanded ? 'size-4 rotate-90' : 'size-4'} /><CellIcon cell={c.name} className="size-8 rounded-lg" iconClassName="size-4" /><span><strong>{c.name}</strong>{c.description && <small>{c.description}</small>}</span></button></td>
                    <td className="p-3"><Status active={c.active !== false} /></td>
                    {SHIFTS.map((shift,i) => <td key={shift} className="p-3 tabular-nums">{fmt(c[`hoursShift${i+1}`] ?? 8)}h</td>)}
                    <td className="p-3">{cellMachines.length}</td><td className="p-3">{effectiveGoalsLoading ? '—' : effectiveGoals.filter(g => cellKey(g.cell_name || g.area_name) === cellKey(c.name)).length}</td>
                    <td className="p-3"><div className="flex items-center gap-1"><Button variant="outline" size="sm" aria-label={`Detalhes de ${c.name}`} onClick={() => setDetailCell(c)}>Detalhes</Button><IconAction disabled={!canEdit} label={`Editar célula ${c.name}`} onClick={() => { setEditingCell(c); setCellDialogOpen(true); }}><Pencil className="size-4" /></IconAction><IconAction disabled={!canEdit} label={`Excluir célula ${c.name}`} destructive onClick={() => { if (confirm(`Deseja realmente excluir a célula "${c.name}"? Isso pode impactar postos e metas associados.`)) mutationDeleteCell.mutate(c.id); }}><Trash2 className="size-4" /></IconAction><Switch aria-label={`Célula ${c.name} ativa`} checked={c.active !== false} disabled={!canEdit || mutationToggleCellActive.isPending} onCheckedChange={active => mutationToggleCellActive.mutate({id:c.id,active})} /></div></td>
                  </tr>{expanded && <tr className="cell-machine-expansion"><td colSpan={8}><div id={`cell-machines-${c.id}`} className="cell-nested-machines"><header><span><Factory className="size-4" />Máquinas e postos · {c.name}</span><Button size="sm" variant="outline" disabled={!canEdit} aria-label={`Adicionar posto em ${c.name}`} onClick={() => openNewMachineDialog(c.name)}><Plus className="size-3.5" />Posto</Button></header>{!shownMachines.length ? <p className="p-3 text-xs text-muted-foreground">{cellMachines.length ? 'Nenhum posto corresponde à busca.' : 'Nenhum posto vinculado.'}</p> : shownMachines.map(machine => <div key={machine.id} className="cell-nested-machine-row"><span><strong>{machine.name}</strong><small>{machine.station_name || 'Sem estação'}</small></span><span>{getUnitLabel(normalizeProductionUnit(machine.metric_unit || 'peças'))}</span><Status active={machine.active !== false} machine /><Switch aria-label={`Posto ${machine.name} ativo em ${c.name}`} checked={machine.active !== false} disabled={!canEdit || mutationToggleMachineActive.isPending} onCheckedChange={active => mutationToggleMachineActive.mutate({ ...machine, active })} /><IconAction disabled={!canEdit} label={`Editar posto ${machine.name} em ${c.name}`} onClick={() => openEditMachineDialog(machine)}><Pencil className="size-4" /></IconAction><IconAction disabled={!canEdit} label={`Excluir posto ${machine.name} em ${c.name}`} destructive onClick={() => { if (confirm(`Deseja realmente excluir a máquina/posto "${machine.name}"?`)) mutationDeleteMachine.mutate(machine.id); }}><Trash2 className="size-4" /></IconAction></div>)}</div></td></tr>}</Fragment>;
                })}</tbody>
              </table>
            </div>
          ) : (
            <div className="cells-card-grid">
              {filteredCells.map((c) => {
                const allMachines = machines.filter(
                  (m) => cellKey(m.cell_name) === cellKey(c.name),
                );
                const query = machineSearch.trim().toLowerCase();
                const shownMachines = allMachines.filter(
                  (m) =>
                    !query ||
                    [m.name, m.station_name, m.metric_unit].some((v) =>
                      String(v || '')
                        .toLowerCase()
                        .includes(query),
                    ),
                );
                const cellGoals = effectiveGoals.filter(
                  (g) =>
                    cellKey(g.cell_name || g.area_name) === cellKey(c.name),
                );
                return (
                  <Card
                    key={c.id}
                    className="cells-catalog-card"
                    data-testid="cell-card"
                    aria-label={`Célula ${c.name}`}
                  >
                    <div className="cells-card-heading">
                      <div className="flex min-w-0 items-center gap-3">
                        <CellIcon
                          cell={c.name}
                          className="size-12 rounded-full"
                          iconClassName="size-6"
                        />
                        <div className="min-w-0">
                          <h2>{c.name}</h2>
                          {c.description && (
                            <p className="mt-1 line-clamp-2 text-sm text-muted-foreground">
                              {c.description}
                            </p>
                          )}
                        </div>
                      </div>
                      <Status active={c.active !== false} />
                    </div>
                    <div className="cells-card-stats">
                      <div>
                        <span>Postos</span>
                        <strong>{allMachines.length}</strong>
                      </div>
                      <div>
                        <span>
                          {date === todayStr() ? 'Metas hoje' : 'Metas na data'}
                        </span>
                        <strong>
                          {effectiveGoalsLoading ? '—' : cellGoals.length}
                        </strong>
                      </div>
                      <div>
                        <span>Horas por turno</span>
                        <div className="cells-shift-hours">
                          {SHIFTS.map((shift, i) => (
                            <span
                              key={shift}
                              aria-label={`${shift}: ${fmt(c[`hoursShift${i + 1}`] ?? 8)} horas`}
                            >
                              {i + 1}º · {fmt(c[`hoursShift${i + 1}`] ?? 8)}h
                            </span>
                          ))}
                        </div>
                      </div>
                    </div>
                    <div className="cells-machine-list">
                      <div className="cells-machine-heading">
                        <span>
                          <Factory className="size-5" aria-hidden="true" />{' '}
                          Máquinas e postos
                        </span>
                        <Button
                          variant="ghost"
                          disabled={!canEdit}
                          onClick={() => openNewMachineDialog(c.name)}
                          aria-label={`Adicionar posto em ${c.name}`}
                        >
                          <Plus className="size-4" /> Posto
                        </Button>
                      </div>
                      <div className="cells-machine-rows">
                        {!shownMachines.length ? (
                          <div className="cells-empty-machine">
                            <Factory className="size-7" />
                            <p>
                              {allMachines.length
                                ? 'Nenhum posto corresponde à busca'
                                : 'Nenhum posto vinculado'}
                            </p>
                          </div>
                        ) : (
                          shownMachines.map((machine) => (
                            <div key={machine.id} className="cells-machine-row">
                              <div className="min-w-0 flex-1">
                                <h3 title={machine.name}>{machine.name}</h3>
                                <p title={machine.station_name || undefined}>
                                  {machine.station_name || 'Sem estação'} ·{' '}
                                  {getUnitLabel(
                                    normalizeProductionUnit(
                                      machine.metric_unit || 'peças',
                                    ),
                                  )}
                                </p>
                              </div>
                              <Status
                                active={machine.active !== false}
                                machine
                              />
                              <Switch
                                className="cells-switch"
                                aria-label={`Posto ${machine.name} ativo em ${c.name}`}
                                checked={machine.active !== false}
                                disabled={!canEdit || mutationToggleMachineActive.isPending}
                                onCheckedChange={(checked) =>
                                  mutationToggleMachineActive.mutate({
                                    ...machine,
                                    active: checked,
                                  })
                                }
                              />
                              <IconAction disabled={!canEdit}
                                label={`Editar posto ${machine.name} em ${c.name}`}
                                onClick={() => openEditMachineDialog(machine)}
                              >
                                <Pencil className="size-4" />
                              </IconAction>
                              <IconAction disabled={!canEdit}
                                label={`Excluir posto ${machine.name} em ${c.name}`}
                                destructive
                                onClick={() => {
                                  if (
                                    confirm(
                                      `Deseja realmente excluir a máquina/posto "${machine.name}"?`,
                                    )
                                  )
                                    mutationDeleteMachine.mutate(machine.id);
                                }}
                              >
                                <Trash2 className="size-4" />
                              </IconAction>
                            </div>
                          ))
                        )}
                      </div>
                    </div>
                    <footer className="cells-card-footer">
                      <label className="flex items-center gap-2 text-sm text-muted-foreground">
                        <Switch
                          className="cells-switch"
                          aria-label={`Célula ${c.name} ativa`}
                          checked={c.active !== false}
                          disabled={!canEdit || mutationToggleCellActive.isPending}
                          onCheckedChange={(checked) =>
                            mutationToggleCellActive.mutate({
                              id: c.id,
                              active: checked,
                            })
                          }
                        />
                        {c.active !== false ? 'Ativa' : 'Inativa'}
                      </label>
                      <div className="flex items-center gap-1">
                        <Button
                          variant="ghost"
                          className="cells-details-button"
                          onClick={() => setDetailCell(c)}
                          aria-label={`Detalhes de ${c.name}`}
                        >
                          Detalhes <ChevronRight className="size-4" />
                        </Button>
                        <IconAction disabled={!canEdit}
                          label={`Editar célula ${c.name}`}
                          onClick={() => {
                            setEditingCell(c);
                            setCellDialogOpen(true);
                          }}
                        >
                          <Pencil className="size-5" />
                        </IconAction>
                        <IconAction disabled={!canEdit}
                          label={`Excluir célula ${c.name}`}
                          destructive
                          onClick={() => {
                            if (
                              confirm(
                                `Deseja realmente excluir a célula "${c.name}"? Isso pode impactar postos e metas associados.`,
                              )
                            )
                              mutationDeleteCell.mutate(c.id);
                          }}
                        >
                          <Trash2 className="size-5" />
                        </IconAction>
                      </div>
                    </footer>
                  </Card>
                );
              })}
            </div>
          )}
        </TabsContent>

        <TabsContent value="goals" className="space-y-5">
          {(searchParams.get('cell')||searchParams.get('shift')||searchParams.get('unit'))&&<div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-blue-200 bg-blue-50 p-3 text-sm text-blue-900 dark:border-blue-900 dark:bg-blue-950 dark:text-blue-100"><span>Metas do recorte de planejamento · {cells.find(c=>c.id===searchParams.get('cell'))?.name||searchParams.get('cell')||'Todas as células'} · {searchParams.get('shift')||'Todos os turnos'} · {getUnitLabel(searchParams.get('unit'))}</span><Button size="sm" variant="outline" onClick={()=>setSearchParams(current=>{const next=new URLSearchParams(current);for(const key of ['cell','shift','unit'])next.delete(key);return next;})}>Mostrar todas as metas</Button></div>}
          <DailyGoalEditor
            date={date}
            activeCells={activeCells}
            onSaved={refreshGoals}
            headerActions={dateControls}
            appearance="management"
          />
          <Card className="cells-goals-table-card">
            <header className="cells-section-heading">
              <DailyTableTitle type="matrix">
                Metas vigentes na data ({effectiveGoals.length})
              </DailyTableTitle>
              <p>
                Permanecem vigentes até uma nova revisão da mesma célula e
                turno, inclusive quando a unidade muda.
              </p>
            </header>
            {effectiveGoalsLoading ? (
              <Loading label="Carregando metas..." />
            ) : !effectiveGoals.length ? (
              <div className="cells-empty">
                <Target className="size-9" />
                <p>
                  Nenhuma meta vigente para a data selecionada. Cadastre a
                  primeira meta acima.
                </p>
              </div>
            ) : (
              <div
                className="cells-table-scroll"
                tabIndex={0}
                role="region"
                aria-label="Metas vigentes, tabela com rolagem horizontal"
              >
                <table className="cells-goals-table">
                  <thead>
                    <tr>
                      {[
                        'Célula / produto',
                        'Turno',
                        'Unidade',
                        'Capacidade',
                        'Meta',
                        'Uso da capacidade',
                        'Vigente desde',
                        'Ações',
                      ].map((label) => (
                        <th key={label} scope="col">
                          {label}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {effectiveGoals.filter(g=>(!searchParams.get('cell')||g.cell_name===(cells.find(c=>c.id===searchParams.get('cell'))?.name||searchParams.get('cell'))) && (!searchParams.get('shift')||g.shift===searchParams.get('shift')) && (!searchParams.get('unit')||normalizeProductionUnit(g.metric_unit,null)===normalizeProductionUnit(searchParams.get('unit'),null))).map((g) => {
                      const pct =
                        g.capacity > 0
                          ? Math.round((g.target / g.capacity) * 100)
                          : null;
                      return (
                        <tr key={`${g.id}-${g.effective_date}`}>
                          <th scope="row">
                            <CellLabel cell={g.cell_name || g.area_name} />
                          </th>
                          <td>
                            <ShiftLabel shift={g.shift} clock />
                          </td>
                          <td>
                            <UnitBadge>
                              {g.metric_unit_label ||
                                getUnitLabel(
                                  normalizeProductionUnit(g.metric_unit),
                                )}
                            </UnitBadge>
                          </td>
                          <td className="text-muted-foreground tabular-nums">
                            {fmt(g.capacity)}
                          </td>
                          <td className="cells-target-number">
                            {fmt(g.target)}
                          </td>
                          <td>
                            <span className="cells-capacity-pill">
                              {pct == null
                                ? 'Sem capacidade'
                                : `${pct}% da cap.`}
                            </span>
                          </td>
                          <td className="whitespace-nowrap text-muted-foreground">
                            {String(g.date || g.inherited_from_date || '')
                              .split('-')
                              .reverse()
                              .join('/')}
                          </td>
                          <td>
                            <div className="flex">
                              <IconAction disabled={!canEdit}
                                label={`Editar meta de ${g.cell_name || g.area_name}, ${g.shift}`}
                                onClick={() => openEditGoalDialog(g)}
                              >
                                <Pencil className="size-5" />
                              </IconAction>
                              <IconAction disabled={!canEdit}
                                label={`Remover meta de ${g.cell_name || g.area_name}, ${g.shift}`}
                                destructive
                                onClick={() => {
                                  if (
                                    confirm(
                                      `Deseja realmente excluir a meta da célula "${g.cell_name || g.area_name}" (${g.shift})?`,
                                    )
                                  )
                                    mutationDeleteGoal.mutate(g);
                                }}
                              >
                                <Trash2 className="size-5" />
                              </IconAction>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </Card>
          <details className="cells-monthly-goals">
            <summary>
              <CalendarRange className="size-5" /> Metas e capacidades mensais
            </summary>
            <div className="p-4 sm:p-6">
              <MonthlyGoalsManager />
            </div>
          </details>
        </TabsContent>

        <TabsContent value="links" className="space-y-5">
          <div className="cells-links-banner">
            <div className="flex items-center gap-4">
              <span className="cells-header-icon size-12">
                <Users className="size-6" />
              </span>
              <div>
                <h2>Operadores e turnos</h2>
                <p>
                  Para alterar vínculos e turnos, acesse a Gestão de Operadores.
                </p>
              </div>
            </div>
            <Button asChild className="cells-primary-button">
              <Link to="/operadores">
                <ExternalLink className="size-4" /> Acessar Operadores
              </Link>
            </Button>
          </div>
          <div role="group" aria-label="Visualização dos vínculos" className="flex justify-end gap-2"><Button size="sm" variant={cellView === 'list' ? 'default' : 'outline'} aria-pressed={cellView === 'list'} onClick={() => setCellView('list')}><List className="size-4" />Lista</Button><Button size="sm" variant={cellView === 'cards' ? 'default' : 'outline'} aria-pressed={cellView === 'cards'} onClick={() => setCellView('cards')}><LayoutGrid className="size-4" />Cards</Button></div>
          {operatorsLoading || cellsLoading ? (
            <Loading label="Carregando operadores..." />
          ) : !activeCells.length && !operators.length ? (
            <div className="cells-empty">
              <Users className="size-9" />
              <p>Nenhuma célula ou operador cadastrado neste setor.</p>
            </div>
          ) : cellView === 'list' ? (
            <div className="overflow-x-auto rounded-xl border border-border bg-card" role="region" aria-label="Vínculos de operadores por célula" tabIndex={0}><table className="w-full min-w-[650px] text-left text-sm"><thead className="bg-secondary/50 text-xs text-muted-foreground"><tr>{['Célula', 'Operador', 'Turno', 'Situação'].map(label => <th key={label} className="p-3">{label}</th>)}</tr></thead><tbody>{Object.entries(operatorsByCell).flatMap(([cellName, ops]) => ops.length ? ops.map(op => <tr key={`${cellName}-${op.id}`} className="border-t border-border"><td className="p-3"><span className="flex items-center gap-2"><CellIcon cell={cellName} className="size-7 rounded-md" iconClassName="size-3.5" />{cellName}</span></td><td className="p-3"><strong>{op.name}</strong><small className="block text-muted-foreground">{op.corporate_id || op.login_name || 'Sem matrícula'}</small></td><td className="p-3"><ShiftLabel shift={op.shift} /></td><td className="p-3"><Status active={op.active !== false} /></td></tr>) : [<tr key={cellName} className="border-t border-border"><td className="p-3">{cellName}</td><td colSpan={3} className="p-3 text-muted-foreground">Nenhum operador vinculado.</td></tr>])}</tbody></table></div>
          ) : (
            <div className="cells-card-grid">
              {Object.entries(operatorsByCell).map(([cellName, ops]) => {
                if (!ops.length && cellName === 'Outros') return null;
                return (
                  <Card
                    key={cellName}
                    className="cells-links-card"
                    aria-label={`Vínculos de ${cellName}`}
                  >
                    <header>
                      <div className="flex min-w-0 items-center gap-3">
                        <CellIcon
                          cell={cellName}
                          className="size-11 rounded-full"
                          iconClassName="size-6"
                        />
                        <h2>
                          {cellName === 'Outros'
                            ? 'Sem célula vinculada'
                            : cellName}
                        </h2>
                      </div>
                      <Badge variant="outline">
                        {ops.length}{' '}
                        {ops.length === 1 ? 'operador' : 'operadores'}
                      </Badge>
                    </header>
                    <div className="cells-operator-list">
                      {!ops.length ? (
                        <div className="cells-empty-operators">
                          <Users className="size-8" />
                          <p>Sem operadores vinculados</p>
                        </div>
                      ) : (
                        ops.map((op) => (
                          <div key={op.id} className="cells-operator-row">
                            <span
                              className="cells-operator-avatar"
                              aria-hidden="true"
                            >
                              {initials(op.name)}
                            </span>
                            <div className="min-w-0 flex-1">
                              <h3 title={op.name}>{op.name}</h3>
                              <p>
                                Matrícula: {op.registration || 'Não informada'}
                              </p>
                            </div>
                            <ShiftLabel shift={op.shift || 'Sem turno'} />
                          </div>
                        ))
                      )}
                    </div>
                  </Card>
                );
              })}
            </div>
          )}
        </TabsContent>
      </Tabs>

      <Dialog
        open={Boolean(detailCell)}
        onOpenChange={(open) => {
          if (!open) setDetailCell(null);
        }}
      >
        <DialogContent className="cells-admin-dialog sm:max-w-xl">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-3">
              <CellIcon cell={detailCell?.name} />
              Detalhes de {detailCell?.name}
            </DialogTitle>
            <DialogDescription>
              Cadastro e configuração operacional da célula neste setor.
            </DialogDescription>
          </DialogHeader>
          {detailCell && (
            <div className="space-y-4 text-sm">
              <Status active={detailCell.active !== false} />
              <dl className="grid gap-3">
                <div>
                  <dt className="text-muted-foreground">Descrição</dt>
                  <dd>{detailCell.description || 'Não informada'}</dd>
                </div>
                <div>
                  <dt className="text-muted-foreground">Observações</dt>
                  <dd>{detailCell.notes || 'Não informadas'}</dd>
                </div>
                <div>
                  <dt className="text-muted-foreground">
                    Identificador da célula
                  </dt>
                  <dd className="break-all font-mono text-xs">
                    {detailCell.id}
                  </dd>
                </div>
              </dl>
              <div className="flex flex-wrap gap-2">
                {SHIFTS.map((shift, i) => (
                  <div key={shift}>
                    <ShiftLabel shift={shift} />
                    <span className="ml-2">
                      {fmt(detailCell[`hoursShift${i + 1}`])}h
                    </span>
                  </div>
                ))}
              </div>
              <p>
                {
                  machines.filter(
                    (m) => cellKey(m.cell_name) === cellKey(detailCell.name),
                  ).length
                }{' '}
                postos ·{' '}
                {
                  effectiveGoals.filter(
                    (g) =>
                      cellKey(g.cell_name || g.area_name) ===
                      cellKey(detailCell.name),
                  ).length
                }{' '}
                metas vigentes em {date.split('-').reverse().join('/')}
              </p>
              <Button
                className="cells-primary-button"
                onClick={() => {
                  setEditingCell(detailCell);
                  setDetailCell(null);
                  setCellDialogOpen(true);
                }}
              >
                <Pencil className="size-4" /> Editar esta célula
              </Button>
            </div>
          )}
        </DialogContent>
      </Dialog>

      <details className="user-sector-disclosure"><summary>Cobertura da equipe por célula</summary><PeopleCoverageSummary from={date} compact /></details>

      {/* DIÁLOGO MODAL: CADASTRAR/EDITAR CÉLULA */}
      <Dialog open={cellDialogOpen && canEdit} onOpenChange={setCellDialogOpen}>
        <DialogContent className="leoflow-design-dialog cells-admin-dialog sm:max-w-[520px]">
          <DialogHeader>
            <DialogTitle className="font-bold text-foreground">
              {editingCell
                ? 'Editar Célula Produtiva'
                : 'Cadastrar Nova Célula'}
            </DialogTitle>
            <DialogDescription className="text-xs text-muted-foreground">
              Configure o nome, notas e o número de horas estimadas por turno de
              trabalho para esta linha produtiva.
            </DialogDescription>
          </DialogHeader>
          <div className="pt-3">
            <CellForm
              onSubmit={handleCellSubmit}
              saving={cellSaving}
              editing={editingCell}
              onCancel={() => {
                setEditingCell(null);
                setCellDialogOpen(false);
              }}
            />
          </div>
        </DialogContent>
      </Dialog>

      {/* DIÁLOGO MODAL: CADASTRAR/EDITAR MÁQUINA/POSTO */}
      <Dialog open={machineDialogOpen && canEdit} onOpenChange={setMachineDialogOpen}>
        <DialogContent className="leoflow-design-dialog cells-admin-dialog sm:max-w-[480px]">
          <DialogHeader>
            <DialogTitle className="font-bold text-foreground">
              {editingMachine
                ? 'Editar Máquina/Posto'
                : 'Cadastrar Nova Máquina/Posto'}
            </DialogTitle>
            <DialogDescription className="text-xs text-muted-foreground">
              Postos de trabalho e coletores físicos são associados a uma célula
              de produção para fins de auditoria MES.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleMachineSubmit} className="space-y-4 pt-3">
            <div className="space-y-1.5">
              <Label
                htmlFor="m-cell"
                className="text-xs font-bold text-foreground"
              >
                Célula Vinculada
              </Label>
              <Select value={mCell} onValueChange={setMCell}>
                <SelectTrigger
                  id="m-cell"
                  className="rounded-xl border-border/60 bg-transparent h-10 text-sm"
                >
                  <SelectValue placeholder="Selecione a célula" />
                </SelectTrigger>
                <SelectContent className="rounded-xl">
                  {activeCells.map((c) => (
                    <SelectItem key={c.id} value={c.name}>
                      {c.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-1.5">
              <Label
                htmlFor="m-name"
                className="text-xs font-bold text-foreground"
              >
                Nome da Máquina/Posto
              </Label>
              <Input
                id="m-name"
                value={mName}
                onChange={(e) => setMName(e.target.value)}
                placeholder="Ex: Serra Seccionadora 02, Mesa Embalagem 01"
                className="rounded-xl border-border/60 h-10 text-sm bg-transparent"
                required
              />
            </div>

            <div className="grid grid-cols-2 gap-4">
              <div className="space-y-1.5">
                <Label
                  htmlFor="m-station"
                  className="text-xs font-bold text-foreground"
                >
                  Código/Station (Opcional)
                </Label>
                <Input
                  id="m-station"
                  value={mStation}
                  onChange={(e) => setMStation(e.target.value)}
                  placeholder="Ex: Station-01"
                  className="rounded-xl border-border/60 h-10 text-sm bg-transparent"
                />
              </div>
              <div className="space-y-1.5">
                <Label
                  htmlFor="m-unit"
                  className="text-xs font-bold text-foreground"
                >
                  Unidade Métrica
                </Label>
                <Select value={mUnit} onValueChange={setMUnit}>
                  <SelectTrigger
                    id="m-unit"
                    className="rounded-xl border-border/60 bg-transparent h-10 text-sm"
                  >
                    <SelectValue placeholder="Ex: peças" />
                  </SelectTrigger>
                  <SelectContent className="rounded-xl">
                    <SelectItem value="peças">Peças</SelectItem>
                    <SelectItem value="volumes">Volumes</SelectItem>
                    <SelectItem value="metros">Metros Lineares</SelectItem>
                    <SelectItem value="chapas">Chapas</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>

            <div className="flex items-center justify-between p-3 rounded-xl border border-border/60 bg-secondary/20">
              <div className="space-y-0.5">
                <Label
                  htmlFor="m-active"
                  className="text-xs font-bold text-foreground block"
                >
                  Status Ativo
                </Label>
                <span className="text-[10px] text-muted-foreground">
                  Postos inativos não aparecem na tela de Coleta/Bipagem.
                </span>
              </div>
              <Switch disabled={!canEdit}
                id="m-active"
                checked={mActive}
                onCheckedChange={setMActive}
              />
            </div>

            <div className="flex justify-end gap-2.5 pt-4 border-t border-border/50">
              <Button
                type="button"
                variant="outline"
                className="rounded-xl text-xs h-9 font-semibold"
                onClick={() => setMachineDialogOpen(false)}
              >
                Cancelar
              </Button>
              <Button
                type="submit"
                disabled={machineSaving}
                className="rounded-xl text-xs h-9 font-bold bg-primary text-primary-foreground hover:bg-primary/95"
              >
                {machineSaving ? 'Salvando...' : 'Salvar Posto'}
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>

      {/* DIÁLOGO MODAL: EDITAR META DIÁRIA */}
      <Dialog open={goalDialogOpen && canEdit} onOpenChange={setGoalDialogOpen}>
        <DialogContent className="leoflow-design-dialog cells-admin-dialog sm:max-w-[480px]">
          <DialogHeader>
            <DialogTitle className="font-bold text-foreground">
              Editar Meta Diária
            </DialogTitle>
            <DialogDescription className="text-xs text-muted-foreground">
              Altere a meta de produção e a capacidade estimada para a célula e
              turno selecionados.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleGoalSubmit} className="space-y-4 pt-3">
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label className="text-xs font-bold text-foreground">
                  Data
                </Label>
                <Input
                  type="date"
                  value={gDate}
                  onChange={(e) => setGDate(e.target.value)}
                  className="rounded-xl border-border/60 h-10 text-sm bg-transparent"
                  required
                />
              </div>
              <div className="space-y-1.5">
                <Label className="text-xs font-bold text-foreground">
                  Turno
                </Label>
                <Select value={gShift} onValueChange={setGShift}>
                  <SelectTrigger className="rounded-xl border-border/60 bg-transparent h-10 text-sm">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent className="rounded-xl">
                    <SelectItem value="1º Turno">1º Turno</SelectItem>
                    <SelectItem value="2º Turno">2º Turno</SelectItem>
                    <SelectItem value="3º Turno">3º Turno</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>

            <div className="space-y-1.5">
              <Label className="text-xs font-bold text-foreground">
                Célula
              </Label>
              <Select value={gCell} onValueChange={setGCell}>
                <SelectTrigger className="rounded-xl border-border/60 bg-transparent h-10 text-sm">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent className="rounded-xl">
                  {activeCells.map((c) => (
                    <SelectItem key={c.id} value={c.name}>
                      {c.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label className="text-xs font-bold text-foreground">
                  Meta de Produção
                </Label>
                <Input
                  type="number"
                  step="any"
                  value={gTarget}
                  onChange={(e) => setGTarget(e.target.value)}
                  placeholder="Ex: 150"
                  className="rounded-xl border-border/60 h-10 text-sm bg-transparent font-bold"
                  required
                />
              </div>
              <div className="space-y-1.5">
                <Label className="text-xs font-bold text-foreground">
                  Capacidade Estimada
                </Label>
                <Input
                  type="number"
                  step="any"
                  value={gCapacity}
                  onChange={(e) => setGCapacity(e.target.value)}
                  placeholder="Ex: 150"
                  className="rounded-xl border-border/60 h-10 text-sm bg-transparent font-bold"
                />
              </div>
            </div>

            <div className="space-y-1.5">
              <Label className="text-xs font-bold text-foreground">
                Unidade Métrica
              </Label>
              <Select value={gUnit} onValueChange={setGUnit}>
                <SelectTrigger className="rounded-xl border-border/60 bg-transparent h-10 text-sm">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent className="rounded-xl">
                  <SelectItem value="peças">Peças</SelectItem>
                  <SelectItem value="volumes">Volumes</SelectItem>
                  <SelectItem value="metros">Metros Lineares</SelectItem>
                  <SelectItem value="chapas">Chapas</SelectItem>
                  <SelectItem value="capas">Capas</SelectItem>
                </SelectContent>
              </Select>
            </div>

            <div className="flex justify-end gap-2.5 pt-4 border-t border-border/50">
              <Button
                type="button"
                variant="outline"
                className="rounded-xl text-xs h-9 font-semibold"
                onClick={() => setGoalDialogOpen(false)}
              >
                Cancelar
              </Button>
              <Button
                type="submit"
                disabled={goalSaving}
                className="rounded-xl text-xs h-9 font-bold bg-primary text-primary-foreground hover:bg-primary/95"
              >
                {goalSaving ? 'Salvando...' : 'Salvar Meta'}
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function Loading({ label }) {
  return (
    <div role="status" className="cells-empty">
      <RefreshCw className="size-7 animate-spin text-blue-600" />
      <p>{label}</p>
    </div>
  );
}
function Status({ active, machine = false }) {
  return (
    <span
      className={cn(
        'cells-status',
        active ? 'cells-status-active' : 'cells-status-inactive',
      )}
    >
      {!machine && (
        <span aria-hidden="true" className="size-2 rounded-full bg-current" />
      )}
      {machine ? (active ? 'Ativo' : 'Inativo') : active ? 'Ativa' : 'Inativa'}
    </span>
  );
}
function IconAction({ label, onClick, destructive = false, children, disabled = false }) {
  return (
    <Button
      variant="ghost"
      size="icon"
      aria-label={label}
      disabled={disabled}
      title={label}
      onClick={onClick}
      className={cn(
        'cells-icon-action',
        destructive && 'hover:text-destructive hover:bg-destructive/10',
      )}
    >
      {children}
    </Button>
  );
}
import PeopleCoverageSummary from '@/components/people/PeopleCoverageSummary';
