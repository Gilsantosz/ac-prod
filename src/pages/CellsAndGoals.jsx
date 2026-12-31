import { useState, useMemo, useEffect } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { cn } from '@/lib/utils';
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
import {
  Plus,
  ChevronLeft,
  ChevronRight,
  Pencil,
  Search,
  ExternalLink,
  LayoutGrid,
  List,
} from 'lucide-react';
import { Tabs, TabsList, TabsTrigger, TabsContent } from '@/components/ui/tabs';
import { CellIcon, ShiftLabel } from '@/components/daily/DailyTableElements';
import '@/components/cells/cellsGoalsDesign.css';
import '@/components/cells/tokens.css';
import '@/components/cells/cellsLedger.css';
import CellForm from '@/components/cells/CellForm';
import CellCards from '@/components/cells/CellCards';
import CellGoalsTable from '@/components/cells/CellGoalsTable';
import CellLinks from '@/components/cells/CellLinks';
import CellsCatalogReference from '@/components/cells/CellsCatalogReference';
import GoalRemoveDialog from '@/components/cells/GoalRemoveDialog';
import { cellGoalCounts } from '@/components/cells/cellGoalLines';
import ManualReportMachineImport from '@/components/cells/ManualReportMachineImport';
import CellMachinesEditor from '@/components/cells/CellMachinesEditor';
import MachineDialog from '@/components/cells/MachineDialog';
import MachineDeleteDialog from '@/components/cells/MachineDeleteDialog';
import { fetchMachineGoals, hoursFromCapacity } from '@/lib/machineGoals';
import '@/components/design/block3AdminReference.css';
import DailyGoalEditor from '@/components/daily/DailyGoalEditor';
import MachineGoalEditor from '@/components/daily/MachineGoalEditor';
import MonthlyGoalsManager from '@/components/monthlygoals/MonthlyGoalsManager';
import PeopleCoverageSummary from '@/components/people/PeopleCoverageSummary';
import { format, addDays, subDays, parseISO } from 'date-fns';
import { ptBR } from 'date-fns/locale';
import { toast } from 'sonner';
import { withoutThousands } from '@/lib/brNumber';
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
import { stageRankForCell } from '@/lib/shiftCenter';
import { invalidatePeopleQueries, refreshPeopleAfterSave } from '@/lib/peopleRefresh';
import { fetchOperators } from '@/lib/operatorAdminService';
import { friendlyErrorMessage } from '@/lib/friendlyErrors';
import { getWorkspaceContext } from '@/lib/sectorWorkspaceRuntime.mjs';
import { saveWorkstationTeam } from '@/lib/workstationTeam';

const todayStr = () =>
  new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/Sao_Paulo' }).format(
    new Date(),
  );
const SHIFTS = ['1º Turno', '2º Turno', '3º Turno'];
const fmt = (value) => Number(value ?? 0).toLocaleString('pt-BR');
const cellKey = (value) => getCanonicalCellKey(value);
const TABS = [['cells', 'Células e Máquinas'], ['goals', 'Metas Produtivas'], ['links', 'Vínculos']];

/** Aba da Capacidade (`embedded`) ou página própria de quem só tem a permissão de células. */
export default function CellsAndGoals({ embedded = false }) {
  const { canEdit, guardMutation } = usePageAccess('/celulas-metas');
  const { canEdit: canEditTeam, guardMutation: guardTeam } = usePageAccess('/operadores');
  const workspace = getWorkspaceContext();
  const queryClient = useQueryClient();
  const [searchParams,setSearchParams]=useSearchParams();
  const selectedCell = searchParams.get('cell') || 'all';
  const selectedShift = searchParams.get('shift') || 'all';
  const selectedUnit = searchParams.get('unit');
  const setParam = (key, value, options) => setSearchParams(current => { const next = new URLSearchParams(current); if (value) next.set(key, value); else next.delete(key); return next; }, options);
  const setCatalogFilter = (key, value) => setParam(key, value === 'all' ? null : value);
  // A aba de dentro fica no endereço: recarregar a página ou mudar um filtro não tira a pessoa de onde ela está.
  const activeTab = TABS.some(([id]) => id === searchParams.get('tab')) ? searchParams.get('tab') : 'cells';
  const setActiveTab = (value) => setParam('tab', value === 'cells' ? null : value, { replace: true });
  const linkedDate=searchParams.get('date');
  const validLinkedDate=/^\d{4}-\d{2}-\d{2}$/.test(linkedDate||'')&&!Number.isNaN(Date.parse(`${linkedDate}T12:00:00Z`));
  const [date, setDate] = useState(validLinkedDate?linkedDate:todayStr());
  useEffect(()=>{if(validLinkedDate)setDate(linkedDate);},[linkedDate,validLinkedDate]);

  // Modais de Célula
  const [cellDialogOpen, setCellDialogOpen] = useState(false);
  const [cellSaving, setCellSaving] = useState(false);
  const [editingCell, setEditingCell] = useState(null);
  const [detailCell, setDetailCell] = useState(null);

  // Modais de máquina
  const [machineDialogOpen, setMachineDialogOpen] = useState(false);
  const [openCell, setOpenCell] = useState(null);
  const [editingMachine, setEditingMachine] = useState(null);
  const [machineDefaultCell, setMachineDefaultCell] = useState('');
  const [machineInitial, setMachineInitial] = useState(null);
  const [machineToDelete, setMachineToDelete] = useState(null);
  const [cellToDelete, setCellToDelete] = useState(null);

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
  const [goalToRemove, setGoalToRemove] = useState(null);

  // Cadastro de máquina: MachineDialog

  // Filtros e buscas
  const [cellSearch, setCellSearch] = useState('');
  const [cellView, setCellView] = useState('list');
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

  // Metas e capacidades vigentes por máquina (por turno).
  const { data: machineGoals = [] } = useQuery({ queryKey: ['production-machine-goals'], queryFn: () => fetchMachineGoals({}), staleTime: 30_000 });

  // Máquinas
  const {
    data: machines = [],
    refetch: refetchMachines,
    isLoading: machinesLoading,
    error: machinesError,
  } = useQuery({
    queryKey: ['machines-admin-list'],
    queryFn: getWorkstations,
  });

  // Equipe por posto: a mesma lista (e o mesmo cache) da tela Operadores, só para quem pode alterá-la.
  const teamQuery = useQuery({
    queryKey: ['operators-admin-detail-list', workspace?.id, workspace?.generation],
    queryFn: fetchOperators,
    enabled: machineDialogOpen && canEditTeam,
  });
  const team = canEditTeam ? { operators: teamQuery.data || [], loading: teamQuery.isLoading, error: teamQuery.error } : null;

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
        .select('*, machine_assignments:operator_machine_assignments(machine_id, active)')
        .order('name');
      if (error) throw error;
      return data || [];
    },
  });

  // O painel, o calendário e o assistente da Capacidade leem estas células, máquinas e metas.
  const invalidateCapacity = () => queryClient.invalidateQueries({ queryKey: ['capacity-engine'] });

  const invalidateCellQueries = () => {
    queryClient.invalidateQueries({ queryKey: ['cells-admin-list'] });
    queryClient.invalidateQueries({ queryKey: ['cells'] });
    invalidateCapacity();
    void invalidatePeopleQueries(queryClient, { cancel: true });
  };

  const invalidateMachineQueries = () => {
    queryClient.invalidateQueries({ queryKey: ['machines-admin-list'] });
    queryClient.invalidateQueries({ queryKey: ['production-machines-admin'] });
    queryClient.invalidateQueries({ queryKey: ['production-machines'] });
    queryClient.invalidateQueries({ queryKey: ['all-machines-admin'] });
    invalidateCapacity();
    void invalidatePeopleQueries(queryClient, { cancel: true });
  };

  const invalidateGoalQueries = () => {
    invalidateCapacity();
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
    onError: (err) => toast.error(`Erro ao cadastrar célula: ${friendlyErrorMessage(err)}`),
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
    onError: (err) => toast.error(`Erro ao atualizar célula: ${friendlyErrorMessage(err)}`),
  });

  const mutationDeleteCell = useMutation({
    mutationFn: guardMutation(deleteCell),
    onSuccess: () => {
      invalidateCellQueries();
      refetchSummary();
      closeCellDelete();
      toast.success('Célula excluída');
    },
    // Célula em uso: o próprio diálogo mostra o motivo e oferece desativar.
    onError: (err) => { if (err.name !== 'CellInUseError') toast.error(`Erro ao excluir célula: ${friendlyErrorMessage(err)}`); },
  });
  const openCellDelete = (cell) => { mutationDeleteCell.reset(); setCellToDelete(cell); };
  const closeCellDelete = () => setCellToDelete(null);

  const mutationToggleCellActive = useMutation({
    mutationFn: guardMutation(({ id, active }) => updateCell(id, { active })),
    onSuccess: () => {
      invalidateCellQueries();
      refetchSummary();
      toast.success('Status da célula atualizado');
    },
    onError: (err) => toast.error(`Erro ao atualizar status: ${friendlyErrorMessage(err)}`),
  });


  const mutationDeleteMachine = useMutation({
    mutationFn: guardMutation(deleteWorkstation),
    onSuccess: () => {
      invalidateMachineQueries();
      invalidateGoalQueries();
      queryClient.invalidateQueries({ queryKey: ['production-machine-goals'] });
      refetchMachines();
      refetchSummary();
      closeMachineDelete();
      toast.success('Máquina excluída');
    },
    // Máquina em uso: o próprio diálogo mostra o motivo e oferece desativar.
    onError: (err) => { if (err.name !== 'MachineInUseError') toast.error(`Erro ao excluir máquina: ${friendlyErrorMessage(err)}`); },
  });

  const openMachineDelete = (machine) => { mutationDeleteMachine.reset(); setMachineToDelete(machine); };
  const closeMachineDelete = () => setMachineToDelete(null);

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
    onError: (err) => toast.error(`Erro ao atualizar status: ${friendlyErrorMessage(err)}`),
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
    onError: (err) => toast.error(`Erro ao atualizar meta: ${friendlyErrorMessage(err)}`),
  });

  const mutationDeleteGoal = useMutation({
    mutationFn: guardMutation(deleteProductionGoal),
    onSuccess: async () => {
      await refreshGoals();
      setGoalToRemove(null);
      toast.success('Meta diária removida com sucesso');
    },
    onError: (err) => toast.error(`Erro ao remover meta: ${friendlyErrorMessage(err)}`),
  });

  const openEditGoalDialog = (goal) => {
    setEditingGoal(goal);
    setGCell(goal.cell_name || goal.area_name || '');
    setGShift(goal.shift || '1º Turno');
    // A meta guarda o código (pieces) e a lista usa o nome (peças): sem isso a unidade abria em branco.
    setGUnit(getUnitLabel(goal.metric_unit));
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

  // Máquina: uma única janela (MachineDialog) para cadastrar, editar, mover de
  // célula e informar capacidade e meta por hora.
  const openNewMachineDialog = (cellName = '', initial = null) => {
    setEditingMachine(null);
    setMachineDefaultCell(cellName || '');
    setMachineInitial(initial);
    setMachineDialogOpen(true);
  };

  const openEditMachineDialog = (mach, options) => {
    setMachineInitial(null);
    setEditingMachine(options?.activate ? { ...mach, active: true } : mach);
    setMachineDefaultCell(mach?.cell_name || '');
    setMachineDialogOpen(true);
  };

  const refreshAfterMachine = async ({ team = false } = {}) => {
    if (team) void refreshPeopleAfterSave(queryClient);
    invalidateMachineQueries();
    invalidateCellQueries();
    await Promise.all([queryClient.invalidateQueries({ queryKey: ['production-machine-goals'] }), queryClient.invalidateQueries({ queryKey: ['dailyGoals'] })]);
    await refetchMachines();
    refetchSummary();
  };

  const navigateDate = (delta) => {
    const d =
      delta > 0 ? addDays(parseISO(date), 1) : subDays(parseISO(date), 1);
    setDate(format(d, 'yyyy-MM-dd'));
  };

  const isToday = date === todayStr();
  const weekday = format(parseISO(date), 'EEEE', { locale: ptBR });

  // ─── FILTROS DE LISTAGENS ──────────────────────────────────────────────────

  const filteredCells = useMemo(() => {
    const cellQuery = cellSearch.trim().toLowerCase();
    const machineQuery = machineSearch.trim().toLowerCase();

    return cells.filter((c) => {
      const canonicalCell = getCanonicalCellKey(c.name);
      const cellMachines = machines.filter(
        (m) => getCanonicalCellKey(m.cell_name) === canonicalCell,
      );
      if (selectedCell !== 'all' && c.id !== selectedCell && c.name !== selectedCell) return false;
      const matchesCellSearch =
        !cellQuery ||
        c.name.toLowerCase().includes(cellQuery) ||
        (c.description || '').toLowerCase().includes(cellQuery) ||
        (c.notes || '').toLowerCase().includes(cellQuery) ||
        cellMachines.some(machine => [machine.name, machine.station_name].some(value => String(value || '').toLowerCase().includes(cellQuery)));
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
      // Na ordem em que a peça passa; o que não é etapa do fluxo vem depois, na ordem do cadastro (por nome).
    }).sort((a, b) => stageRankForCell(a.name) - stageRankForCell(b.name));
  }, [cells, machines, cellSearch, machineSearch, cellStatusFilter, selectedCell]);

  const orphanMachines = useMemo(() => {
    // Sem o cadastro de células em mãos (carregando ou com erro), todo posto pareceria órfão.
    if (cellsLoading || cellsError) return [];
    const cellKeys = new Set(cells.map((c) => getCanonicalCellKey(c.name)));
    return machines.filter(
      (machine) =>
        machine.cell_name &&
        !cellKeys.has(getCanonicalCellKey(machine.cell_name)),
    );
  }, [cells, machines, cellsLoading, cellsError]);

  const machineName = useMemo(() => new Map(machines.map((machine) => [machine.id, machine.name])), [machines]);
  // Vínculos de operários por célula
  const operatorsByCell = useMemo(() => {
    const groups = groupOperatorsByCells(operators.filter(operator => selectedShift === 'all' || operator.shift === selectedShift), activeCells);
    if (selectedCell === 'all') return groups;
    // Agrupa com todas as células antes de recortar: quem é de outra célula não pode aparecer como sem célula.
    return Object.fromEntries(activeCells.filter(cell => cell.id === selectedCell || cell.name === selectedCell).map(cell => [cell.name, groups[cell.name]]));
  }, [activeCells, operators, selectedCell, selectedShift]);

  const selectedCellName = selectedCell === 'all' ? 'all' : cells.find(cell => cell.id === selectedCell)?.name || selectedCell;
  const visibleGoals = effectiveGoals.filter(goal => (selectedCell === 'all' || goal.cell_name === selectedCellName) && (selectedShift === 'all' || goal.shift === selectedShift));
  // Link do planejamento pode pedir uma unidade: a tabela e o número do título seguem o mesmo recorte.
  const tableGoals = selectedUnit ? visibleGoals.filter(goal => normalizeProductionUnit(goal.metric_unit, null) === normalizeProductionUnit(selectedUnit, null)) : visibleGoals;
  const summaryCells = cells.filter(cell => selectedCell === 'all' || cell.id === selectedCell || cell.name === selectedCell);
  const summaryMachines = machines.filter(machine => selectedCell === 'all' || cellKey(machine.cell_name) === cellKey(selectedCellName));
  const machinesWithCapacity = summaryMachines.filter((machine) => machineGoals.some((goal) => goal.machine_id === machine.id)).length;
  const displaySummary = summary && !effectiveGoalsLoading && !cellsLoading && !machinesLoading && !cellsError && !machinesError && !goalsError && !summaryError ? { ...summary, totalCells: summaryCells.length, totalMachines: summaryMachines.length, ...cellGoalCounts(summaryCells, { goals: visibleGoals, machines, machineGoals, shift: selectedShift, date }) } : null;
  const figure = (key) => summaryLoading || !displaySummary ? '—' : displaySummary[key];
  const queryError =
    cellsError ||
    machinesError ||
    goalsError ||
    summaryError ||
    (activeTab === 'links' && operatorsError);
  const filtered = Boolean(cellSearch || machineSearch || cellStatusFilter !== 'all' || selectedCell !== 'all');
  const clearFilters = () => { setCellSearch(''); setMachineSearch(''); setCellStatusFilter('all'); if (selectedCell !== 'all') setCatalogFilter('cell', 'all'); };
  const openCellEdit = (cell) => { setEditingCell(cell); setCellDialogOpen(true); };
  const catalog = {
    cells: filteredCells, machines, machineGoals, goals: visibleGoals, goalsLoading: effectiveGoalsLoading || Boolean(goalsError), machineSearch, canEdit, shift: selectedShift, date,
    cellBusy: mutationToggleCellActive.isPending, machineBusy: mutationToggleMachineActive.isPending,
    onDetail: setDetailCell, onEditCell: openCellEdit, onDeleteCell: openCellDelete, onToggleCell: (cell, active) => mutationToggleCellActive.mutate({ id: cell.id, active }),
    onNewMachine: openNewMachineDialog, onEditMachine: openEditMachineDialog, onDeleteMachine: openMachineDelete, onToggleMachine: (machine, active) => mutationToggleMachineActive.mutate({ ...machine, active }),
  };
  // Só depois de ler as máquinas do cadastro: antes disso todas pareceriam faltar e poderiam ser cadastradas em dobro.
  const manualImport = !machinesLoading && !machinesError && !cellsLoading && !cellsError && (
    <ManualReportMachineImport cells={activeCells} machines={machines} canEdit={canEdit} createMachine={guardMutation(createWorkstation)} onCreated={async () => { invalidateMachineQueries(); await refetchMachines(); refetchSummary(); }} />
  );
  const viewSwitch = (label) => (
    <div role="group" aria-label={label} className="cl-segment">
      <button type="button" aria-label="Lista" aria-pressed={cellView === 'list'} title="Ver em lista" onClick={() => setCellView('list')}><List className="size-4" aria-hidden="true" /></button>
      <button type="button" aria-label="Cards" aria-pressed={cellView === 'cards'} title="Ver em cartões" onClick={() => setCellView('cards')}><LayoutGrid className="size-4" aria-hidden="true" /></button>
    </div>
  );

  return (
    <div className={cn('cells-ledger', embedded && 'cells-ledger-embedded')}>
      {!embedded && <header className="cl-page-head"><h1>Células, Máquinas e Metas</h1></header>}
      <Tabs value={activeTab} onValueChange={setActiveTab} className="cl-stack">
        <div className="cl-toolbar">
          <TabsList aria-label="Gestão de células, metas e vínculos" className="cl-views">
            {TABS.map(([id, label]) => <TabsTrigger key={id} value={id} className="cl-view">{label}</TabsTrigger>)}
          </TabsList>
          <div className="cl-scope">
            <div className="cl-date" role="group" aria-label="Dia">
              <Button variant="outline" size="icon" aria-label="Dia anterior" title="Dia anterior" onClick={() => navigateDate(-1)}><ChevronLeft className="size-4" /></Button>
              <span className="b3-cells-native-date">
                <input aria-label={activeTab === 'goals' ? 'Data das metas' : 'Data dos cadastros e metas'} type="date" value={date} onChange={event => event.target.value && setDate(event.target.value)} />
                <span aria-hidden="true">{date.split('-').reverse().join('/')}</span>
              </span>
              <Button variant="outline" size="icon" aria-label="Próximo dia" title="Próximo dia" onClick={() => navigateDate(1)}><ChevronRight className="size-4" /></Button>
            </div>
            <p className="cl-weekday"><span>{isToday ? `Hoje, ${weekday}` : weekday}</span>{!isToday && <Button variant="ghost" size="sm" onClick={() => setDate(todayStr())}>Hoje</Button>}</p>
            <select aria-label="Filtrar cadastros por turno" value={selectedShift} onChange={event => setCatalogFilter('shift', event.target.value)}><option value="all">Todos os turnos</option>{SHIFTS.map(shift => <option key={shift} value={shift}>{shift}</option>)}</select>
            <select aria-label="Filtrar cadastros por célula" value={selectedCell} onChange={event => setCatalogFilter('cell', event.target.value)}><option value="all">Todas as células</option>{cells.map(cell => <option key={cell.id} value={cell.id}>{cell.name}</option>)}</select>
          </div>
        </div>

        <dl className="cl-figures" aria-label="Indicadores de células, máquinas e metas">
          {[
            ['Total de células', 'totalCells'],
            ['Células ativas', 'activeCells'],
            ['Máquinas e postos', 'totalMachines', `${machinesWithCapacity} com capacidade informada`],
            [isToday ? 'Com meta hoje' : 'Com meta na data', 'activeGoals'],
            [isToday ? 'Sem meta hoje' : 'Sem meta na data', 'cellsWithoutGoal'],
          ].map(([label, key, note]) => (
            <div key={key} className="cells-kpi-card" data-warn={key === 'cellsWithoutGoal' && Number(displaySummary?.[key]) > 0}>
              <dt>{label}{note && displaySummary && <small>{note}</small>}</dt>
              <dd><strong>{figure(key)}</strong></dd>
            </div>
          ))}
        </dl>

        {queryError && (
          <div role="alert" className="cl-note" data-tone="danger">
            <span>Não foi possível carregar todos os cadastros. {friendlyErrorMessage(queryError)}</span>
            <Button variant="outline" size="sm" onClick={() => queryClient.invalidateQueries()}>Tentar novamente</Button>
          </div>
        )}

        <TabsContent value="cells" className="cl-stack">
          <div className="cl-bar">
            <div className="cl-search"><Search aria-hidden="true" /><Input aria-label="Pesquisar células" placeholder="Buscar por célula, descrição ou máquina" value={cellSearch} onChange={event => setCellSearch(event.target.value)} /></div>
            <select aria-label="Filtrar por máquina" value={machineSearch} onChange={event => setMachineSearch(event.target.value)}><option value="">Todas as máquinas</option>{machines.map(machine => <option key={machine.id} value={machine.name}>{machine.name}</option>)}</select>
            <select aria-label="Situação das células" value={cellStatusFilter} onChange={event => setCellStatusFilter(event.target.value)}><option value="all">Ativas e inativas</option><option value="active">Ativas</option><option value="inactive">Inativas</option></select>
            <span role="status" className="cl-count">{!cellsLoading && !machinesLoading && !cellsError && `${filteredCells.length} ${filteredCells.length === 1 ? 'célula' : 'células'}`}</span>
            {viewSwitch('Visualização das células')}
            <div className="cl-bar-actions">
              <Button variant="outline" onClick={() => openNewMachineDialog()} disabled={!canEdit || activeCells.length === 0}><Plus className="size-4" />Nova máquina/posto</Button>
              <Button onClick={() => openCellEdit(null)} disabled={!canEdit}><Plus className="size-4" />Nova Célula</Button>
            </div>
          </div>
          {!filtered && manualImport}
          {orphanMachines.length > 0 && (
            <div className="cl-note" data-tone="warning">
              <span><strong>Postos com célula não encontrada.</strong> Edite o vínculo destes postos para usar uma célula do cadastro atual.</span>
              {orphanMachines.map((machine) => (
                <Button key={machine.id} variant="outline" size="sm" disabled={!canEdit} onClick={() => openEditMachineDialog(machine)}>
                  {machine.name} ({machine.cell_name})
                </Button>
              ))}
            </div>
          )}
          {cellsLoading || machinesLoading ? (
            <Loading label="Carregando células e postos..." />
          ) : filteredCells.length === 0 ? (!cellsError && (
            <div className="cl-empty">
              <h2>Nenhuma célula encontrada</h2>
              <p>{filtered ? 'Nenhum cadastro corresponde aos filtros escolhidos.' : 'Cadastre a primeira célula para organizar as máquinas e as metas do setor.'}</p>
              {filtered
                ? <Button variant="outline" onClick={clearFilters}>Limpar filtros</Button>
                : canEdit && <Button variant="outline" onClick={() => openCellEdit(null)}><Plus className="size-4" />Cadastrar célula</Button>}
            </div>
          )) : cellView === 'list' ? (
            <CellsCatalogReference {...catalog} operators={operators} canEditTeam={canEditTeam} openCell={openCell} />
          ) : (
            <CellCards {...catalog} goalsLabel={isToday ? 'Metas hoje' : 'Metas na data'} />
          )}
          {filtered && manualImport}
        </TabsContent>

        <TabsContent value="goals" className="cl-stack">
          {(selectedCell !== 'all' || selectedShift !== 'all' || selectedUnit) && (
            <div className="cl-note" data-tone="info">
              <span>Mostrando só as metas de {[selectedCell === 'all' ? null : selectedCellName, selectedShift === 'all' ? null : selectedShift, selectedUnit ? getUnitLabel(selectedUnit) : null].filter(Boolean).join(', ')}.</span>
              <Button size="sm" variant="outline" onClick={() => setSearchParams(current => { const next = new URLSearchParams(current); for (const key of ['cell', 'shift', 'unit']) next.delete(key); return next; })}>Mostrar todas as metas</Button>
            </div>
          )}
          <div className="cl-goals-grid">
            <DailyGoalEditor
              date={date}
              activeCells={activeCells.filter(cell => selectedCell === 'all' || cell.id === selectedCell || cell.name === selectedCell)}
              onSaved={refreshGoals}
            />
            <section className="cl-panel">
              <header className="cl-panel-head">
                <h2>Metas vigentes na data ({tableGoals.length})</h2>
                <p>Permanecem vigentes até uma nova revisão da mesma célula e turno, inclusive quando a unidade muda.</p>
              </header>
              {effectiveGoalsLoading ? (
                <Loading label="Carregando metas..." />
              ) : !tableGoals.length ? (!goalsError && (
                <p className="cl-well-empty">Nenhuma meta vigente {selectedCell !== 'all' || selectedShift !== 'all' || selectedUnit ? 'neste recorte' : 'para a data selecionada'}. Cadastre a primeira meta no formulário.</p>
              )) : (
                <CellGoalsTable goals={tableGoals} canEdit={canEdit} onEdit={openEditGoalDialog} onRemove={setGoalToRemove} />
              )}
              {displaySummary?.summedCells.length > 0 && <p className="cl-foot">Com a meta somada das máquinas, em Metas por máquina: {displaySummary.summedCells.join(', ')}.</p>}
            </section>
          </div>
          <MachineGoalEditor canEdit={canEdit} date={date} cellName={selectedCellName} shift={selectedShift} />
          <details className="cl-panel cl-disclosure">
            <summary><ChevronRight className="cl-chevron size-4" aria-hidden="true" />Metas e capacidades mensais</summary>
            <div><MonthlyGoalsManager /></div>
          </details>
        </TabsContent>

        <TabsContent value="links" className="cl-stack">
          <div className="cl-bar">
            <p className="cl-lead">Para alterar vínculos e turnos, acesse a Gestão de Operadores.</p>
            {viewSwitch('Visualização dos vínculos')}
            <Button asChild variant="outline"><Link to="/operadores">Acessar Operadores<ExternalLink className="size-4" /></Link></Button>
          </div>
          {operatorsLoading || cellsLoading ? (
            <Loading label="Carregando operadores..." />
          ) : !activeCells.length && !operators.length ? (!queryError && (
            <div className="cl-empty"><h2>Nenhum vínculo para mostrar</h2><p>Nenhuma célula ou operador cadastrado neste setor.</p></div>
          )) : (
            <CellLinks groups={operatorsByCell} machineName={machineName} view={cellView} />
          )}
        </TabsContent>
      </Tabs>

      <PeopleCoverageSummary from={date} compact />

      <Dialog
        open={Boolean(detailCell)}
        onOpenChange={(open) => {
          if (!open) setDetailCell(null);
        }}
      >
        <DialogContent className="leoflow-design-dialog cells-admin-dialog sm:max-w-xl">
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
              <dl className="grid gap-3">
                <div>
                  <dt className="text-muted-foreground">Situação</dt>
                  <dd>{detailCell.active !== false ? 'Ativa' : 'Inativa'}</dd>
                </div>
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
                      {hoursFromCapacity(detailCell) && !detailCell[`hoursShift${i + 1}`] ? 'inativo' : `${fmt(detailCell[`hoursShift${i + 1}`])}h`}
                    </span>
                  </div>
                ))}
              </div>
              <p>
                {machines.filter((m) => cellKey(m.cell_name) === cellKey(detailCell.name)).length}{' '}
                postos e{' '}
                {effectiveGoals.filter((g) => cellKey(g.cell_name || g.area_name) === cellKey(detailCell.name)).length}{' '}
                metas vigentes em {date.split('-').reverse().join('/')}
              </p>
              <Button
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

      <GoalRemoveDialog
        target={canEdit && goalToRemove && { title: `Remover a meta de ${goalToRemove.cell_name || goalToRemove.area_name} no ${goalToRemove.shift}?`, text: `Saem todas as revisões em ${goalToRemove.metric_unit_label || getUnitLabel(normalizeProductionUnit(goalToRemove.metric_unit))} desta célula neste turno, inclusive as de outras datas. Não dá para desfazer.` }}
        busy={mutationDeleteGoal.isPending} onClose={() => setGoalToRemove(null)} onConfirm={() => mutationDeleteGoal.mutate(goalToRemove)} />

      {/* DIÁLOGO MODAL: CADASTRAR/EDITAR CÉLULA */}
      <Dialog open={cellDialogOpen && canEdit} onOpenChange={setCellDialogOpen}>
        <DialogContent className={`leoflow-design-dialog cells-admin-dialog ${editingCell ? 'max-h-[92vh] overflow-y-auto sm:max-w-[780px]' : 'sm:max-w-[520px]'}`}>
          <DialogHeader>
            <DialogTitle className="font-bold text-foreground">
              {editingCell
                ? 'Editar Célula Produtiva'
                : 'Cadastrar Nova Célula'}
            </DialogTitle>
            <DialogDescription className="text-xs text-muted-foreground">
              Configure o nome, as horas por turno e como a meta é formada.
              {editingCell ? ' Abaixo, vincule as máquinas desta célula e defina a meta e as capacidades de cada uma.' : ''}
            </DialogDescription>
          </DialogHeader>
          <div className="pt-3">
            <CellForm
              onSubmit={handleCellSubmit}
              saving={cellSaving}
              editing={editingCell}
              capacityCell={cells.find(hoursFromCapacity) || null}
              onCancel={() => {
                setEditingCell(null);
                setCellDialogOpen(false);
              }}
            />
            {editingCell && <CellMachinesEditor cell={editingCell} machines={machines} goals={machineGoals} canEdit={canEdit}
              onNewMachine={({ cell: name, ...initial }) => { setCellDialogOpen(false); openNewMachineDialog(name, initial.name ? initial : null); }}
              onEditMachine={(machine) => { setCellDialogOpen(false); openEditMachineDialog(machine); }} />}
          </div>
        </DialogContent>
      </Dialog>

      <MachineDeleteDialog machine={canEdit ? machineToDelete : null} onClose={closeMachineDelete}
        inUse={mutationDeleteMachine.error?.name === 'MachineInUseError' ? mutationDeleteMachine.error.reasons : null}
        busy={mutationDeleteMachine.isPending || mutationToggleMachineActive.isPending}
        onDelete={(machine) => mutationDeleteMachine.mutate(machine.id)}
        onDeactivate={(machine) => mutationToggleMachineActive.mutate({ ...machine, active: false }, { onSuccess: closeMachineDelete })} />

      <MachineDeleteDialog kind="cell" machine={canEdit ? cellToDelete : null} onClose={closeCellDelete}
        inUse={mutationDeleteCell.error?.name === 'CellInUseError' ? mutationDeleteCell.error.reasons : null}
        busy={mutationDeleteCell.isPending || mutationToggleCellActive.isPending}
        onDelete={(cell) => mutationDeleteCell.mutate(cell.id)}
        onDeactivate={(cell) => mutationToggleCellActive.mutate({ id: cell.id, active: false }, { onSuccess: closeCellDelete })} />

      {/* CADASTRO ÚNICO DE MÁQUINA (identificação, capacidade e meta da célula) */}
      <MachineDialog open={machineDialogOpen && canEdit} onOpenChange={(value) => { setMachineDialogOpen(value); if (!value) setEditingMachine(null); }}
        machine={editingMachine} defaultCell={machineDefaultCell} initial={machineInitial} cells={activeCells} machines={machines} goals={machineGoals} cellGoals={effectiveGoals} canEdit={canEdit}
        createMachine={guardMutation(createWorkstation)} updateMachine={guardMutation(updateWorkstation)} updateCellMode={guardMutation(updateCell)}
        team={team} saveTeam={guardTeam(saveWorkstationTeam)} onEditExisting={openEditMachineDialog}
        onSaved={(result) => { if (result?.cell) setOpenCell({ id: result.cell }); return refreshAfterMachine(result); }} />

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
                <Label htmlFor="goal-date" className="text-xs font-bold text-foreground">
                  Data
                </Label>
                <Input
                  id="goal-date"
                  type="date"
                  value={gDate}
                  onChange={(e) => setGDate(e.target.value)}
                  className="rounded-xl border-border/60 h-10 text-sm bg-transparent"
                  required
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="goal-shift" className="text-xs font-bold text-foreground">
                  Turno
                </Label>
                <Select value={gShift} onValueChange={setGShift}>
                  <SelectTrigger id="goal-shift" className="rounded-xl border-border/60 bg-transparent h-10 text-sm">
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
              <Label htmlFor="goal-cell" className="text-xs font-bold text-foreground">
                Célula
              </Label>
              <Select value={gCell} onValueChange={setGCell}>
                <SelectTrigger id="goal-cell" className="rounded-xl border-border/60 bg-transparent h-10 text-sm">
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
                <Label htmlFor="goal-target" className="text-xs font-bold text-foreground">
                  Meta de Produção
                </Label>
                <Input
                  id="goal-target"
                  type="number"
                  step="any"
                  value={gTarget}
                  onChange={(e) => setGTarget(withoutThousands(e.target.value))}
                  placeholder="Ex: 150"
                  className="rounded-xl border-border/60 h-10 text-sm bg-transparent font-bold"
                  required
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="goal-capacity" className="text-xs font-bold text-foreground">
                  Capacidade Estimada
                </Label>
                <Input
                  id="goal-capacity"
                  type="number"
                  step="any"
                  value={gCapacity}
                  onChange={(e) => setGCapacity(withoutThousands(e.target.value))}
                  placeholder="Ex: 150"
                  className="rounded-xl border-border/60 h-10 text-sm bg-transparent font-bold"
                />
              </div>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="goal-unit" className="text-xs font-bold text-foreground">
                Unidade Métrica
              </Label>
              <Select value={gUnit} onValueChange={setGUnit}>
                <SelectTrigger id="goal-unit" className="rounded-xl border-border/60 bg-transparent h-10 text-sm">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent className="rounded-xl">
                  <SelectItem value="peças">Peças</SelectItem>
                  <SelectItem value="metros">Metros Lineares</SelectItem>
                  <SelectItem value="chapas">Chapas</SelectItem>
                  <SelectItem value="capas">Capas</SelectItem>
                  <SelectItem value="volumes">Volumes</SelectItem>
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

/** O formato da lista já aparece enquanto ela carrega: a tela não pula quando os dados chegam. */
function Loading({ label }) {
  return (
    <div role="status" className="cl-loading">
      <p>{label}</p>
      {[0, 1, 2, 3, 4].map((row) => <span key={row} aria-hidden="true"><i /><i /><i /></span>)}
    </div>
  );
}
