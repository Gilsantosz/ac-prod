import { refreshPeopleAfterSave } from '@/lib/peopleRefresh';
import { visibleAccounts, ACCOUNT_DELETE_CONFIRMATION } from '@/lib/accounts';
import { ReportRecipientsPanel } from '@/components/users/ReportRecipients';
import { telegramStatusLabels } from '@/lib/telegramReports';
import TelegramReportControls from '@/components/users/TelegramReportControls';
import { useState, useEffect } from 'react';
import { Navigate, useSearchParams } from 'react-router-dom';
import { base44 } from '@/lib/localDb';
import { useReportContacts } from '@/hooks/useReportContacts';
import { canUserViewRoute, canUserEditRoute } from '@/config/appRoutes';
import { useAuth } from '@/lib/AuthContext';
import ReportGroupsPanel from '@/components/users/ReportGroupsPanel';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import {
  ShieldAlert, Users as UsersIcon, Shield, Clock, ShieldCheck,
  ClipboardCheck, CheckCircle2, RefreshCw, Send, UserCheck, UserRound, Check, Loader2, Search, Plus, LayoutGrid
} from 'lucide-react';
import CreateUserModal from '@/components/users/CreateUserModal';
import AccountSectorAccessPanel from '@/components/sectors/AccountSectorAccessPanel';
import { grantNewProfileSectors } from '@/lib/sectorAccessEditorService';
import { getSectorAccessStatus } from '@/lib/sectorService';
import { getWorkspaceContext } from '@/lib/sectorWorkspaceRuntime.mjs';
import { profileCellNames, visibleProfileCells } from '@/lib/selectedSectorPresentation';
import UserList from '@/components/users/UserList';
import ReportSchedulesManager from '@/components/users/ReportSchedulesManager';
import { ReferencePageHeader } from '@/components/design/ReferencePage';
import '@/components/users/adminDesignRevision.css';
import '@/styles/report-delivery-page.css';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Badge } from '@/components/ui/badge';
import { Card } from '@/components/ui/card';
import { Label } from '@/components/ui/label';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import '@/components/design/block3AdminReference.css';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';

export default function Users({ reportsOnly = false }) {
  const { user: authorizationUser } = useAuth();
  const context = getWorkspaceContext();
  const queryClient = useQueryClient();
  const [searchParams, setSearchParams] = useSearchParams();
  const [saving, setSaving] = useState(false);
  const [accountSearch, setAccountSearch] = useState('');
  const [accountEditing, setAccountEditing] = useState(false);
  const [isCreateModalOpen, setIsCreateModalOpen] = useState(false);
  const [sectorProfileToReview, setSectorProfileToReview] = useState('');

  // States para a aba Escopos
  const [selectedUserForScope, setSelectedUserForScope] = useState(null);
  const [selectedCells, setSelectedCells] = useState([]);
  const [selectedMachines, setSelectedMachines] = useState([]);

  // States para Diagnósticos
  const [diagnosticProfileId, setDiagnosticProfileId] = useState('none');
  const [sendingDiagnostic, setSendingDiagnostic] = useState(false);

  // Carregar dados de autenticação do usuário atual
  const { data: me, isLoading: loadingMe } = useQuery({
    queryKey: ['me', authorizationUser?.id, authorizationUser?.permission_version],
    queryFn: () => base44.auth.me(),
  });

  const canManageReports = canUserEditRoute(authorizationUser, '/envio-relatorios');
  const canManageUsers = reportsOnly ? canManageReports : canUserEditRoute(authorizationUser, '/usuarios');
  const canViewUsers = canUserViewRoute(authorizationUser, reportsOnly ? '/envio-relatorios' : '/usuarios');
  const canManageOperators = canUserEditRoute(authorizationUser, '/operadores');
  const telegramState = useReportContacts({enabled: reportsOnly && Boolean(canManageReports)});

  const allowedTabs = canManageUsers
    ? (reportsOnly ? ['schedules','recipients','groups','history','diagnostics'] : ['accounts','scopes'])
    : canManageOperators
      ? ['accounts', 'scopes']
      : canViewUsers
        ? ['accounts']
        : [];

  const defaultTab = reportsOnly ? 'schedules' : 'accounts';
  const requestedTab = searchParams.get('tab');
  const activeTab = allowedTabs.includes(requestedTab) ? requestedTab : defaultTab;

  const handleTabChange = (value) => {
    setSearchParams(value === 'accounts' ? {} : { tab: value, ...(searchParams.get('channel') ? {channel:searchParams.get('channel')}: {}) }, { replace: true });
  };

  // Queries
  const { data: users = [], isLoading: isLoadingUsers } = useQuery({
    queryKey: ['users', context?.id],
    queryFn: async () => visibleAccounts(await base44.entities.User.list('-created_date', 500)),
    initialData: [],
    enabled: canViewUsers || canManageOperators,
  });

  const { data: cells = [] } = useQuery({
    queryKey: ['cells'],
    queryFn: () => base44.entities.Cell.list('name'),
    initialData: [],
  });

  const { data: groups = [], isLoading: groupsLoading, error: groupsError, refetch: refetchGroups } = useQuery({
    queryKey: ['emailRecipientGroups', context?.id],
    queryFn: () => base44.entities.EmailRecipientGroup.list('-created_at'),
    enabled: canManageUsers,
  });

  const { data: deliveryHistory = [], isLoading: isLoadingHistory, refetch: refetchHistory } = useQuery({
    queryKey: ['reportDeliveryHistory', context?.id],
    queryFn: () => base44.entities.ReportDeliveryHistory.list('-created_at', 50),
    enabled: canManageUsers,
  });

  const { data: reportSchedules = [], isPending: loadingSchedules, isError: schedulesFailed } = useQuery({
    queryKey: ['reportSchedules', context?.id],
    queryFn: () => base44.entities.ReportSchedule.list('-created_at'),
    enabled: canManageUsers,
  });

  // Mutations
  const invite = useMutation({
    mutationFn: ({ email, role, name, password, permissions, cell, managedCells, reportSettings }) =>
      base44.users.inviteUser(email, role, name, password, permissions, cell, managedCells, reportSettings),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['users', context?.id] });
      // A confirmação final ocorre após configurar ou sinalizar os setores pendentes.
    },
    onError: (e) => toast.error(e?.message || 'Falha ao cadastrar usuário'),
  });

  const updateUser = useMutation({
    mutationFn: ({ id, payload }) => base44.users.updateUser(id, payload),
    onSuccess: async (_result, { id }) => {
      await refreshPeopleAfterSave(queryClient, { profileId: id });
      queryClient.invalidateQueries({ queryKey: ['telegramReports'] });
      toast.success('Colaborador atualizado com sucesso!');
    },
    onError: (e) => toast.error(e?.message || 'Falha ao atualizar colaborador'),
  });

  const deleteUser = useMutation({
    mutationFn: async (id) => base44.users.deleteUser(id),
    onSuccess: async (_result, id) => {
      await refreshPeopleAfterSave(queryClient, { profileId: id });
      toast.success('Conta excluída. O histórico continua no sistema.');
    },
    onError: (error) => toast.error(error?.message || 'Falha ao excluir colaborador'),
  });

  const handleInvite = async (email, role, name, password, permissions, cell, managedCells = [], reportSettings = {}) => {
    setSaving(true);
    let failureReported = false;
    try {
      const explicitSectors = Object.prototype.hasOwnProperty.call(reportSettings, 'sector_ids');
      if (explicitSectors) {
        const authority = await getSectorAccessStatus();
        if (!authority.can_manage) throw new Error('Somente administradores autorizam setores.');
        if (!Array.isArray(reportSettings.sector_ids) || (role !== 'admin' && !reportSettings.sector_ids.length)) {
          throw new Error('Selecione pelo menos um setor para esta conta.');
        }
      }
      const created = await invite.mutateAsync({ email, role, name, password, permissions, cell, managedCells, reportSettings })
        .catch((error) => { failureReported = true; throw error; });
      if (!created?.id) throw new Error('O servidor não confirmou a identificação da conta criada.');
      let sectorPending = role !== 'admin';
      if (explicitSectors) {
        try {
          await grantNewProfileSectors(created.id, reportSettings.sector_ids);
          sectorPending = false;
        } catch (error) {
          sectorPending = true;
          setSectorProfileToReview(created.id);
          toast.warning('A conta foi criada, mas os setores não foram confirmados. Não cadastre novamente; revise Autorizações por setor. ' + error.message);
        }
      }
      if (reportSettings.report_delivery_enabled) {
        try {
          await base44.users.updateUser(created.id, {
            report_delivery_enabled: true,
            receives_daily_report: Boolean(reportSettings.receives_daily_report),
          });
        } catch {
          toast.warning('A conta já existe. As preferências de relatórios precisam ser revisadas; não repita o cadastro.');
        }
      }
      await Promise.all(['users', 'sectors', 'sector-options'].map((key) =>
        queryClient.invalidateQueries({ queryKey: [key] })));
      await refreshPeopleAfterSave(queryClient, { profileId: created.id });
      if (sectorPending && !explicitSectors) toast.warning('Conta criada. A autorização de setores está pendente de um administrador.');
      if (!sectorPending) toast.success('Conta e autorizações configuradas com sucesso.');
      // Auth creation and grant assignment are two separate operations. On a grant failure,
      // return the existing account to close the create form instead of creating duplicates.
      return created;
    } catch (error) {
      // A falha do cadastro já é avisada pelo onError da mutação; as demais são avisadas aqui.
      // Devolver null mantém o formulário aberto, sem promessa rejeitada solta no console.
      if (!failureReported) toast.error(error?.message || 'Falha ao cadastrar usuário');
      return null;
    } finally {
      setSaving(false);
    }
  };

  const handleResetPassword = async (email) => {
    try {
      await base44.auth.resetPasswordRequest(email);
      toast.success(`E-mail de redefinição enviado para ${email}.`);
    } catch (error) {
      toast.error(error?.message || 'Não foi possível enviar o e-mail de redefinição.');
    }
  };

  const handleDirectResetPassword = async (userId, newPassword) => {
    await base44.users.resetUserPassword(userId, newPassword);
  };

  const handleResendInvite = async (email) => {
    try {
      await base44.auth.resetPasswordRequest(email);
      toast.success(`Novo link de acesso enviado para ${email}.`);
    } catch (error) {
      toast.error(error?.message || 'Não foi possível reenviar o acesso.');
    }
  };

  // Operações de Escopo
  useEffect(() => {
    if (selectedUserForScope) {
      const scope = selectedUserForScope.access_scope || {};
      // Keep hidden assignments when saving; only current-sector options are rendered.
      setSelectedCells(profileCellNames(selectedUserForScope));
      setSelectedMachines(scope.machines || []);
    } else {
      setSelectedCells([]);
      setSelectedMachines([]);
    }
  }, [selectedUserForScope]);

  const handleSaveScope = async () => {
    if (!selectedUserForScope) return;
    try {
      await updateUser.mutateAsync({
        id: selectedUserForScope.id,
        payload: {
          cell: selectedCells[0] || '',
          managed_cells: selectedCells,
          access_scope: {
            ...(selectedUserForScope.access_scope || {}),
            cells: selectedCells,
            machines: selectedMachines
          }
        }
      });
      setSelectedUserForScope(null);
    } catch (e) {
      console.error(e);
    }
  };

  const toggleCellSelection = (cellName) => {
    setSelectedCells(prev =>
      prev.includes(cellName) ? prev.filter(c => c !== cellName) : [...prev, cellName]
    );
  };

  // Disparar envio de diagnóstico
  const handleSendDiagnosticReport = async () => {
    if (diagnosticProfileId === 'none') {
      toast.error('Selecione um gestor cadastrado para receber o teste.');
      return;
    }
    setSendingDiagnostic(true);
    try {
      const now = new Date();
      const schedule = await base44.entities.ReportSchedule.create({
        name: 'Diagnóstico de e-mail AC.Prod',
        enabled: false,
        report_type: 'executive_summary',
        report_types: ['executive_summary'],
        time_local: `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}:00`,
        timezone: 'America/Sao_Paulo',
        frequency: 'daily',
        format: 'email_html',
        cell_filter: [],
        recipient_profile_ids: [diagnosticProfileId],
        recipient_group_ids: [],
        extra_emails: [],
      });

      try {
        const { data, error } = await base44.functions.invoke('send-scheduled-reports', {
          body: { scheduleId: schedule.id, test: true }
        });
        if (error) throw error;
        const failed = data?.processed?.find((item) => item?.success === false || item?.status === 'failed');
        if (!data?.success || failed) throw new Error(failed?.error || data?.error || 'O envio não foi concluído.');
        if (!data?.processed?.length) throw new Error('O serviço não processou o relatório de teste.');
      } finally {
        await base44.entities.ReportSchedule.delete(schedule.id).catch(() => null);
      }
      toast.success('E-mail de teste de diagnóstico enviado com sucesso!');
      refetchHistory();
    } catch (e) {
      toast.error('Erro ao enviar e-mail de teste: ' + e.message);
    } finally {
      setSendingDiagnostic(false);
    }
  };

  if (loadingMe) {
    return (
      <div className="p-6 lg:p-8 max-w-3xl mx-auto flex items-center justify-center min-h-[300px]">
        <Loader2 className="w-8 h-8 animate-spin text-primary" />
        <span className="ml-2 text-muted-foreground">Carregando perfil...</span>
      </div>
    );
  }

  if (me && !canViewUsers && !canManageOperators) {
    return (
      <div className="p-6 lg:p-8 max-w-3xl mx-auto">
        <div className="flex flex-col items-center text-center gap-3 py-20 text-muted-foreground border border-dashed border-border rounded-2xl">
          <ShieldAlert className="w-10 h-10 text-destructive" />
          <p className="font-semibold text-foreground">Acesso restrito</p>
          <p>Você não tem privilégios administrativos para gerenciar usuários, escopos ou relatórios.</p>
        </div>
      </div>
    );
  }

  if (!reportsOnly && ['schedules','recipients','groups','history','diagnostics'].includes(requestedTab)) return <Navigate to={`/envio-relatorios?tab=${requestedTab}`} replace/>;
  const latestDelivery = deliveryHistory[0] || null;
  const latestDeliverySent = latestDelivery?.status === 'sent';
  const enabledEmailSchedules = reportSchedules.filter((schedule) => schedule.enabled && schedule.channel !== 'telegram');
  // Authenticated table reads deliberately exclude Telegram schedules. Use
  // the same authorized sector state as the Telegram schedule controls.
  const enabledTelegramSchedules = (telegramState.data?.schedules || []).filter((schedule) => schedule.enabled && schedule.filter_snapshot?.internal_contact_test !== true);
  const enabledSchedules = [...enabledEmailSchedules,...enabledTelegramSchedules];
  const countsReady = !loadingSchedules && !schedulesFailed && telegramState.isSuccess;
  const countsFailed = schedulesFailed || telegramState.isError;
  const schedulesReady = enabledSchedules.length > 0 && enabledSchedules.every((schedule) => schedule.next_run_at);

  return (
    <div className={reportsOnly ? "report-delivery-page" : "lf-reference-page people-admin-users b3-users-reference"}>
      {reportsOnly ? <header className="report-delivery-header">
        <span className="report-delivery-header-icon" aria-hidden="true"><LayoutGrid /></span>
        <div className="report-delivery-heading">
          <p className="report-delivery-eyebrow">Relatórios</p>
          <h1>Envio de relatórios</h1>
          <p className="report-delivery-description">Escolha os contatos ou um grupo, defina o horário e confira o relatório antes de enviar.</p>
        </div>
      </header> : <ReferencePageHeader title="Usuários" eyebrow="Controle Operacional & Acessos" icon={LayoutGrid} actions={<><div className="b3-header-search"><Search aria-hidden="true" className="size-4" /><Input aria-label="Buscar contas" value={accountSearch} disabled={accountEditing} onChange={event => setAccountSearch(event.target.value)} placeholder="Buscar por nome, e-mail ou papel..." /></div>{canManageUsers && <Button onClick={() => setIsCreateModalOpen(true)}><Plus className="size-4" />Cadastrar usuário</Button>}</>} />}



      <Tabs value={activeTab} onValueChange={handleTabChange} className={reportsOnly ? "report-delivery-tabs" : "space-y-6"}>
        <TabsList className={reportsOnly ? "report-delivery-nav" : "flex h-auto w-full flex-wrap justify-start gap-1 bg-muted/60 p-1 rounded-xl"} aria-label={reportsOnly ? "Áreas de envio de relatórios" : undefined}>
          {!reportsOnly && <TabsTrigger value="accounts" className="gap-2 rounded-lg">
            <UsersIcon className="w-4 h-4" /> Contas
          </TabsTrigger>}
          {!reportsOnly && canManageOperators && (
            <TabsTrigger value="scopes" className="gap-2 rounded-lg">
              <UserCheck className="w-4 h-4" /> Escopos Células
            </TabsTrigger>
          )}
          {reportsOnly && canManageReports && (
            <>
              <TabsTrigger value="schedules" className="gap-2 rounded-lg">
                <Send className="w-4 h-4" /> Envios
              </TabsTrigger>
              <TabsTrigger value="recipients" className="gap-2 rounded-lg"><UserRound className="w-4 h-4"/>Destinatários</TabsTrigger>
              <TabsTrigger value="groups" className="gap-2 rounded-lg">
                <UsersIcon className="w-4 h-4" /> Grupos de contatos
              </TabsTrigger>
              <TabsTrigger value="history" className="gap-2 rounded-lg">
                <Clock className="w-4 h-4" /> Histórico
              </TabsTrigger>
              <TabsTrigger value="diagnostics" className="gap-2 rounded-lg">
                <ClipboardCheck className="w-4 h-4" /> Diagnósticos
              </TabsTrigger>
            </>
          )}
        </TabsList>

        {/* ─── 1. ABA CONTAS ──────────────────────────────────────── */}
        <TabsContent value="accounts" className="space-y-6">
          {canManageUsers && (
            <CreateUserModal
              open={isCreateModalOpen}
              onOpenChange={setIsCreateModalOpen}
              onInvite={handleInvite}
              saving={saving}
              creator={authorizationUser}
            />
          )}
          <UserList
            searchQuery={accountSearch}
            onEditingChange={setAccountEditing}
            loading={isLoadingUsers}
            users={users}
            currentUserId={authorizationUser?.id}
            currentUser={authorizationUser}
            readOnly={!canManageUsers}
            onOpenCreateModal={() => setIsCreateModalOpen(true)}
            onUpdate={(id, payload) => updateUser.mutateAsync({ id, payload })}
            onDelete={(id) => {
              if (confirm(ACCOUNT_DELETE_CONFIRMATION)) {
                deleteUser.mutate(id);
              }
            }}
            onResetPassword={handleResetPassword}
            onDirectResetPassword={handleDirectResetPassword}
            onResendInvite={handleResendInvite}
          />
        </TabsContent>

        {/* ─── 2. ABA ESCOPOS ─────────────────────────────────────── */}
        <TabsContent value="scopes" className="space-y-6">
          <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
            <Card className="p-5 md:col-span-1 border-border/60 shadow-sm space-y-4">
              <div>
                <h3 className="font-semibold text-lg text-foreground">Selecionar Usuário</h3>
                <p className="text-xs text-muted-foreground">Escolha um colaborador para vincular ou modificar seu escopo operacional de monitoramento.</p>
              </div>
              <div className="space-y-2 max-h-[400px] overflow-y-auto pr-1">
                {users
                  .filter(u => u.role !== 'admin')
                  .map(u => (
                    <button
                      key={u.id}
                      onClick={() => setSelectedUserForScope(u)}
                      className={`w-full text-left p-3 rounded-xl border transition-all text-sm flex items-center justify-between ${
                        selectedUserForScope?.id === u.id
                          ? 'border-primary bg-primary/5 font-semibold text-foreground'
                          : 'border-border/60 hover:bg-muted/40 text-muted-foreground'
                      }`}
                    >
                      <div>
                        <p className="font-medium text-foreground">{u.name || u.email.split('@')[0]}</p>
                        <p className="text-[10px] text-muted-foreground capitalize">{u.role}</p>
                      </div>
                      {visibleProfileCells(u, context).length > 0 && (
                        <Badge variant="secondary" className="text-[10px]">
                          {visibleProfileCells(u, context).length} cél.
                        </Badge>
                      )}
                    </button>
                  ))}
              </div>
            </Card>

            <Card className="p-5 md:col-span-2 border-border/60 shadow-sm space-y-5">
              {selectedUserForScope ? (
                <>
                  <div className="flex justify-between items-center border-b border-border/40 pb-3">
                    <div>
                      <h3 className="font-semibold text-lg text-foreground">
                        Definir Escopo: <span className="text-primary">{selectedUserForScope.name || selectedUserForScope.email}</span>
                      </h3>
                      <p className="text-xs text-muted-foreground">Configure a quais células de produção este usuário terá acesso no painel e relatórios.</p>
                    </div>
                    <Button onClick={handleSaveScope} disabled={updateUser.isPending} className="px-5">
                      {updateUser.isPending ? <Loader2 className="w-4 h-4 animate-spin" /> : <ShieldCheck className="w-4 h-4 mr-1.5" />}
                      Salvar Escopo
                    </Button>
                  </div>

                  <div className="space-y-4">
                    <Label className="text-sm font-semibold">Células Monitoradas</Label>
                    <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                      {cells.map(c => {
                        const isChecked = selectedCells.includes(c.name);
                        return (
                          <div
                            key={c.id}
                            onClick={() => toggleCellSelection(c.name)}
                            className={`p-3 rounded-xl border cursor-pointer select-none transition-all flex items-center justify-between ${
                              isChecked
                                ? 'border-primary bg-primary/5 text-foreground font-semibold'
                                : 'border-border/60 bg-card hover:bg-secondary/40 text-muted-foreground'
                            }`}
                          >
                            <span>{c.name}</span>
                            <div className={`w-4 h-4 rounded border flex items-center justify-center ${isChecked ? 'bg-primary border-primary text-primary-foreground' : 'border-muted-foreground/40'}`}>
                              {isChecked && <Check className="w-3 h-3 stroke-[3]" />}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>

                  <div className="bg-primary/5 border border-primary/10 rounded-xl p-4 flex gap-3 text-xs text-muted-foreground">
                    <Shield className="w-5 h-5 text-primary shrink-0" />
                    <div>
                      <p className="font-semibold text-foreground mb-0.5">Escopo Ativo no Banco</p>
                      <p>As rotas de API e consultas Supabase usarão esta matriz de escopo para filtrar os dados em tempo de execução para este usuário, mesmo que ele tente manipular requisições manualmente no navegador.</p>
                    </div>
                  </div>
                </>
              ) : (
                <div className="flex flex-col items-center justify-center py-20 text-muted-foreground">
                  <UserCheck className="w-12 h-12 text-muted-foreground/40 stroke-[1.5] mb-2" />
                  <p className="font-medium text-foreground">Nenhum colaborador selecionado</p>
                  <p className="text-sm">Selecione um usuário na coluna lateral para gerenciar suas restrições e escopos de célula.</p>
                </div>
              )}
            </Card>
          </div>
        </TabsContent>

        {reportsOnly && canManageReports && <TabsContent value="recipients"><ReportRecipientsPanel/></TabsContent>}
        {/* ─── 3. ABA AGENDAMENTOS ────────────────────────────────── */}
        {canManageUsers && (
          <TabsContent value="schedules" className="space-y-6">
            <ReportSchedulesManager initialGroup={groups.find(g=>g.id===searchParams.get('group')) || null} onManageContacts={()=>handleTabChange('recipients')} onManageGroups={()=>handleTabChange('groups')}/>

          </TabsContent>
        )}

        {canManageUsers && <TabsContent value="groups"><ReportGroupsPanel groups={groups} groupsLoading={groupsLoading} groupsError={groupsError} onRetryGroups={refetchGroups} onManageContacts={()=>handleTabChange('recipients')} onCreateSend={group=>setSearchParams({tab:'schedules',channel:['email','telegram','whatsapp'].includes(searchParams.get('channel'))?searchParams.get('channel'):'telegram',group:group.id},{replace:true})}/></TabsContent>}

        {/* ─── 5. ABA HISTÓRICO ───────────────────────────────────── */}
        {canManageUsers && (
          <TabsContent value="history" className="space-y-6">
            <TelegramReportControls historyOnly />
            <Card className="p-5 border-border/60 shadow-sm space-y-4">
              <div className="flex justify-between items-center border-b border-border/40 pb-3">
                <div>
                  <h3 className="font-semibold text-lg text-foreground">Histórico de Entregas</h3>
                  <p className="text-xs text-muted-foreground">Acompanhe as entregas por Telegram acima e o histórico de e-mails abaixo.</p>
                </div>
                <Button size="sm" variant="outline" onClick={() => refetchHistory()} className="gap-1.5 h-8">
                  <RefreshCw className="w-3.5 h-3.5" /> Atualizar
                </Button>
              </div>

              {isLoadingHistory ? (
                <div className="flex justify-center items-center py-20 text-muted-foreground">
                  <Loader2 className="w-8 h-8 animate-spin text-primary" />
                </div>
              ) : deliveryHistory.length === 0 ? (
                <div className="flex flex-col items-center justify-center py-20 text-muted-foreground border border-dashed border-border rounded-xl">
                  <Clock className="w-10 h-10 text-muted-foreground/30 mb-2" />
                  <p className="font-semibold text-foreground">Nenhum log registrado</p>
                  <p className="text-xs">As tentativas de entrega serão exibidas aqui.</p>
                </div>
              ) : (
                <div className="overflow-x-auto border border-border/60 rounded-xl">
                  <table className="w-full text-xs text-left border-collapse">
                    <thead>
                      <tr className="bg-muted/40 text-muted-foreground font-semibold border-b border-border/60">
                        <th className="p-3">Data/Hora</th>
                        <th className="p-3">Destinatário</th>
                        <th className="p-3">Status</th>
                        <th className="p-3">Provedor</th>
                        <th className="p-3">Erro / Log</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border/40">
                      {deliveryHistory.map((log) => {
                        const date = new Date(log.created_at);
                        const formattedDate = date.toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo' });
                        return (
                          <tr key={log.id} className="hover:bg-muted/10">
                            <td className="p-3 whitespace-nowrap text-muted-foreground">{formattedDate}</td>
                            <td className="p-3">
                              <p className="font-medium text-foreground">{log.recipient_name || log.recipient_email}</p>
                              {log.recipient_name && <p className="text-[10px] text-muted-foreground">{log.recipient_email}</p>}
                            </td>
                            <td className="p-3">
                              <Badge
                                variant="outline"
                                className={
                                  log.status === 'sent'
                                    ? 'bg-emerald-500/5 text-emerald-600 border-emerald-500/20'
                                    : log.status === 'failed'
                                    ? 'bg-destructive/5 text-destructive border-destructive/20'
                                    : 'bg-yellow-500/5 text-yellow-600 border-yellow-500/20'
                                }
                              >
                                {log.status === 'sent' ? 'Enviado' : log.status === 'failed' ? 'Falhou' : telegramStatusLabels[log.status] || 'Fila / Processando'}
                              </Badge>
                            </td>
                            <td className="p-3 capitalize text-muted-foreground">{log.provider || 'Não acionado'}</td>
                            <td className="p-3 max-w-[200px] truncate text-muted-foreground font-mono text-[10px]" title={log.error_message}>
                              {log.error_message || '-'}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </Card>
          </TabsContent>
        )}

        {/* ─── 6. ABA DIAGNÓSTICOS ────────────────────────────────── */}
        {canManageUsers && (
          <TabsContent value="diagnostics" className="space-y-6">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
              <Card className="p-5 border-border/60 shadow-sm space-y-4">
                <div>
                  <h3 className="font-semibold text-lg text-foreground">Integridade de Infraestrutura</h3>
                  <p className="text-xs text-muted-foreground">Verifique a saúde de disparo de e-mails de produção e integração SMTP.</p>
                </div>

                <div className="space-y-3.5">
                  <div className={`flex justify-between items-center p-3 rounded-xl border ${latestDeliverySent ? 'bg-emerald-500/5 border-emerald-500/20' : latestDelivery ? 'bg-rose-500/5 border-rose-500/20' : 'bg-amber-500/5 border-amber-500/20'}`}>
                    <div className="flex items-center gap-2">
                      <CheckCircle2 className={`w-5 h-5 ${latestDeliverySent ? 'text-emerald-500' : latestDelivery ? 'text-rose-500' : 'text-amber-500'}`} />
                      <div>
                        <p className="text-sm font-semibold text-foreground">Último teste ou envio por e-mail</p>
                        <p className="text-[10px] text-muted-foreground">
                          {latestDeliverySent
                            ? `Aceito pelo provedor em ${new Date(latestDelivery.created_at).toLocaleString('pt-BR')}`
                            : latestDelivery
                              ? latestDelivery.error_message || 'O último envio não foi concluído.'
                              : 'Sem entrega recente para validar. Use o teste ao lado.'}
                        </p>
                      </div>
                    </div>
                    <Badge variant="outline" className={latestDeliverySent ? 'bg-emerald-500/10 text-emerald-600 border-emerald-500/20' : 'bg-amber-500/10 text-amber-700 border-amber-500/20'}>
                      {latestDeliverySent ? 'Saudável' : latestDelivery ? 'Atenção' : 'Não validado'}
                    </Badge>
                  </div>

                  <div className={`flex justify-between items-center p-3 rounded-xl border ${schedulesReady ? 'bg-emerald-500/5 border-emerald-500/20' : 'bg-amber-500/5 border-amber-500/20'}`}>
                    <div className="flex items-center gap-2">
                      <CheckCircle2 className={`w-5 h-5 ${schedulesReady ? 'text-emerald-500' : 'text-amber-500'}`} />
                      <div>
                        <p className="text-sm font-semibold text-foreground">Agendamentos independentes</p>
                        <p className="text-[10px] text-muted-foreground">
                          {countsReady ? `E-mail: ${enabledEmailSchedules.length} ativo(s). Telegram: ${enabledTelegramSchedules.length} ativo(s). Os dois canais podem enviar no mesmo horário.` : countsFailed ? 'Não foi possível consultar os agendamentos. Atualize a página para tentar novamente.' : 'Consultando os agendamentos de cada canal…'}
                        </p>
                      </div>
                    </div>
                    <Badge variant="outline" className={schedulesReady ? 'bg-emerald-500/10 text-emerald-600 border-emerald-500/20' : 'bg-amber-500/10 text-amber-700 border-amber-500/20'}>
                      {countsReady ? schedulesReady ? 'Ativo' : 'Configurar' : countsFailed ? 'Atenção' : 'Consultando'}
                    </Badge>
                  </div>
                </div>
              </Card>

              <Card className="p-5 border-border/60 shadow-sm space-y-4">
                <div>
                  <h3 className="font-semibold text-lg text-foreground">Disparar Relatório de Teste</h3>
                  <p className="text-xs text-muted-foreground">Teste a infraestrutura enviando um e-mail de fechamento simulado imediatamente.</p>
                </div>

                <div className="space-y-4">
                  <div className="space-y-1">
                    <Label>Gestor cadastrado</Label>
                    <div className="flex gap-2">
                      <Select value={diagnosticProfileId} onValueChange={setDiagnosticProfileId}>
                        <SelectTrigger className="flex-1"><SelectValue placeholder="Selecione o destinatário" /></SelectTrigger>
                        <SelectContent>
                          <SelectItem value="none">Selecione um gestor...</SelectItem>
                          {users
                            .filter((user) => user.active !== false && (['admin', 'manager', 'supervisor'].includes(user.role) || user.report_delivery_enabled))
                            .map((user) => (
                              <SelectItem key={user.id} value={user.id}>
                                {user.name || user.email} — {user.email}
                              </SelectItem>
                            ))}
                        </SelectContent>
                      </Select>
                      <Button
                        onClick={handleSendDiagnosticReport}
                        disabled={sendingDiagnostic}
                        className="gap-1.5 shrink-0 px-4"
                      >
                        {sendingDiagnostic ? (
                          <Loader2 className="w-4 h-4 animate-spin" />
                        ) : (
                          <Send className="w-4 h-4" />
                        )}
                        Testar
                      </Button>
                    </div>
                  </div>

                  <div className="bg-muted/40 p-3 rounded-xl border border-border/40 text-[10px] text-muted-foreground font-mono space-y-1">
                    <p className="font-semibold text-foreground text-xs font-sans mb-1">Passos de Validação do Teste:</p>
                    <p>1. Validação do gestor cadastrado e da sessão administrativa</p>
                    <p>2. Compilação do template HTML em América/São_Paulo fuso horário</p>
                    <p>3. Envio pelo provedor configurado no Supabase</p>
                    <p>4. Registro de log de auditoria da entrega</p>
                  </div>
                </div>
              </Card>
            </div>
          </TabsContent>
        )}
      </Tabs>
      {!reportsOnly && authorizationUser?.role === 'admin' && <details className="user-sector-disclosure" open={Boolean(sectorProfileToReview)}><summary>Escopos de setor · autorizações e revisão de acesso</summary><AccountSectorAccessPanel users={users} focusProfileId={sectorProfileToReview} /></details>}
    </div>
  );
}
