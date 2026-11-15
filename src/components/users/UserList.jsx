import './adminDesignRevision.css';
import PeopleTeamScopeFields from './PeopleTeamScopeFields';
import { useState } from 'react';
import ReferencePager from '@/components/design/ReferencePager';
import { Card } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import {
  Check,
  Edit3,
  KeyRound,
  Save,
  Send,
  Trash2,
  X,
} from 'lucide-react';
import { cn } from '@/lib/utils';
import { useCells } from '@/hooks/useCells';
import {
  SYSTEM_ROLE_OPTIONS,
  canManageSystemRole,
  getRoleDefaultPermissions,
  getSystemRoleLabel,
  normalizeSystemRole,
} from '@/lib/roleProfiles';
import PageAccessMatrix, { normalizePagePermissions } from '@/components/users/PageAccessMatrix';
import DefaultPageSelect from '@/components/users/DefaultPageSelect';
import { getAvailableLandingPages } from '@/config/appRoutes';
import ExternalPackagingPermissionPanel from '@/components/users/ExternalPackagingPermissionPanel';
import PeoplePermissionPanel from '@/components/users/PeoplePermissionPanel';
import ResetPasswordDialog from '@/components/users/ResetPasswordDialog';
import { getWorkspaceContext } from '@/lib/sectorWorkspaceRuntime.mjs';
import { visibleProfileCells } from '@/lib/selectedSectorPresentation';
import { normalizeReportPhone } from '../../../supabase/functions/_shared/reportPhone.mjs';

const PERMISSION_LABELS = {
  view_dashboards: 'Painéis',
  register_production: 'Apontamentos',
  manage_occurrences: 'Ocorrências',
  manage_cells: 'Células/Metas',
  manage_operators: 'Operadores',
  view_reports: 'Relatórios',
  ai_operations: 'IA Operacional',
  manage_automations: 'Automações',
  manage_users: 'Usuários',
  view_pcp: 'Visualizar PCP',
  manage_pcp: 'Gerenciar PCP',
  manage_routes: 'Rotas MES',
  traceability_collect: 'Bipagem / Coleta',
  view_traceability: 'Rastreabilidade',
  view_order_consultation: 'Consulta de Lotes e Pedidos',
  manage_packaging: 'Embalagem',
  manage_shipping: 'Expedição',
  view_mes_alerts: 'Alertas MES',
  send_reports: 'Enviar Relatórios',
  schedule_reports: 'Agendar Relatórios',
  manage_report_recipients: 'Gerenciar Destinatários',
  view_report_delivery_logs: 'Histórico de Envios',
  manage_email_settings: 'Configurar E-mail',
  view_audit_logs: 'Logs de Auditoria',
  view_replacements: 'Visualizar Reposições',
  manage_replacements: 'Gerenciar Reposições',
  approve_replacements: 'Aprovar Reposições',
  force_complete_replacements: 'Concluir Reposição Forçadamente',
  view_quality: 'Visualizar Qualidade',
  manage_quality: 'Gerenciar Qualidade',
  close_quality_nonconformities: 'Encerrar Não Conformidades',
};

export default function UserList({
  users,
  currentUserId,
  currentUser,
  onUpdate,
  onDelete,
  onResetPassword,
  onDirectResetPassword,
  onResendInvite,
  readOnly = false,
  loading = false,
  searchQuery = '',
  onEditingChange,
}) {
  const [resetUser, setResetUser] = useState(null);
  const [selectedId, setSelectedId] = useState(null);
  const [editingId, setEditingId] = useState(null);
  const [roleFilter, setRoleFilter] = useState('all');
  const [statusFilter, setStatusFilter] = useState('all');
  const [cellFilter, setCellFilter] = useState('all');
  const [sort, setSort] = useState('recent');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);
  const context = getWorkspaceContext();

  const filteredUsers = users.filter((user) => {
    if (editingId === user.id) return true;
    if (roleFilter !== 'all' && normalizeSystemRole(user.role) !== roleFilter) return false;
    if (statusFilter !== 'all' && (user.active !== false) !== (statusFilter === 'active')) return false;
    if (cellFilter !== 'all' && normalizeSystemRole(user.role) !== 'admin' && !visibleProfileCells(user, context).includes(cellFilter)) return false;
    if (!searchQuery.trim()) return true;
    const query = searchQuery.toLowerCase();
    return (
      user.email?.toLowerCase().includes(query)
      || user.name?.toLowerCase().includes(query)
      || user.role?.toLowerCase().includes(query)
      || getSystemRoleLabel(user.role).toLowerCase().includes(query)
    );
  });

  const sortedUsers = [...filteredUsers].sort((a, b) => sort === 'name' ? String(a.name || a.email).localeCompare(String(b.name || b.email), 'pt-BR') : String(b.created_date || b.created_at || '').localeCompare(String(a.created_date || a.created_at || '')));
  const currentPage = Math.min(page, Math.max(1, Math.ceil(sortedUsers.length / pageSize)));
  const displayedUsers = sortedUsers.slice((currentPage - 1) * pageSize, currentPage * pageSize);
  const selectedUser = filteredUsers.find(user => user.id === selectedId) || displayedUsers[0];
  const filter = setter => event => { setter(event.target.value); setPage(1); };
  const initials = user => String(user.name || user.email || '?').split(/\s+/).filter(Boolean).slice(0, 2).map(value => value[0]).join('').toLocaleUpperCase('pt-BR');

  return (
    <div className="user-directory space-y-4">
      <div className={`user-master-detail ${editingId ? "user-master-detail-editing" : ""}`}>
        <section className="user-account-list" aria-label="Contas cadastradas">
          <div className="user-list-filters">
            <select aria-label="Filtrar contas por papel" disabled={Boolean(editingId)} value={roleFilter} onChange={filter(setRoleFilter)}><option value="all">Todos os papéis</option>{SYSTEM_ROLE_OPTIONS.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}</select>
            <select aria-label="Filtrar contas por situação" disabled={Boolean(editingId)} value={statusFilter} onChange={filter(setStatusFilter)}><option value="all">Todas as situações</option><option value="active">Ativos</option><option value="inactive">Inativos</option></select>
            <select aria-label="Filtrar contas por célula" disabled={Boolean(editingId)} value={cellFilter} onChange={filter(setCellFilter)}><option value="all">Todas as células</option>{(context?.cells || []).map(cell => <option key={cell.id} value={cell.name}>{cell.name}</option>)}</select>
            <span role="status">{filteredUsers.length} usuários</span><select aria-label="Ordenar contas" disabled={Boolean(editingId)} value={sort} onChange={filter(setSort)}><option value="recent">Mais recentes</option><option value="name">Nome A–Z</option></select>
          </div>
          {loading ? <p role="status" className="p-8 text-xs text-muted-foreground">Carregando contas autorizadas…</p> : !filteredUsers.length ? <p className="p-8 text-center text-xs text-muted-foreground">Nenhum usuário encontrado com os filtros aplicados.</p> : <div className="user-accounts-table-wrap"><table className="user-accounts-table"><thead><tr><th>Usuário</th><th>Papel</th><th>Situação</th><th>Células autorizadas</th></tr></thead><tbody>{displayedUsers.map(user => <tr key={user.id} data-selected={selectedUser?.id === user.id}><td><button type="button" disabled={Boolean(editingId && editingId !== user.id)} aria-pressed={selectedUser?.id === user.id} onClick={() => setSelectedId(user.id)}><span className="user-account-avatar" aria-hidden="true">{initials(user)}</span><span><strong>{user.name || user.email?.split('@')[0]}</strong><small>{user.email}</small></span></button></td><td><span className="user-account-role" data-role={normalizeSystemRole(user.role)}>{getSystemRoleLabel(user.role, { short: true })}</span></td><td><span className="b3-state" data-active={user.active !== false}>{user.active === false ? 'Inativo' : 'Ativo'}</span></td><td><div className="b3-cell-tags">{normalizeSystemRole(user.role) === 'admin' ? <span className="b3-global-tag">Todas as células</span> : visibleProfileCells(user, context).length ? visibleProfileCells(user, context).map(cell => <span key={cell}>{cell}</span>) : 'Sem vínculo'}</div></td></tr>)}</tbody></table></div>}
          <ReferencePager count={filteredUsers.length} page={currentPage} pageSize={pageSize} onPageChange={setPage} onPageSizeChange={value => { setPageSize(value); setPage(1); }} disabled={Boolean(editingId)} label="usuários" />
          {users.length === 500 && <p className="b3-source-note">Consulta limitada a 500 contas autorizadas.</p>}
        </section>
        <section className="user-account-detail" aria-label="Detalhes e permissões do usuário selecionado">
          {selectedUser ? <UserCard key={selectedUser.id} user={selectedUser} currentUserId={currentUserId} currentUser={currentUser} onUpdate={onUpdate} onDelete={onDelete} onOpenResetDialog={() => setResetUser(selectedUser)} onResendInvite={onResendInvite} readOnly={readOnly} onEditingChange={editing => { setEditingId(editing ? selectedUser.id : null); onEditingChange?.(editing); }} /> : <p className="p-8 text-xs text-muted-foreground">Selecione uma conta para consultar permissões e escopos.</p>}
        </section>
      </div>

      <ResetPasswordDialog
        user={resetUser}
        open={Boolean(resetUser)}
        onClose={() => setResetUser(null)}
        onDirectReset={onDirectResetPassword}
        onSendResetEmail={onResetPassword}
      />
    </div>
  );
}

function canManageTarget(currentUser, targetUser) {
  return canManageSystemRole(currentUser, targetUser?.role);
}

function UserCard({
  user,
  currentUserId,
  currentUser,
  onUpdate,
  onDelete,
  onOpenResetDialog,
  onResendInvite,
  readOnly,
  onEditingChange,
}) {
  const { activeCells } = useCells();
  const context = getWorkspaceContext();
  const displayCells = visibleProfileCells(user, context);
  const [isEditing, setIsEditing] = useState(false);
  const [showPermissionsDetails, setShowPermissionsDetails] = useState(false);
  const [detailTab, setDetailTab] = useState('permissions');
  const [editName, setEditName] = useState(user.name || '');
  const [editRole, setEditRole] = useState(normalizeSystemRole(user.role));
  const [editManagedCells, setEditManagedCells] = useState(
    user.managed_cells?.length
      ? user.managed_cells
      : user.access_scope?.cells?.length
        ? user.access_scope.cells
        : user.cell ? [user.cell] : [],
  );
  const [editPermissions, setEditPermissions] = useState(() => user.permissions || getRoleDefaultPermissions(user.role));
  const [selectedDefaultPage, setSelectedDefaultPage] = useState(user.access_scope?.default_page || '');
  const [editReportDelivery, setEditReportDelivery] = useState(Boolean(user.report_delivery_enabled));
  const [editDailyReport, setEditDailyReport] = useState(Boolean(user.receives_daily_report));
  const [editReportEmail, setEditReportEmail] = useState(user.report_email || user.email || '');
  const [editPhone, setEditPhone] = useState(user.report_phone || '');
  const [editScope, setEditScope] = useState(user.access_scope || {});
  const [editError, setEditError] = useState('');
  const [saving, setSaving] = useState(false);

  const isSelf = user.id === currentUserId;
  const canResetTarget = !readOnly && canManageTarget(currentUser, user);
  const canEditProfiles = !readOnly && normalizeSystemRole(currentUser?.role) === 'admin';
  const activePermissionsCount = Object.values(user.permissions || {}).filter(Boolean).length;

  const savedPermissions = normalizePagePermissions(editPermissions, editRole);
  const landingPages = getAvailableLandingPages({ role: editRole, permissions: savedPermissions });
  const defaultPage = landingPages.some((page) => page.path === selectedDefaultPage) ? selectedDefaultPage : '';

  const resetEditingState = () => {
    setEditName(user.name || '');
    setEditRole(normalizeSystemRole(user.role));
    setEditManagedCells(
      user.managed_cells?.length
        ? user.managed_cells
        : user.access_scope?.cells?.length
          ? user.access_scope.cells
          : user.cell ? [user.cell] : [],
    );
    setEditPermissions(user.permissions || getRoleDefaultPermissions(user.role));
    setSelectedDefaultPage(user.access_scope?.default_page || '');
    setEditReportDelivery(Boolean(user.report_delivery_enabled));
    setEditDailyReport(Boolean(user.receives_daily_report));
    setEditReportEmail(user.report_email || user.email || '');
    setEditPhone(user.report_phone || '');
    setEditScope(user.access_scope || {});
    setEditError('');
  };

  const handleSave = async () => {
    if (saving) return;
    setEditError('');
    if (!editName.trim()) { setEditError('Informe o nome do colaborador.'); return; }
    let phone;
    try { phone = normalizeReportPhone(editPhone) || null; }
    catch { setEditError('Informe um celular válido com DDD, por exemplo (11) 99999-9999.'); return; }
    if (editRole === 'operator' && editManagedCells.length === 0) {
      setEditError('Selecione pelo menos uma célula autorizada para o operador.');
      return;
    }
    setSaving(true);
    try { await onUpdate(user.id, {
      name: editName.trim(),
      role: editRole,
      cell: editManagedCells[0] || '',
      managed_cells: editManagedCells,
      access_scope: {
        ...editScope,
        cells: editManagedCells,
        default_page: defaultPage || null,
      },
      permissions: savedPermissions,
      report_delivery_enabled: editReportDelivery,
      receives_daily_report: editReportDelivery && editDailyReport,
      report_email: editReportDelivery ? editReportEmail.trim().toLowerCase() : null,
      report_phone: phone,
    });
    setIsEditing(false);
    onEditingChange?.(false);
    } catch (error) { setEditError(error?.message || 'Não foi possível salvar. Confira os dados e tente novamente.'); }
    finally { setSaving(false); }
  };

  const handleCancel = () => {
    resetEditingState();
    setIsEditing(false);
    onEditingChange?.(false);
  };

  const role = normalizeSystemRole(user.role);


  return (
    <Card className={cn('border shadow-sm transition-all duration-200', isEditing ? 'border-primary bg-card p-6' : 'border-border/60 p-4 hover:border-border')}>
      {isEditing ? (
        <div className="space-y-5">
          <div className="flex items-center justify-between border-b border-border/40 pb-3">
            <h4 className="flex items-center gap-2 font-semibold text-foreground"><Edit3 className="h-4 w-4 text-primary" /> Editar colaborador</h4>
            <div className="flex gap-2">
              <Button size="sm" variant="outline" onClick={handleCancel} disabled={saving} className="gap-1.5 text-xs"><X className="h-3.5 w-3.5" /> Cancelar</Button>
              <Button size="sm" onClick={handleSave} disabled={saving} className="gap-1.5 px-4 text-xs font-bold"><Save className="h-3.5 w-3.5" /> {saving ? 'Salvando…' : 'Salvar alterações'}</Button>
            </div>
          </div>

          <div className="space-y-2">
            <Label htmlFor={`edit-phone-${user.id}`} className="text-xs font-semibold">Celular de contato / Telegram (opcional)</Label>
            <Input id={`edit-phone-${user.id}`} type="tel" autoComplete="tel" value={editPhone} onChange={event => { setEditPhone(event.target.value); setEditError(''); }} disabled={saving} placeholder="(11) 99999-9999" aria-describedby={`edit-phone-help-${user.id}`} />
            <p id={`edit-phone-help-${user.id}`} className="text-xs text-muted-foreground">Disponível em Envio de relatórios. Ao mudar o número, confirme novamente o Telegram em Destinatários. Deixe vazio para remover o celular.</p>
            {editError && <p role="alert" className="text-sm text-destructive">{editError}</p>}
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div className="space-y-2">
              <Label htmlFor={`edit-name-${user.id}`} className="text-xs font-semibold">Nome completo</Label>
              <Input id={`edit-name-${user.id}`} value={editName} onChange={(event) => setEditName(event.target.value)} required className="h-9 text-xs" />
            </div>
            <div className="space-y-2">
              <Label className="text-xs font-semibold">Papel no sistema</Label>
              <Select value={editRole} onValueChange={(value) => { setEditRole(value); setEditPermissions(getRoleDefaultPermissions(value)); }} disabled={isSelf}>
                <SelectTrigger className="h-9 text-xs"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {SYSTEM_ROLE_OPTIONS.map((option) => <SelectItem key={option.value} value={option.value}>{option.label}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
          </div>

          <div className="space-y-3 rounded-xl border border-border/60 bg-secondary/10 p-4">
            <div>
              <Label className="text-xs font-bold">Células autorizadas</Label>
              <p className="text-[11px] text-muted-foreground">O escopo selecionado também restringe decisões de Qualidade e Reposição.</p>
            </div>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-5">
              {activeCells.map((cell) => {
                const active = editManagedCells.includes(cell.name);
                return (
                  <button
                    type="button"
                    key={cell.id}
                    onClick={() => setEditManagedCells((current) => active ? current.filter((name) => name !== cell.name) : [...current, cell.name])}
                    className={cn('flex items-center justify-between rounded-lg border px-3 py-2 text-xs transition-colors', active ? 'border-primary bg-primary/10 font-semibold' : 'border-border/60 text-muted-foreground hover:bg-muted/40')}
                  >
                    <span>{cell.name}</span>
                    <span className={cn('flex h-3.5 w-3.5 items-center justify-center rounded border', active && 'border-primary bg-primary text-primary-foreground')}>
                      {active && <Check className="h-2.5 w-2.5" />}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          <DefaultPageSelect id={`edit-default-page-${user.id}`} pages={landingPages} value={defaultPage}
            onChange={setSelectedDefaultPage} disabled={saving} />

          <div className="user-editor-permissions-grid"><section aria-label="Permissões por página"><PageAccessMatrix role={editRole} permissions={editPermissions} onChange={setEditPermissions} disabled={editRole === 'admin'} /></section><section className="space-y-4" aria-label="Escopos e permissões específicas">
          {['admin', 'manager', 'supervisor'].includes(editRole) && <PeopleTeamScopeFields value={editScope} onChange={setEditScope} disabled={saving} />}
          <PeoplePermissionPanel permissions={editPermissions} onChange={setEditPermissions} />
          <ExternalPackagingPermissionPanel role={editRole} permissions={editPermissions} onChange={setEditPermissions} /></section></div>
        </div>
      ) : (
        <div className="b3-user-detail-content">
          <header className="b3-user-detail-heading"><span className="user-account-avatar" aria-hidden="true">{String(user.name || user.email || '?').split(/\s+/).filter(Boolean).slice(0,2).map(value => value[0]).join('').toLocaleUpperCase('pt-BR')}</span><div><h3>{user.name || user.email?.split('@')[0]}</h3><p>{user.email}</p></div><span className="b3-state" data-active={user.active !== false}>{user.active === false ? 'Inativo' : 'Ativo'}</span></header>
          <div className="user-detail-tabs" role="tablist" aria-label="Detalhes da conta">{[['permissions', 'Permissões'], ['people', 'Escopo pessoas'], ['sector', 'Escopo setor']].map(([id, label]) => <button type="button" key={id} role="tab" aria-selected={detailTab === id} onClick={() => setDetailTab(id)}>{label}</button>)}</div>
          {detailTab === 'permissions' && <div className="user-permission-preview" role="region" aria-label="Matriz de permissões em consulta" tabIndex={0}><PageAccessMatrix role={role} permissions={user.permissions || {}} disabled /></div>}
          {detailTab === 'people' && <div className="user-scope-preview"><h4>Equipe de Pessoas e Capacidade</h4><p>{context?.name || 'Setor atual'}</p><p>Regra: {({ sector: 'Todo o setor', assigned: 'Colaboradores selecionados', shifts: 'Turnos e células selecionados' })[user.access_scope?.people_teams?.[context?.id]?.mode] || 'Manter vínculos atuais'}</p>{user.access_scope?.people_teams?.[context?.id]?.shifts?.length > 0 && <p>Turnos: {user.access_scope.people_teams[context.id].shifts.join(', ')}</p>}<p>Colaboradores selecionados: {user.access_scope?.people_teams?.[context?.id]?.employee_ids?.length || 0}</p><p className="text-muted-foreground">Use Editar colaborador para ajustar os vínculos autorizados.</p></div>}
          {detailTab === 'sector' && <div className="user-scope-preview"><h4>Escopo do setor</h4><p>{context?.name || 'Nenhum setor selecionado'}</p><p>{role === 'admin' ? 'Administrador com acesso global.' : displayCells.length ? displayCells.join(', ') : 'Sem células vinculadas neste setor.'}</p><p className="text-muted-foreground">A autorização por setor é administrada em Escopos de setor.</p></div>}
          <details className="b3-permission-disclosure"><summary onClick={() => setShowPermissionsDetails(value => !value)}>{activePermissionsCount} permissões · {getSystemRoleLabel(role, { short: true })}{isSelf ? ' · Você' : ''}</summary></details>
          {showPermissionsDetails && (
            <div className="flex flex-wrap gap-1.5 border-t border-border/30 pt-2 animate-in fade-in-50 duration-150">
              {Object.entries(user.permissions || {}).map(([key, active]) => active ? (
                <Badge key={key} variant="outline" className="border-border/60 bg-card px-2 py-0.5 text-[10px] font-normal">{PERMISSION_LABELS[key] || key}</Badge>
              ) : null)}
            </div>
          )}
            {(canResetTarget || canEditProfiles) && (
              <div className="b3-user-detail-actions">
                {canResetTarget && (
                  <>
                    <Button variant="outline" size="sm" className="h-8 gap-1 text-xs" onClick={onOpenResetDialog} title="Redefinir a senha deste colaborador"><KeyRound className="h-3.5 w-3.5 text-muted-foreground" /> Redefinir senha</Button>
                    <Button variant="outline" size="sm" className="h-8 gap-1 text-xs" onClick={() => onResendInvite(user.email)} title="Reenviar acesso"><Send className="h-3.5 w-3.5 text-muted-foreground" /> Reenviar</Button>
                  </>
                )}
                {canEditProfiles && (
                  <div className="flex gap-1 border-l border-border/40 pl-2">
                    <Button variant="default" size="sm" className="b3-user-edit-button" onClick={() => { resetEditingState(); setIsEditing(true); onEditingChange?.(true); }} title="Editar colaborador"><Edit3 className="h-4 w-4" /><span>Editar</span></Button>
                    <Button variant="outline" size="icon" className="h-8 w-8 rounded-lg hover:border-destructive/30 hover:bg-destructive/10" onClick={() => onDelete(user.id)} disabled={isSelf} title={isSelf ? 'Você não pode excluir a si mesmo' : 'Excluir colaborador'}><Trash2 className="h-4 w-4 text-muted-foreground transition-colors hover:text-destructive" /></Button>
                  </div>
                )}
              </div>
            )}

        </div>
      )}
    </Card>
  );
}
