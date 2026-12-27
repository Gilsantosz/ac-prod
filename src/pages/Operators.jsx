import { refreshPeopleAfterSave } from '@/lib/peopleRefresh';
import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import {
  HardHat,
  UsersRound,
  UserRoundX,
  ChevronLeft,
  ChevronRight,
  Plus,
  Edit2,
  CheckCircle,
  XCircle,
  Unlock,
  Search,
  History,
  RefreshCw,
  KeyRound,
  Trash2,
  ShieldAlert,
  RotateCcw,
  MoreVertical,
  Factory,
  Settings,
  Building2,
  LayoutGrid,
  List,
  Clock3,
  FileSpreadsheet,
} from 'lucide-react';

import { CellIcon, ShiftLabel } from '@/components/daily/DailyTableElements';
import PeopleCoverageSummary from '@/components/people/PeopleCoverageSummary';
import '@/components/users/adminDesignRevision.css';
import OperatorList from '@/components/operators/OperatorList';
import { operatorDirectorySummary, operatorLocked, operatorInWorkPeriod, operatorSearchText } from '@/components/operators/operatorDirectory';
import '@/styles/people-reference-v3.css';
import { generateOperatorLogin } from '@/lib/peopleOperatorLink';
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
} from '@/components/ui/dropdown-menu';
import '@/components/cells/cellsGoalsDesign.css';
import '@/components/operators/operatorEditorDesign.css';
import '@/styles/reference-admin-fidelity.css';
import { Card } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';
import { DismissibleModal, DismissibleModalTitle } from '@/components/ui/dismissible-modal';
import { useCells } from '@/hooks/useCells';
import { useAuth } from '@/lib/AuthContext';
import { PeopleModuleNav } from '@/components/people/PeopleShared';
import { usePageAccess } from '@/hooks/usePageAccess';
import { getWorkspaceContext } from '@/lib/sectorWorkspaceRuntime.mjs';
import { visibleOperator } from '@/lib/selectedSectorPresentation';
import { fetchProductionMachines } from '@/lib/traceabilityService';
import { friendlyErrorMessage } from '@/lib/friendlyErrors';
import { officialShiftTimes } from '@/lib/shiftClock';
import {
  fetchOperators,
  fetchOperatorEmployeeRecords,
  createOperator,
  updateOperator,
  deleteOperator,
  unlockOperator,
  fetchAccessAttempts,
} from '@/lib/operatorAdminService';
import { linkedCellIds, linkedMachineIds, linkedPrimaryMachineId, retiredMachines, withMachineCells } from '@/lib/operatorLinks';

const OperatorImportDialog = lazy(() => import('@/components/operators/OperatorImportDialog'));

export default function Operators() {
  const { canEdit, guardMutation } = usePageAccess('/operadores');
  const context = getWorkspaceContext();
  const queryClient = useQueryClient();
  const { user } = useAuth();
  const [searchTerm, setSearchTerm] = useState('');
  const [cellFilter, setCellFilter] = useState('all');
  const [shiftFilter, setShiftFilter] = useState('all');
  const [statusFilter, setStatusFilter] = useState('all');
  const [page, setPage] = useState(1);
  const [pageSizes, setPageSizes] = useState({list:8,cards:12});
  const [sort, setSort] = useState({ key: 'name', direction: 'asc' });
  const [clock, setClock] = useState(() => new Date());
  useEffect(() => {
    const timer = setInterval(() => setClock(new Date()), 60000);
    return () => clearInterval(timer);
  }, []);
  const [view, setView] = useState(() => { try { return localStorage.getItem('leoflow:operators-view') === 'cards' ? 'cards' : 'list'; } catch { return 'list'; } });
  const pageSize = pageSizes[view];
  const setPageSize = size => setPageSizes(current => ({ ...current, [view]:size }));
  const selectView = value => { setView(value); try { localStorage.setItem('leoflow:operators-view', value); } catch { /* Preference is optional. */ } };

  // Modais
  const [formModalOpen, setFormModalOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [selectedOperator, setSelectedOperator] = useState(null);
  const [historyModalOpen, setHistoryModalOpen] = useState(false);
  const [historyLoginName, setHistoryLoginName] = useState(null);
  const [operatorToDelete, setOperatorToDelete] = useState(null);

  // Queries
  const {
    data: operators = [],
    isLoading: loadingOperators,
    isFetching: refreshingOperators,
    error: operatorsError,
    refetch: refetchOperators,
  } = useQuery({
    // The cells page caches raw rows; this editor requires the joined assignments.
    queryKey: ['operators-admin-detail-list', context?.id, context?.generation],
    queryFn: fetchOperators,
  });

  const {
    activeCells = [],
    isFetched: cellsFetched,
    error: cellsError,
  } = useCells();

  // Buscar todas as máquinas de todas as células para poder associar
  const {
    data: allMachines = [],
    isLoading: loadingMachines,
    error: machinesError,
  } = useQuery({
    queryKey: ['all-machines-admin', context?.id, context?.generation],
    queryFn: () => fetchProductionMachines(null),
  });
  const loadingData = loadingOperators || loadingMachines || !cellsFetched;
  const dataError = operatorsError || machinesError || cellsError;
  // O posto principal vai para a escala: a Capacidade relê junto.
  const invalidateOperators = () => { void refreshPeopleAfterSave(queryClient); void queryClient.invalidateQueries({ queryKey: ['capacity-engine'] }); };

  // Mutações
  const createMut = useMutation({
    mutationFn: guardMutation(createOperator),
    onSuccess: () => {
      invalidateOperators();
      toast.success('Operador cadastrado com sucesso!');
      setFormModalOpen(false);
    },
    onError: (err) => toast.error(friendlyErrorMessage(err, 'Erro ao cadastrar operador')),
  });

  const updateMut = useMutation({
    mutationFn: guardMutation(({ id, data }) => updateOperator(id, data)),
    onSuccess: () => {
      invalidateOperators();
      toast.success('Operador atualizado com sucesso!');
      setFormModalOpen(false);
    },
    onError: (err) => toast.error(friendlyErrorMessage(err, 'Erro ao atualizar operador')),
  });

  const toggleStatusMut = useMutation({
    mutationFn: guardMutation(({ id, data }) => updateOperator(id, data)),
    onSuccess: () => {
      invalidateOperators();
      toast.success('Status do operador atualizado!');
    },
    onError: (err) => toast.error(friendlyErrorMessage(err, 'Erro ao alterar status')),
  });

  const unlockMut = useMutation({
    mutationFn: guardMutation(unlockOperator),
    onSuccess: () => {
      invalidateOperators();
      toast.success('Operador desbloqueado com sucesso!');
    },
    onError: (err) =>
      toast.error(friendlyErrorMessage(err, 'Erro ao desbloquear operador')),
  });

  const deleteMut = useMutation({
    mutationFn: guardMutation(({ id, confirmation }) => deleteOperator(id, confirmation)),
    onSuccess: () => {
      invalidateOperators();
      queryClient.invalidateQueries({ queryKey: ['operators'] });
      toast.success(
        'Colaborador excluído. O histórico produtivo continua identificado com o nome dele.',
      );
      setOperatorToDelete(null);
    },
    onError: (err) => toast.error(friendlyErrorMessage(err, 'Erro ao excluir operador')),
  });
  // Filtragem de operadores local
  const filteredOperators = operators.filter((op) => {
    const display = visibleOperator(op, context, allMachines);
    const term = operatorSearchText(searchTerm.trim());
    const isLocked = operatorLocked(op, clock);
    const matchesSearch =
      !term ||
      [op.name, op.login_name, op.corporate_id].some((value) =>
        operatorSearchText(value).includes(term),
      );
    const matchesCell =
      cellFilter === 'all' ||
      display.primary_cell?.id === cellFilter ||
      display.cell_assignments?.some(
        (a) => a.active && a.cell_id === cellFilter,
      ) ||
      display.cells?.includes(
        activeCells.find((c) => c.id === cellFilter)?.name,
      );
    const matchesShift = shiftFilter === 'all' || op.shift === shiftFilter;
    const matchesStatus =
      statusFilter === 'all' ||
      (statusFilter === 'active' && op.active !== false && !isLocked) ||
      (statusFilter === 'inactive' && op.active === false) ||
      (statusFilter === 'locked' && isLocked) ||
      (statusFilter === 'working' && operatorInWorkPeriod(op, clock, context?.timezone));
    return matchesSearch && matchesCell && matchesShift && matchesStatus;
  }).sort((a, b) => {
    const value = op => sort.key === 'cell' ? visibleOperator(op, context, allMachines).primary_cell?.name || '' : sort.key === 'status' ? operatorLocked(op, clock) ? 'Bloqueado' : op.active === false ? 'Inativo' : 'Ativo' : op[sort.key] || '';
    return String(value(a)).localeCompare(String(value(b)), 'pt-BR', { numeric: true, sensitivity: 'base' }) * (sort.direction === 'asc' ? 1 : -1);
  });
  const operatorSummary = operatorDirectorySummary(operators, clock, context?.timezone);
  const percentage = count => operators.length ? `${(count / operators.length * 100).toLocaleString('pt-BR', { maximumFractionDigits: 1 })}% do total` : 'Nenhum operador cadastrado';
  const toggleSort = key => { setSort(current => ({ key, direction: current.key === key && current.direction === 'asc' ? 'desc' : 'asc' })); setPage(1); };
  useEffect(() => {
    setPage(1);
  }, [searchTerm, cellFilter, shiftFilter, statusFilter, pageSize]);
  const totalPages = Math.max(
    1,
    Math.ceil(filteredOperators.length / pageSize),
  );
  const currentPage = Math.min(page, totalPages);
  const firstIndex = (currentPage - 1) * pageSize;
  const displayedOperators = filteredOperators.slice(
    firstIndex,
    firstIndex + pageSize,
  );

  const clearFilters = () => {
    setSearchTerm('');
    setCellFilter('all');
    setShiftFilter('all');
    setStatusFilter('all');
  };

  const handleEditClick = (op) => {
    setSelectedOperator(op);
    setFormModalOpen(true);
  };

  const handleCreateClick = () => {
    setSelectedOperator(null);
    setFormModalOpen(true);
  };

  const cellOfMachine = Object.fromEntries(allMachines.map((machine) => [machine.id, machine.cell_id]));
  const handleToggleActive = (op) => {
    toggleStatusMut.mutate({
      id: op.id,
      data: {
        ...op,
        active: op.active === false,
        cell_ids: withMachineCells(linkedCellIds(op), linkedMachineIds(op), cellOfMachine),
        machine_ids: linkedMachineIds(op),
        primary_cell_id: op.primary_cell_id,
        primary_machine_id: linkedPrimaryMachineId(op),
      },
    });
  };

  const handleUnlock = (op) => {
    unlockMut.mutate(op.id);
  };

  const handleViewAttempts = (loginName) => {
    setHistoryLoginName(loginName);
    setHistoryModalOpen(true);
  };

  return (
    <div className="cells-goals-page operators-design people-admin-operators lf4-operators">
      <div className="people-module-nav-host"><div className="people-workspace-bar"><PeopleModuleNav user={user} /></div></div>
      <header className="cells-page-header">
        <div className="flex min-w-0 items-center gap-4">
          <span className="cells-header-icon">
            <LayoutGrid aria-hidden="true" className="size-6" />
          </span>
          <div>
            <p className="people-v3-eyebrow">Gestão</p>
            <h1>Gestão de Operadores</h1>
            <p>Gerencie acessos, células, máquinas e turnos da equipe.</p>
          </div>
        </div>
        <div className="cells-header-actions">
          <Button
            variant="outline"
            onClick={() => {
              refetchOperators();
              queryClient.invalidateQueries({
                queryKey: ['all-machines-admin'],
              });
            }}
            disabled={refreshingOperators}
            className="cells-outline-button"
          >
            <RefreshCw
              className={`size-5 ${refreshingOperators ? 'animate-spin' : ''}`}
            />{' '}
            Atualizar
          </Button>
          <Button
            variant="outline"
            onClick={() => setImportOpen(true)}
            disabled={!canEdit || loadingData || Boolean(dataError)}
            className="cells-outline-button"
            title="Cadastrar vários operadores de uma vez a partir de uma planilha Excel"
          >
            <FileSpreadsheet className="size-5" /> Importar planilha
          </Button>
          <Button
            onClick={handleCreateClick}
            disabled={!canEdit || loadingData || Boolean(dataError)}
            className="cells-primary-button"
          >
            <Plus className="size-5" /> Novo Operador
          </Button>
        </div>
      </header>
      <section className="lf4-operator-metrics" aria-label="Resumo de operadores">
        {[
          ['Total de operadores', operatorSummary.total, UsersRound, 'blue', 'Equipe cadastrada no setor'],
          ['Operadores ativos', operatorSummary.active, CheckCircle, 'green', percentage(operatorSummary.active)],
          ['Em período de trabalho', operatorSummary.working, Clock3, 'amber', percentage(operatorSummary.working)],
          ['Inativos ou bloqueados', operatorSummary.unavailable, UserRoundX, 'red', percentage(operatorSummary.unavailable)],
        ].map(([label, value, Icon, tone, caption]) => <article key={label} data-tone={tone} className="lf4-op-metric">
          <span className="lf4-op-icon"><Icon aria-hidden="true" /></span><div><p>{label}</p><strong>{loadingData || dataError ? '—' : value}</strong><small>{loadingData || dataError ? 'Aguardando dados' : caption}</small></div>
        </article>)}
      </section>
      <div className="operators-directory-toolbar"><div className="operators-filters">
        <div className="relative">
          <Search className="cells-search-icon" aria-hidden="true" />
          <Input
            aria-label="Buscar operadores"
            placeholder="Buscar por nome, login ou matrícula..."
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
          />
        </div>
        <select
          aria-label="Filtrar operadores por célula"
          value={cellFilter}
          onChange={(e) => setCellFilter(e.target.value)}
        >
          <option value="all">Todas as células</option>
          {activeCells.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </select>
        <select
          aria-label="Filtrar operadores por turno"
          value={shiftFilter}
          onChange={(e) => setShiftFilter(e.target.value)}
        >
          <option value="all">Todos os turnos</option>
          {['1º Turno', '2º Turno', '3º Turno'].map((shift) => (
            <option key={shift}>{shift}</option>
          ))}
        </select>
        <select
          aria-label="Filtrar operadores por status"
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
        >
          <option value="all">Todas as situações</option>
          <option value="active">Ativos</option>
          <option value="working">Em período de trabalho</option>
          <option value="inactive">Inativos</option>
          <option value="locked">Bloqueados</option>
        </select>
      </div>
      <div role="group" aria-label="Visualização de operadores" className="operator-view-switch"><Button variant={view === 'list' ? 'default' : 'ghost'} aria-pressed={view === 'list'} onClick={() => selectView('list')}><List className="size-4" />Lista</Button><Button variant={view === 'cards' ? 'default' : 'ghost'} aria-pressed={view === 'cards'} onClick={() => selectView('cards')}><LayoutGrid className="size-4" />Cartões</Button></div>
      </div>
      {dataError && (
        <div
          role="alert"
          className="rounded-xl border border-destructive/30 bg-destructive/5 p-4 text-sm text-destructive"
        >
          Não foi possível carregar os cadastros: {dataError.message}
          <Button
            variant="outline"
            className="ml-3"
            onClick={() => queryClient.invalidateQueries()}
          >
            Tentar novamente
          </Button>
        </div>
      )}
      {dataError ? null : loadingData ? (
        <div role="status" className="cells-empty">
          <RefreshCw className="size-7 animate-spin text-blue-600" />
          <p>Carregando operadores e vínculos...</p>
        </div>
      ) : !filteredOperators.length && view === 'cards' ? (
        <div className="cells-empty">
          <HardHat className="size-10" />
          <h2>Nenhum operador encontrado</h2>
          <p>
            {operators.length
              ? 'Ajuste os filtros para encontrar os operadores.'
              : 'Cadastre um novo operador para iniciar.'}
          </p>
          {(searchTerm ||
            cellFilter !== 'all' ||
            shiftFilter !== 'all' ||
            statusFilter !== 'all') && (
            <Button variant="outline" onClick={clearFilters}>
              Limpar filtros
            </Button>
          )}
        </div>
      ) : view === 'list' ? (
        <OperatorList hasFilters={Boolean(searchTerm || cellFilter !== 'all' || shiftFilter !== 'all' || statusFilter !== 'all')} onClear={clearFilters} operators={displayedOperators} context={context} machines={allMachines} canEdit={canEdit} canDelete={user?.role === 'admin'} onDelete={setOperatorToDelete} onEdit={handleEditClick} onHistory={handleViewAttempts} onToggleActive={handleToggleActive} onUnlock={handleUnlock} sort={sort} onSort={toggleSort} busy={toggleStatusMut.isPending || unlockMut.isPending} now={clock} />
      ) : (
        <div className="operators-grid">
          {displayedOperators.map((op) => {
            // Only the projection is displayed. Edits retain the authorized server flow and original assignments.
            const display = visibleOperator(op, context, allMachines);
            const isLocked =
              op.locked_until && new Date(op.locked_until) > new Date();
            const activeCellsCount =
              display.cell_assignments?.filter((a) => a.active).length || 0;
            const activeMachinesCount =
              display.machine_assignments?.filter((a) => a.active).length || 0;
            const initials = String(op.name || '')
              .split(/[\s/]+/)
              .filter(Boolean)
              .slice(0, 2)
              .map((part) => part[0])
              .join('')
              .toUpperCase();
            return (
              <Card
                key={op.id}
                className="operators-card"
                data-testid="operator-card"
                aria-label={`Operador ${op.name}`}
              >
                <header className="operators-card-header">
                  <span className="operators-avatar" aria-hidden="true">
                    {initials}
                  </span>
                  <div className="min-w-0 flex-1">
                    <h2 title={op.name}>{op.name}</h2>
                    <p title={`@${op.login_name}`}>@{op.login_name}</p>
                    {op.corporate_id && <p>Matrícula {op.corporate_id}</p>}
                  </div>
                  <div className="operators-badges">
                    <span
                      className={`cells-status ${isLocked ? 'operators-locked' : op.active !== false ? 'cells-status-active' : 'cells-status-inactive'}`}
                    >
                      <span className="size-2 rounded-full bg-current" />
                      {isLocked
                        ? 'Bloqueado'
                        : op.active !== false
                          ? 'Ativo'
                          : 'Inativo'}
                    </span>
                    <Badge
                      variant="outline"
                      className={
                        op.replacement_enabled
                          ? 'operators-replacement'
                          : 'operators-no-replacement'
                      }
                    >
                      <RotateCcw className="size-3" />
                      {op.replacement_enabled
                        ? 'Reposição liberada'
                        : 'Sem baixa de reposição'}
                    </Badge>
                  </div>
                </header>
                <div className="operators-primary-links">
                  <div>
                    <CellIcon
                      cell={display.primary_cell?.name}
                      className="size-7 rounded-full"
                      iconClassName="size-4"
                    />
                    <div className="min-w-0">
                      <p>Célula principal</p>
                      <strong title={display.primary_cell?.name}>
                        {display.primary_cell?.name || 'Nenhuma neste setor'}
                      </strong>
                    </div>
                  </div>
                  <div>
                    <span className="operators-machine-icon">
                      <Settings className="size-4" />
                    </span>
                    <div className="min-w-0">
                      <p>Máquina principal</p>
                      <strong title={display.primary_machine?.name}>
                        {display.primary_machine?.name || 'Nenhuma neste setor'}
                      </strong>
                    </div>
                  </div>
                </div>
                <div className="operators-shift">
                  <ShiftLabel shift={op.shift || 'Sem turno'} clock />
                  <span>
                    {op.shift_start_time && op.shift_end_time
                      ? `${String(op.shift_start_time).slice(0, 5)} – ${String(op.shift_end_time).slice(0, 5)}`
                      : 'Horário não informado'}
                  </span>
                </div>
                <div className="operators-summary">
                  <span>
                    <Building2 className="size-4" />
                    {activeCellsCount}{' '}
                    {activeCellsCount === 1 ? 'célula' : 'células'}
                  </span>
                  <span>
                    <Factory className="size-4" />
                    {activeMachinesCount}{' '}
                    {activeMachinesCount === 1 ? 'máquina' : 'máquinas'}
                  </span>
                  <span>
                    <KeyRound className="size-4" />
                    PIN:{' '}
                    {op.registration_normalized
                      ? `***${op.registration_normalized.slice(-2)}`
                      : 'Não conf.'}
                  </span>
                </div>
                {!activeCellsCount && (
                  <p className="operators-missing-cell">
                    Sem célula vinculada — edite o operador para liberar o
                    acesso à coleta.
                  </p>
                )}
                <footer className="operators-card-footer">
                  <Button variant="ghost" disabled={!canEdit} onClick={() => handleEditClick(op)}>
                    <Edit2 className="size-5" /> Editar
                  </Button>
                  <Button
                    variant="ghost"
                    onClick={() => handleViewAttempts(op.login_name)}
                  >
                    <History className="size-5" /> Acessos
                  </Button>
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <Button
                        variant="ghost"
                        size="icon"
                        aria-label={`Mais ações para ${op.name}`}
                        disabled={!canEdit}
                        className="operators-more"
                      >
                        <MoreVertical className="size-5" />
                      </Button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent
                      align="end"
                      className="operators-actions-menu"
                    >
                      <DropdownMenuItem
                        onSelect={() => handleToggleActive(op)}
                        disabled={toggleStatusMut.isPending}
                      >
                        {op.active ? (
                          <XCircle className="mr-2 size-4" />
                        ) : (
                          <CheckCircle className="mr-2 size-4" />
                        )}
                        {op.active ? 'Desativar operador' : 'Reativar operador'}
                      </DropdownMenuItem>
                      {isLocked && (
                        <DropdownMenuItem
                          onSelect={() => handleUnlock(op)}
                          disabled={unlockMut.isPending}
                        >
                          <Unlock className="mr-2 size-4" />
                          Desbloquear operador
                        </DropdownMenuItem>
                      )}
                      {user?.role === 'admin' && (
                        <>
                          <DropdownMenuSeparator />
                          <DropdownMenuItem
                            className="text-destructive focus:text-destructive"
                            onSelect={() => setOperatorToDelete(op)}
                          >
                            <Trash2 className="mr-2 size-4" />
                            Excluir operador definitivamente
                          </DropdownMenuItem>
                        </>
                      )}
                    </DropdownMenuContent>
                  </DropdownMenu>
                </footer>
              </Card>
            );
          })}
        </div>
      )}

      {!loadingData && !dataError && filteredOperators.length > 0 && (
        <nav
          aria-label="Paginação de operadores"
          className="operators-pagination"
        >
          <p role="status">
            {firstIndex + 1}–
            {Math.min(firstIndex + pageSize, filteredOperators.length)} de{' '}
            {filteredOperators.length} operadores
          </p>
          <div>
            <label htmlFor="operators-page-size">Por página</label>
            <select
              id="operators-page-size"
              value={pageSize}
              onChange={(e) => setPageSize(Number(e.target.value))}
            >
              {[8, 12, 24, 48].map((size) => (
                <option key={size} value={size}>
                  {size}
                </option>
              ))}
            </select>
            <Button size="icon" variant="outline" aria-label="Página anterior de operadores" disabled={currentPage === 1} onClick={() => setPage(currentPage - 1)}><ChevronLeft className="size-4" /></Button>
            {Array.from(new Set([1, Math.max(1, currentPage - 1), currentPage, Math.min(totalPages, currentPage + 1), totalPages])).sort((a,b) => a-b).map((n,i,arr) => <span className="lf4-page-slot" key={n}>{i > 0 && n > arr[i-1] + 1 && <span aria-hidden="true">…</span>}<Button type="button" size="icon" variant={n === currentPage ? 'default' : 'outline'} aria-current={n === currentPage ? 'page' : undefined} aria-label={`Página ${n} de operadores`} onClick={() => setPage(n)}>{n}</Button></span>)}
            <Button size="icon" variant="outline" aria-label="Próxima página de operadores" disabled={currentPage === totalPages} onClick={() => setPage(currentPage + 1)}><ChevronRight className="size-4" /></Button>
          </div>
        </nav>
      )}

      {/* Modal de Formulário (Add/Edit) */}
      <details className="user-sector-disclosure"><summary>Cobertura da equipe e vínculos de Pessoas</summary><PeopleCoverageSummary cells={cellFilter !== 'all' ? [cellFilter] : []} shifts={shiftFilter !== 'all' ? [shiftFilter] : []} compact /></details>
      {importOpen && canEdit && (
        <Suspense fallback={null}>
          <OperatorImportDialog
            operators={operators}
            cells={activeCells}
            machines={allMachines}
            createOne={guardMutation(createOperator)}
            onDone={invalidateOperators}
            onClose={() => setImportOpen(false)}
          />
        </Suspense>
      )}
      {formModalOpen && canEdit && (
        <OperatorFormModal
          operator={selectedOperator}
          takenLogins={operators.map((item) => item.login_name)}
          activeCells={activeCells}
          allMachines={allMachines}
          onClose={() => setFormModalOpen(false)}
          onSubmit={(data) => {
            if (selectedOperator) {
              updateMut.mutate({ id: selectedOperator.id, data });
            } else {
              createMut.mutate(data);
            }
          }}
          loading={createMut.isPending || updateMut.isPending}
        />
      )}

      {/* Modal de Histórico de Acessos */}
      {historyModalOpen && (
        <AccessAttemptsModal
          loginName={historyLoginName}
          onClose={() => setHistoryModalOpen(false)}
        />
      )}

      {operatorToDelete && (
        <DeleteOperatorModal
          operator={operatorToDelete}
          loading={deleteMut.isPending}
          onClose={() => setOperatorToDelete(null)}
          onConfirm={(confirmation) =>
            deleteMut.mutate({
              id: operatorToDelete.id,
              confirmation,
            })
          }
        />
      )}
    </div>
  );
}

function DeleteOperatorModal({ operator, loading, onClose, onConfirm }) {
  const [confirmation, setConfirmation] = useState('');
  const confirmed = confirmation === operator.name;

  return (
    <DismissibleModal onClose={onClose} busy={loading} className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm">
      <Card className="w-full max-w-lg rounded-2xl border-rose-500/30 bg-card p-6 shadow-xl">
        <div className="flex items-start gap-3">
          <div className="rounded-xl bg-rose-500/10 p-2.5 text-rose-600">
            <ShieldAlert className="h-5 w-5" />
          </div>
          <div>
            <DismissibleModalTitle asChild><h3 className="text-lg font-bold text-foreground">
              Excluir operador definitivamente
            </h3></DismissibleModalTitle>
            <p className="mt-1 text-sm text-muted-foreground">
              O colaborador sai das listas de operadores e de Pessoas. O acesso,
              os vínculos e as sessões são encerrados, e o login e a matrícula
              ficam livres para um novo cadastro. As coletas e eventos já
              realizados continuam identificados com o nome dele.
            </p>
          </div>
        </div>

        <div className="mt-5 space-y-2">
          <Label htmlFor="delete-operator-confirmation">
            Digite <strong>{operator.name}</strong> para confirmar
          </Label>
          <Input
            id="delete-operator-confirmation"
            value={confirmation}
            onChange={(event) => setConfirmation(event.target.value)}
            autoComplete="off"
          />
        </div>

        <div className="mt-6 flex justify-end gap-2">
          <Button variant="outline" onClick={onClose} disabled={loading}>
            Cancelar
          </Button>
          <Button
            variant="destructive"
            disabled={!confirmed || loading}
            onClick={() => onConfirm(confirmation)}
            className="gap-2"
          >
            <Trash2 className="h-4 w-4" />
            {loading ? 'Excluindo...' : 'Excluir operador'}
          </Button>
        </div>
      </Card>
    </DismissibleModal>
  );
}

// ─── Componente: Form Modal de Operador ────────────────────────
export function OperatorFormModal({
  operator,
  activeCells,
  allMachines,
  takenLogins = [],
  onClose,
  onSubmit,
  loading,
}) {
  const context = getWorkspaceContext();
  const { user } = useAuth();
  const employeeQuery = useQuery({
    queryKey: ['operator-employee-candidates', context?.accountId, context?.id, context?.generation, user?.id, user?.permission_version],
    queryFn: ({ signal }) => fetchOperatorEmployeeRecords({ signal }),
    enabled: !!context?.id,
    staleTime: 0,
    gcTime: 0,
    retry: 1,
  });
  const [employeeId, setEmployeeId] = useState(operator?.employee_id || '');
  const [employeeRevision, setEmployeeRevision] = useState(operator?.employee_revision ?? null);
  const initializedEmployee = useRef(false);
  const employeeRequest = useRef({ fingerprint: null, id: null });
  const candidates = employeeQuery.data?.candidates || [];
  const employee = candidates.find((row) => row.id === employeeId);
  const [name, setName] = useState(operator?.name || '');
  const [loginName] = useState(operator?.login_name || '');
  const [regenerateLogin, setRegenerateLogin] = useState(!operator);
  const [resetPassword, setResetPassword] = useState(false);
  const [corporateId, setCorporateId] = useState(operator?.corporate_id || '');
  const [employerId, setEmployerId] = useState('');
  const [jobTitle, setJobTitle] = useState('');
  const [contactPhone, setContactPhone] = useState('');
  const [contactEmail, setContactEmail] = useState('');
  const [areaName, setAreaName] = useState(typeof operator?.primary_cell === 'string' ? operator.primary_cell : operator?.primary_cell?.name || '');
  const employers = employeeQuery.data?.employers || [];
  const personnelAvailable = employeeQuery.data?.available === true;
  const [shift, setShift] = useState(operator?.shift || '1º Turno');
  const [shiftStartTime, setShiftStartTime] = useState(
    operator?.shift_start_time
      ? String(operator.shift_start_time).slice(0, 5)
      : officialShiftTimes(operator?.shift || '1º Turno')?.start || '06:00',
  );
  const [shiftEndTime, setShiftEndTime] = useState(
    operator?.shift_end_time
      ? String(operator.shift_end_time).slice(0, 5)
      : officialShiftTimes(operator?.shift || '1º Turno')?.end || '14:45',
  );
  const [replacementEnabled, setReplacementEnabled] = useState(
    operator?.replacement_enabled === true,
  );

  // Célula / Máquina Principal
  const [primaryCellId, setPrimaryCellId] = useState(
    operator?.primary_cell_id || '',
  );
  const [primaryMachineId, setPrimaryMachineId] = useState(
    linkedPrimaryMachineId(operator) || '',
  );
  const retired = retiredMachines(operator);

  // Vínculos Autorizados
  const [cellIds, setCellIds] = useState(
    () => linkedCellIds(operator),
  );
  const [machineIds, setMachineIds] = useState(
    () => linkedMachineIds(operator),
  );

  useEffect(() => {
    if (initializedEmployee.current || !employeeQuery.data) return;
    initializedEmployee.current = true;
    const linked = candidates.find((row) => row.operator_id === operator?.id && operator?.id);
    if (linked) {
      setEmployeeId(linked.id);
      setEmployeeRevision(linked.revision);
      setCorporateId(linked.corporate_id || '');
      setEmployerId(linked.employer_id || '');
      setJobTitle(linked.job_title || '');
      setContactPhone(linked.contact_phone || '');
      setContactEmail(linked.contact_email || '');
      setAreaName(linked.cell_name || (typeof operator?.primary_cell === 'string' ? operator.primary_cell : operator?.primary_cell?.name) || '');
    } else if (employeeQuery.data.employers?.length === 1) {
      setEmployerId(employeeQuery.data.employers[0].id);
    }
  }, [employeeQuery.data, candidates, operator?.id]);

  // Posto = máquina principal (estação) ou, sem ela, a célula principal.
  const station = allMachines.find((m) => m.id === primaryMachineId)?.name || activeCells.find((c) => c.id === primaryCellId)?.name || (!primaryCellId ? areaName : '') || '';
  const generatedLogin = generateOperatorLogin(name, station, takenLogins, operator?.login_name);
  const effectiveLogin = operator && !regenerateLogin ? (loginName || '') : generatedLogin;

  // Filtrar máquinas para a célula principal
  const primaryMachines = allMachines.filter(
    (m) => m.cell_id === primaryCellId,
  );

  // Filtrar máquinas disponíveis com base nas células vinculadas
  const availableMachines = allMachines.filter((m) =>
    cellIds.includes(m.cell_id),
  );

  // Ao selecionar uma célula principal, adicioná-la às células autorizadas e limpar máquina se inconsistente
  const handlePrimaryCellChange = (val) => {
    setPrimaryCellId(val);
    setPrimaryMachineId('');
    if (!val) { setCellIds([]); setMachineIds([]); }
    if (val && !cellIds.includes(val)) {
      setCellIds((prev) => [...prev, val]);
    }
  };

  const handleCellToggle = (cellId) => {
    setCellIds((prev) => {
      const active = prev.includes(cellId);
      if (active) {
        // Se remover a célula principal, limpar célula principal
        if (cellId === primaryCellId) {
          setPrimaryCellId('');
          setPrimaryMachineId('');
        }
        // Limpar máquinas ligadas a esta célula
        const machsOfCell = allMachines
          .filter((m) => m.cell_id === cellId)
          .map((m) => m.id);
        setMachineIds((mPrev) =>
          mPrev.filter((id) => !machsOfCell.includes(id)),
        );
        return prev.filter((id) => id !== cellId);
      } else {
        return [...prev, cellId];
      }
    });
  };

  const handleMachineToggle = (machId, machCellId) => {
    // Garante que a célula está marcada se a máquina for marcada
    if (!cellIds.includes(machCellId)) {
      setCellIds((prev) => [...prev, machCellId]);
    }

    setMachineIds((prev) => {
      if (prev.includes(machId)) {
        if (machId === primaryMachineId) setPrimaryMachineId('');
        return prev.filter((id) => id !== machId);
      } else {
        return [...prev, machId];
      }
    });
  };

  const handleSubmit = (e) => {
    e.preventDefault();
    if (employeeQuery.isLoading) return toast.warning('Aguarde a conferência das matrículas do setor.');
    const matricula = corporateId.trim();
    if (!name.trim()) return toast.warning('Informe o nome completo.');
    // Legacy operators outside People keep editing without a number; every new person needs one.
    if ((!operator || personnelAvailable || matricula) && !/^[0-9]{1,40}$/.test(matricula)) return toast.warning('Informe a matrícula (somente números, até 40 dígitos).');
    if (!primaryCellId && !areaName.trim()) return toast.warning('Selecione a célula principal (posto) ou informe a área do colaborador administrativo.');
    if (primaryCellId && !cellIds.includes(primaryCellId)) return toast.warning('A célula principal deve estar entre as células autorizadas.');
    if (personnelAvailable && employers.length > 1 && !employerId) return toast.warning('Selecione a empresa do colaborador.');
    const loginNormalized = effectiveLogin.toLowerCase().trim();
    if (!/^[a-z0-9.]+$/.test(loginNormalized)) return toast.warning('Não foi possível gerar o login. Confira o nome e o posto.');
    if (employeeId && !employee) return toast.warning('Atualize o vínculo do colaborador antes de salvar.');
    // A senha da coleta é a matrícula: sempre no cadastro novo e, na edição, quando pedida.
    const password = (!operator || resetPassword) && matricula ? matricula : '';
    const employeePayload = personnelAvailable ? {
      employee_id: employee?.id || null, employee_revision: employeeRevision,
      corporate_id: matricula, employer_id: employerId || (employers.length === 1 ? employers[0].id : ''),
      job_title: jobTitle.trim(), contact_phone: contactPhone.trim(), contact_email: contactEmail.trim(), area_name: areaName.trim(),
    } : {};
    const fingerprint = JSON.stringify([employeePayload, name, loginNormalized, password, shift, shiftStartTime, shiftEndTime, primaryCellId, primaryMachineId, cellIds, machineIds, replacementEnabled]);
    if (employeeRequest.current.fingerprint !== fingerprint) employeeRequest.current = { fingerprint, id: crypto.randomUUID() };
    onSubmit({
      ...employeePayload,
      ...(personnelAvailable ? { employee_request_id: employeeRequest.current.id } : {}),
      name: name.trim(),
      login_name: loginNormalized,
      registration: password,
      shift,
      shift_start_time: `${shiftStartTime || officialShiftTimes(shift)?.start || '06:00'}:00`,
      shift_end_time: `${shiftEndTime || officialShiftTimes(shift)?.end || '14:45'}:00`,
      primary_cell_id: primaryCellId || null,
      primary_machine_id: primaryMachineId || null,
      cell_ids: withMachineCells(cellIds, machineIds, Object.fromEntries(allMachines.map((machine) => [machine.id, machine.cell_id]))),
      machine_ids: machineIds,
      replacement_enabled: replacementEnabled,
      active: operator ? operator.active : true,
    });
  };

  return (
    <DismissibleModal onClose={onClose} busy={loading} className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4 overflow-y-auto">
      <Card
        data-testid="operator-form"
        className="operators-form leoflow-design-dialog w-full max-w-5xl bg-card border-border/80 rounded-2xl shadow-xl max-h-[88dvh] flex flex-col"
      >
        <div className="p-4 border-b border-border/40 flex justify-between items-center shrink-0">
          <DismissibleModalTitle asChild><h3 className="font-bold text-lg flex items-center gap-2">
            <HardHat className="w-5 h-5 text-blue-600" />
            {operator ? 'Editar Operador' : 'Novo Operador'}
          </h3></DismissibleModalTitle>
          <button
            onClick={onClose}
            className="text-muted-foreground hover:text-foreground text-sm font-semibold"
          >
            Fechar
          </button>
        </div>

        <form
          onSubmit={handleSubmit}
          className="operator-editor-grid flex-1 overflow-y-auto p-4"
        >
          <section className="operator-editor-section operator-editor-person"><h4>Dados do colaborador</h4><p className="operator-editor-hint">A matrícula identifica o colaborador em Pessoas, Capacidade, férias e coleta.</p>
          {employeeQuery.isLoading && <p className="text-xs" role="status">Conferindo matrículas do setor…</p>}
          {employeeQuery.error && <div className="text-xs" role="alert">Não foi possível conferir as matrículas do setor. <Button type="button" size="sm" variant="ghost" onClick={() => employeeQuery.refetch()}>Tentar novamente</Button></div>}
          <div className="grid sm:grid-cols-2 gap-3">
            <div className="space-y-1.5 sm:col-span-2">
              <Label htmlFor="form-op-name" className="text-xs font-bold text-muted-foreground">Nome Completo</Label>
              <Input id="form-op-name" value={name} onChange={(e) => setName(e.target.value)} placeholder="Ex: João Silva" required maxLength={160} className="rounded-lg h-9 bg-background/50 focus:bg-background" />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="form-op-corporate-id" className="text-xs font-bold text-muted-foreground">Matrícula</Label>
              <Input id="form-op-corporate-id" data-testid="operator-corporate-id" type="text" inputMode="numeric" maxLength={40} value={corporateId} onChange={event => setCorporateId(event.target.value.replace(/\D/g, ''))} placeholder="Ex: 00101010" required={!operator || personnelAvailable} className="rounded-lg h-9 bg-background/50 focus:bg-background" />
            </div>
            {employers.length > 1 && <div className="space-y-1.5"><Label htmlFor="form-op-employer" className="text-xs font-bold text-muted-foreground">Empresa</Label><select id="form-op-employer" value={employerId} onChange={event => setEmployerId(event.target.value)} disabled={!!employee} required className="w-full h-9 rounded-lg border border-input bg-background px-3 text-sm"><option value="">Selecione a empresa</option>{employers.map(row => <option key={row.id} value={row.id}>{row.name}{row.establishment_name ? ` · ${row.establishment_name}` : ''}</option>)}</select></div>}
            <div className="space-y-1.5"><Label htmlFor="form-op-job-title" className="text-xs font-bold text-muted-foreground">Função</Label><Input id="form-op-job-title" value={jobTitle} maxLength={160} onChange={event => setJobTitle(event.target.value)} placeholder="Opcional" className="rounded-lg h-9 bg-background/50 focus:bg-background" /></div>
            <details className="sm:col-span-2 text-xs"><summary className="cursor-pointer font-semibold text-muted-foreground">Telefone e e-mail de contato (opcional)</summary><div className="mt-3 grid gap-3 sm:grid-cols-2">
            <div className="space-y-1.5"><Label htmlFor="form-op-phone">Telefone</Label><Input id="form-op-phone" type="tel" value={contactPhone} maxLength={80} onChange={event => setContactPhone(event.target.value)} /></div>
            <div className="space-y-1.5"><Label htmlFor="form-op-email">E-mail</Label><Input id="form-op-email" type="email" value={contactEmail} maxLength={320} onChange={event => setContactEmail(event.target.value)} /></div>
            </div></details>
          </div>
          </section>
          <section className="operator-editor-section operator-editor-access"><h4>Acesso à coleta e jornada</h4><p className="operator-editor-hint">Login e senha são gerados automaticamente: login = 1ª letra do nome + posto; senha = matrícula.</p>
          <div className="grid sm:grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label htmlFor="form-op-login" className="text-xs font-bold text-muted-foreground">Login (gerado)</Label>
              <Input id="form-op-login" value={effectiveLogin} readOnly aria-describedby="form-op-login-hint" placeholder="Escolha a célula ou a máquina" className="rounded-lg h-9 bg-muted/40 font-mono" />
              <p id="form-op-login-hint" className="text-[10px] leading-4 text-muted-foreground">{operator && !regenerateLogin ? <>Login atual mantido. <button type="button" className="underline" onClick={() => setRegenerateLogin(true)}>Gerar pelo nome e posto</button></> : primaryCellId ? 'Atualiza ao mudar o nome, a célula ou a máquina principal.' : 'Sem célula: login pela área, sem acesso à coleta.'}</p>
            </div>
            <div className="space-y-1.5">
              <span className="text-xs font-bold text-muted-foreground">Senha</span>
              {operator ? <label className="flex items-start gap-2 rounded-lg border p-2 text-xs"><input type="checkbox" checked={resetPassword} onChange={event => setResetPassword(event.target.checked)} className="mt-0.5" /><span>Redefinir a senha para a matrícula</span></label>
                : <p className="rounded-lg border bg-muted/40 p-2 text-xs">A senha é a matrícula do colaborador.</p>}
            </div>
            <div className="space-y-1.5">
              <Label
                htmlFor="form-op-shift"
                className="text-xs font-bold text-muted-foreground"
              >
                Turno Padrão
              </Label>
              <select
                id="form-op-shift"
                value={shift}
                onChange={(e) => {
                  const s = e.target.value;
                  setShift(s);
                  // Jornada oficial do turno; horários diferentes continuam editáveis abaixo.
                  const times = officialShiftTimes(s);
                  if (times) {
                    setShiftStartTime(times.start);
                    setShiftEndTime(times.end);
                  }
                }}
                className="w-full h-9 rounded-lg border border-input bg-background/50 focus:bg-background px-3 text-sm font-medium"
              >
                {['1º Turno', '2º Turno', '3º Turno'].map((s) => (
                  <option key={s} value={s}>
                    {s}
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-1.5">
              <Label
                htmlFor="form-op-shift-start"
                className="text-xs font-bold text-muted-foreground"
              >
                Horário Início
              </Label>
              <Input
                id="form-op-shift-start"
                type="time"
                value={shiftStartTime}
                onChange={(e) => setShiftStartTime(e.target.value)}
                className="rounded-lg h-9 bg-background/50 focus:bg-background"
              />
            </div>

            <div className="space-y-1.5">
              <Label
                htmlFor="form-op-shift-end"
                className="text-xs font-bold text-muted-foreground"
              >
                Horário Fim
              </Label>
              <Input
                id="form-op-shift-end"
                type="time"
                value={shiftEndTime}
                onChange={(e) => setShiftEndTime(e.target.value)}
                className="rounded-lg h-9 bg-background/50 focus:bg-background"
              />
            </div>
          </div>

          </section>
          <section className="operator-editor-section operator-editor-link"><h4>Vínculo operacional</h4><p className="operator-editor-hint">Defina a célula, a máquina ou a área principal de atuação.</p>
          {/* Células e Máquinas Principais */}
          <div className="grid sm:grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label
                htmlFor="form-primary-cell"
                className="text-xs font-bold text-muted-foreground"
              >
                Célula Principal
              </Label>
              <select
                id="form-primary-cell"
                value={primaryCellId}
                onChange={(e) => handlePrimaryCellChange(e.target.value)}
                className="w-full h-9 rounded-lg border border-input bg-background/50 focus:bg-background px-3 text-sm font-medium"
              >
                <option value="">Sem célula produtiva</option>
                {activeCells.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
              {personnelAvailable && !primaryCellId && <div className="space-y-1.5 pt-2"><Label htmlFor="form-op-area">Área do colaborador</Label><Input id="form-op-area" value={areaName} maxLength={160} onChange={event => setAreaName(event.target.value)} placeholder="Ex: ADM ou Almoxarifado" /></div>}
            </div>

            <div className="space-y-1.5">
              <Label
                htmlFor="form-primary-machine"
                className="text-xs font-bold text-muted-foreground"
              >
                Máquina Principal
              </Label>
              <select
                id="form-primary-machine"
                value={primaryMachineId}
                onChange={(e) => {
                  setPrimaryMachineId(e.target.value);
                  // Garante que a máquina principal está nas autorizadas
                  if (e.target.value && !machineIds.includes(e.target.value)) {
                    setMachineIds((prev) => [...prev, e.target.value]);
                  }
                }}
                disabled={!primaryCellId}
                className="w-full h-9 rounded-lg border border-input bg-background/50 focus:bg-background px-3 text-sm font-medium disabled:opacity-50"
              >
                <option value="">Nenhuma</option>
                {primaryMachines.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.name}
                  </option>
                ))}
              </select>
            </div>
          </div>

          </section>
          <section className="operator-editor-section operator-editor-permissions"><h4>Acesso e postos autorizados</h4><p className="operator-editor-hint">Confira onde o operador pode atuar antes de salvar.</p>
          {retired.length > 0 && <p className="rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-xs text-amber-900 dark:text-amber-100">{retired.map((machine) => machine.name).join(', ')} {retired.length === 1 ? 'está' : 'estão'} fora de uso. Ao salvar, {retired.length === 1 ? 'sai' : 'saem'} dos postos desta pessoa.</p>}
          {/* Permissões de Postos: Células e Máquinas Autorizadas */}
          <div className="space-y-4">
            <div>
              <h4 className="text-xs font-bold text-muted-foreground uppercase tracking-wider">
                Acesso e Postos Autorizados
              </h4>
              <p className="text-[11px] text-muted-foreground">
                Selecione as células autorizadas. Se nenhuma máquina for
                marcada, o operador poderá usar qualquer máquina ativa dessas
                células.
              </p>
            </div>

            <div className="grid sm:grid-cols-2 gap-3">
              {/* Células */}
              <div className="space-y-2">
                <Label className="text-xs font-bold text-foreground">
                  Células de Trabalho
                </Label>
                <div className="border border-border/60 rounded-xl p-3 bg-secondary/10 space-y-2 max-h-36 overflow-y-auto">
                  {activeCells.map((cell) => (
                    <label
                      key={cell.id}
                      className="flex items-center gap-2 text-xs font-medium cursor-pointer"
                    >
                      <input
                        type="checkbox"
                        checked={cellIds.includes(cell.id)}
                        onChange={() => handleCellToggle(cell.id)}
                        className="rounded border-input text-blue-600 focus:ring-emerald-500 w-3.5 h-3.5"
                      />
                      <span>{cell.name}</span>
                      {cell.id === primaryCellId && (
                        <Badge
                          variant="secondary"
                          className="text-[9px] scale-90 py-0 px-1 font-bold"
                        >
                          Principal
                        </Badge>
                      )}
                    </label>
                  ))}
                </div>
              </div>

              {/* Máquinas */}
              <div className="space-y-2">
                <Label className="text-xs font-bold text-foreground">
                  Máquinas / Postos de Trabalho
                </Label>
                <div className="border border-border/60 rounded-xl p-3 bg-secondary/10 space-y-2 max-h-36 overflow-y-auto">
                  {availableMachines.length === 0 ? (
                    <p className="text-[11px] text-muted-foreground py-2 text-center">
                      Selecione uma célula para ver as máquinas.
                    </p>
                  ) : (
                    availableMachines.map((mach) => (
                      <label
                        key={mach.id}
                        className="flex items-center gap-2 text-xs font-medium cursor-pointer"
                      >
                        <input
                          type="checkbox"
                          checked={machineIds.includes(mach.id)}
                          onChange={() =>
                            handleMachineToggle(mach.id, mach.cell_id)
                          }
                          className="rounded border-input text-blue-600 focus:ring-emerald-500 w-3.5 h-3.5"
                        />
                        <span className="truncate">{mach.name}</span>
                        {mach.id === primaryMachineId && (
                          <Badge
                            variant="secondary"
                            className="text-[9px] scale-90 py-0 px-1 font-bold"
                          >
                            Principal
                          </Badge>
                        )}
                      </label>
                    ))
                  )}
                </div>
              </div>
            </div>
          </div>
          </section>
          <section className="operator-editor-section operator-editor-additional"><h4>Permissões adicionais</h4><p className="operator-editor-hint">Autorizações específicas para a operação.</p>
          <label
            htmlFor="form-replacement-enabled"
            className={`flex cursor-pointer items-start gap-3 rounded-2xl border p-3 ${
              replacementEnabled
                ? 'border-amber-500/30 bg-amber-500/10'
                : 'border-border/60 bg-secondary/10'
            }`}
          >
            <input
              id="form-replacement-enabled"
              type="checkbox"
              checked={replacementEnabled}
              onChange={(event) => setReplacementEnabled(event.target.checked)}
              className="mt-1 h-4 w-4 rounded border-input text-amber-600 focus:ring-amber-500"
            />
            <span className="min-w-0">
              <span className="flex items-center gap-2 text-sm font-bold text-foreground">
                <RotateCcw className="h-4 w-4 text-amber-600" />
                Liberação para reposição
              </span>
              <span className="mt-1 block text-xs leading-relaxed text-muted-foreground">
                Permite que este colaborador faça login no Posto de Reposição e
                registre baixas produtivas nas células e máquinas autorizadas
                abaixo.
              </span>
            </span>
          </label>

          </section>
        </form>

        <div className="p-4 border-t border-border/40 flex justify-end gap-2 shrink-0 bg-secondary/10">
          <Button
            variant="ghost"
            onClick={onClose}
            disabled={loading}
            className="rounded-lg h-9 font-semibold text-xs"
          >
            Cancelar
          </Button>
          <Button
            onClick={handleSubmit}
            disabled={loading || employeeQuery.isLoading || !!employeeQuery.error}
            className="rounded-lg h-9 bg-blue-600 hover:bg-blue-700 text-white font-bold text-xs"
          >
            {loading ? 'Salvando...' : 'Salvar Alterações'}
          </Button>
        </div>
      </Card>
    </DismissibleModal>
  );
}

// ─── Componente: AccessAttemptsModal ─────────────────────────
function AccessAttemptsModal({ loginName, onClose }) {
  const {
    data: attempts = [],
    isLoading,
    refetch,
  } = useQuery({
    queryKey: ['access-attempts', loginName],
    queryFn: () => fetchAccessAttempts(loginName),
  });

  return (
    <DismissibleModal onClose={onClose} className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4 overflow-y-auto">
      <Card className="w-full max-w-2xl bg-card border-border/80 rounded-2xl shadow-xl max-h-[80vh] flex flex-col">
        <div className="p-4 border-b border-border/40 flex justify-between items-center shrink-0">
          <div>
            <DismissibleModalTitle asChild><h3 className="font-bold text-lg flex items-center gap-2">
              <History className="w-5 h-5 text-blue-600" />
              Histórico de Tentativas de Acesso
            </h3></DismissibleModalTitle>
            <p className="text-xs text-muted-foreground mt-0.5">
              Mostrando as últimas 100 tentativas para{' '}
              <strong>{loginName ? `@${loginName}` : 'todos'}</strong>
            </p>
          </div>
          <div className="flex gap-2">
            <Button
              variant="outline"
              size="sm"
              onClick={() => refetch()}
              className="h-8 rounded-lg text-xs font-semibold gap-1"
            >
              <RefreshCw className="w-3 h-3" /> Atualizar
            </Button>
            <Button
              variant="ghost"
              size="sm"
              onClick={onClose}
              className="h-8 rounded-lg text-xs font-semibold"
            >
              Fechar
            </Button>
          </div>
        </div>

        <div className="flex-1 overflow-auto p-4">
          {isLoading ? (
            <div className="text-center py-10 text-muted-foreground">
              Buscando auditoria de acessos...
            </div>
          ) : attempts.length === 0 ? (
            <div className="text-center py-10 text-muted-foreground">
              Nenhuma tentativa de acesso registrada para este operador.
            </div>
          ) : (
            <div className="border border-border/60 rounded-xl overflow-hidden text-xs">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="bg-muted/40 font-semibold border-b border-border/60 text-muted-foreground">
                    <th className="p-3">Data/Hora</th>
                    <th className="p-3">Login Digitado</th>
                    <th className="p-3">Resultado</th>
                    <th className="p-3">Motivo da Falha</th>
                    <th className="p-3">IP / Dispositivo</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border/40 font-medium">
                  {attempts.map((att) => (
                    <tr key={att.id}>
                      <td className="p-3 text-muted-foreground whitespace-nowrap">
                        {new Date(att.created_at).toLocaleString('pt-BR')}
                      </td>
                      <td className="p-3 font-mono">@{att.login_name_input}</td>
                      <td className="p-3">
                        {att.success ? (
                          <Badge className="bg-emerald-500/10 text-blue-600 border-emerald-500/20 hover:bg-emerald-500/10 font-bold gap-1 scale-95 py-0">
                            <CheckCircle className="w-3 h-3" /> Sucesso
                          </Badge>
                        ) : (
                          <Badge
                            variant="destructive"
                            className="font-bold gap-1 scale-95 py-0"
                          >
                            <XCircle className="w-3 h-3" /> Falha
                          </Badge>
                        )}
                      </td>
                      <td className="p-3 text-rose-500">
                        {att.failure_reason === 'invalid_credentials' &&
                          'Senha/Matrícula Inválida'}
                        {att.failure_reason ===
                          'operator_not_found_or_inactive' &&
                          'Operador não cadastrado/inativo'}
                        {att.failure_reason === 'locked_until_active' &&
                          'Conta bloqueada temporariamente'}
                        {att.failure_reason === 'rate_limit_locked' &&
                          'Rate-Limit Bloqueado (Múltiplas Tentativas)'}
                        {!att.success &&
                          !att.failure_reason &&
                          'Erro Desconhecido'}
                        {att.success && (
                          <span className="text-muted-foreground/40">—</span>
                        )}
                      </td>
                      <td
                        className="p-3 text-muted-foreground max-w-[150px] truncate"
                        title={att.device_id}
                      >
                        {att.device_id || 'Browser / N/A'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </Card>
    </DismissibleModal>
  );
}
