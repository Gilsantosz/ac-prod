import { Fragment, useDeferredValue, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useAuth } from '@/lib/AuthContext';
import { Link } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Search, CheckCircle2, Plus, ChevronDown, ChevronUp, FileText, Circle, Trash2, RotateCw, Package, LockKeyhole,
  AlertTriangle, Loader2, RefreshCw, Layers
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import {
  Dialog, DialogContent, DialogHeader, DialogTitle,
  DialogDescription, DialogFooter
} from '@/components/ui/dialog';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import {
  getNonconformities,
  isInvalidQualityRange,
  closeNonconformity,
  saveQualityAction,
  NC_DISPOSITION_LABELS,
  NC_STATUS_LABELS
} from '@/lib/qualityService';
import { toast } from 'sonner';
import { canUserViewRoute } from '@/config/appRoutes';
import { beginWorkspaceExport } from '@/lib/workspaceExportGuard';
import ExportReportMenu from '@/components/reports/ExportReportMenu';
import { prepareFilteredNcExport, downloadFilteredNcExport } from '@/lib/reports/filteredNonconformityExport';
import { useSectorWorkspace } from '@/components/sectors/SectorWorkspace';
import QualityActionPlan from './QualityActionPlan';

const PAGE_SIZE = 25;
const COLUMNS = ['', 'Código NC', 'Defeito / Descrição', 'Severidade', 'Lote / Pedido', 'Posto / Operador', 'Status', 'Ações'];
const SEVERITY = { low: ['Baixa', 'green'], medium: ['Média', 'blue'], high: ['Alta', 'amber'], critical: ['Crítica', 'red'] };
const DISPOSITIONS = [['all', 'Todos', Layers], ['scrap', 'Refugo', Trash2], ['rework', 'Retrabalho', RotateCw], ['replacement', 'Reposição', Package], ['use_as_is', 'Uso Como Está', CheckCircle2], ['hold', 'Quarentena', LockKeyhole]];

export default function NonconformitiesListTab({ userPermissions = {}, dateFrom = '', dateTo = '', cellName = null, summaryRows, severity = 'all', cellFilter, initialNcId = null, initialSearch = '', displayPeriod }) {
  const queryClient = useQueryClient();
  const { user } = useAuth();
  const { context: sector } = useSectorWorkspace();
  const [page, setPage] = useState(0);
  const [savingAction, setSavingAction] = useState(false);
  const actionLock = useRef(false);
  const [statusFilter, setStatusFilter] = useState('all');
  const [dispositionFilter, setDispositionFilter] = useState('all');
  const [search, setSearch] = useState(initialSearch);
  const [expandedNcId, setExpandedNcId] = useState(initialNcId);
  const deferredSearch = useDeferredValue(search.trim());
  const invalidDates = isInvalidQualityRange(dateFrom, dateTo);
  useEffect(() => { setPage(0); setExpandedNcId(initialNcId); }, [dateFrom, dateTo, cellName, severity, sector?.id, initialNcId]);

  // Modal 5W2H
  const [actionModal, setActionModal] = useState(null);
  const [actionForm, setActionForm] = useState({
    what: '',
    why: '',
    who_owner_name: '',
    when_deadline: '',
    how: '',
    action_type: 'corrective'
  });

  const filters = {
    status: statusFilter !== 'all' ? statusFilter : null,
    disposition: dispositionFilter !== 'all' ? dispositionFilter : null,
    search: deferredSearch || null,
    dateFrom: dateFrom || null,
    dateTo: dateTo || null,
    severity: severity === 'all' ? null : severity,
    cellName,
  };
  const {
    data: ncResult, dataUpdatedAt,
    error: ncError,
    isError,
    isLoading,
    isFetching,
    refetch,
  } = useQuery({
    queryKey: ['quality-nonconformities', user?.id, user?.permission_version, sector?.id, sector?.generation, statusFilter, dispositionFilter, deferredSearch, dateFrom, dateTo, cellName, severity, page],
    queryFn: () => getNonconformities({ ...filters, limit: PAGE_SIZE, offset: page * PAGE_SIZE }),
    enabled: !invalidDates,
    staleTime: 10_000,
    retry: 1,
    refetchInterval: 20_000,

  });

  const ncs = ncResult?.nonconformities || [];
  const totalNcs = ncResult?.count || 0;
  const firstRow = totalNcs ? page * PAGE_SIZE + 1 : 0;
  const allowed = canUserViewRoute(user, '/qualidade');
  const exportTicket = useRef(null);
  const filterKey = JSON.stringify([filters, search, page, totalNcs]);
  const viewerKey = JSON.stringify([user?.id, user?.role, user?.active, user?.permission_version, user?.permissions, user?.access_scope, user?.managed_cells, user?.cell]);
  useLayoutEffect(() => {
    exportTicket.current = allowed ? {} : null;
    return () => { exportTicket.current = null; };
  }, [allowed, viewerKey, sector?.id, sector?.generation, filterKey]);
  const prepareExport = format => {
    const ticket = exportTicket.current, confirmWorkspace = beginWorkspaceExport();
    const assertCurrent = () => {
      confirmWorkspace();
      if (!ticket || exportTicket.current !== ticket) throw new Error('O acesso, o setor ou os filtros mudaram. Consulte a lista atual antes de exportar.');
    };
    return prepareFilteredNcExport({ filters, period: displayPeriod || { from: (dateFrom || '').slice(0,10), to: (dateTo || '').slice(0,10) }, expectedCount: totalNcs, visibleRows: ncs, visibleOffset: page * PAGE_SIZE, generatedBy: user?.name || user?.email || '', assertCurrent }, format);
  };
  const facetRows = (summaryRows || []).filter(nc => (severity === 'all' || nc.severity === severity) && (statusFilter === 'all' || nc.status === statusFilter) && (!deferredSearch || [nc.nc_code, nc.defect_name, nc.lot_code, nc.order_number, nc.customer_name].some(value => String(value || '').toLocaleLowerCase('pt-BR').includes(deferredSearch.toLocaleLowerCase('pt-BR')))));
  const openAction = (nc, action) => {
    setExpandedNcId(nc.id);
    setActionModal(nc);
    setActionForm(action ? { ...action, when_deadline: action.when_deadline?.slice(0, 10) || '' } : { what: '', why: '', who_owner_name: '', when_deadline: '', how: '', action_type: 'corrective' });
  };
  const resetPage = () => { setPage(0); setExpandedNcId(null); };

  const refreshQualityData = async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ['quality-nonconformities'] }),
      queryClient.invalidateQueries({ queryKey: ['quality-metrics'] }),
    ]);
  };

  const handleCloseNc = async (nc) => {
    const notes = prompt(`Motivo ou observações do encerramento da NC ${nc.nc_code}:`);
    if (notes === null) return;

    try {
      await closeNonconformity(nc.id, { notes });
      toast.success(`Não Conformidade ${nc.nc_code} encerrada com sucesso!`);
      await refreshQualityData();
    } catch (error) {
      console.error('Erro ao encerrar NC:', error);
      toast.error(error.message || 'Falha ao encerrar NC.');
    }
  };

  const handleSaveAction = async (e) => {
    e.preventDefault();
    if (actionLock.current || !userPermissions.manage_quality) return;
    if (!actionForm.what) {
      toast.error('O campo "O que será feito (What)" é obrigatório.');
      return;
    }

    actionLock.current = true;
    setSavingAction(true);
    try {
      await saveQualityAction({
        id: actionForm.id,
        nonconformity_id: actionModal.id,
        status: actionForm.status || 'pending',
        result_notes: actionForm.result_notes,
        evidence_url: actionForm.evidence_url,
        where_location: actionForm.where_location,
        how_much: actionForm.how_much,
        efficacy_verified: actionForm.efficacy_verified === true,
        action_type: actionForm.action_type,
        what: actionForm.what,
        why: actionForm.why,
        who_owner_name: actionForm.who_owner_name,
        who_owner_id: actionForm.who_owner_id,
        when_deadline: actionForm.when_deadline ? new Date(actionForm.when_deadline).toISOString() : null,
        how: actionForm.how
      });
      toast.success('Plano de Ação 5W2H salvo com sucesso!');
      setActionModal(null);
      await refreshQualityData();
    } catch (error) {
      console.error('Erro ao salvar plano de ação:', error);
      toast.error(error.message || 'Falha ao salvar plano de ação.');
    } finally { actionLock.current = false; setSavingAction(false); }
  };

  return (
    <div className="space-y-4">
      <div className="quality-nc-filterbar">
        <label className="quality-search"><Search aria-hidden="true" /><Input aria-label="Buscar não conformidades" placeholder="Buscar por código NC, defeito, lote, pedido ou peça..." value={search} onChange={event => { setSearch(event.target.value); resetPage(); }} /></label>
        <div className="quality-status-filters" role="group" aria-label="Situação das não conformidades">{[['open','Abertas'],['contained','Contidas'],['analysis','Em análise'],['closed','Encerradas']].map(([value,label]) => <button key={value} type="button" aria-pressed={statusFilter === value} data-tone={value === 'closed' ? 'green' : value === 'contained' ? 'purple' : value === 'analysis' ? 'amber' : 'blue'} onClick={() => { setStatusFilter(current => current === value ? 'all' : value); resetPage(); }}><CheckCircle2 />{label}</button>)}
          <select aria-label="Outras situações das não conformidades" value={['action_plan','verification','cancelled'].includes(statusFilter) || statusFilter === 'all' ? statusFilter : ''} onChange={event => { setStatusFilter(event.target.value || 'all'); resetPage(); }}><option value="" disabled>Outras situações</option><option value="all">Situação: todas</option>{['action_plan','verification','cancelled'].map(status => <option key={status} value={status}>{NC_STATUS_LABELS[status].label}</option>)}</select>
        </div>
        {cellFilter && <div className="quality-nc-cell">{cellFilter}</div>}
        {userPermissions.manage_quality && userPermissions.traceability_collect && <Button asChild className="gap-2"><Link to="/coleta" aria-label="Nova NC na coleta" title="Na coleta, localize a peça e use Rejeitar para registrar a não conformidade vinculada ao lote e à célula."><Plus className="h-4 w-4" />Nova NC</Link></Button>}
      </div>
      <div className="quality-nc-dispositions"><div role="group" aria-label="Disposição das não conformidades">{DISPOSITIONS.map(([value,label,Icon]) => <button key={value} data-disposition={value} type="button" aria-pressed={dispositionFilter === value} onClick={() => { setDispositionFilter(value); resetPage(); }}><Icon />{label}{Array.isArray(summaryRows) && <span>{value === 'all' ? facetRows.length : facetRows.filter(nc => nc.disposition === value).length}</span>}</button>)}</div><div className="quality-live-status"><Circle fill="currentColor" />Atualização automática {dataUpdatedAt > 0 && <time dateTime={new Date(dataUpdatedAt).toISOString()}>{new Date(dataUpdatedAt).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}</time>}<Button type="button" variant="ghost" size="icon" aria-label="Atualizar não conformidades" disabled={isFetching || invalidDates} onClick={() => refetch()}><RefreshCw className={isFetching ? 'animate-spin' : ''} /></Button></div></div>
      {/* Lista de Não Conformidades */}
      {isLoading ? (
        <div className="flex items-center justify-center gap-2 py-10 text-xs text-muted-foreground">
          <Loader2 className="h-5 w-5 animate-spin text-primary" />
          Carregando Não Conformidades...
        </div>
      ) : isError ? (
        <div className="rounded-2xl border border-rose-500/30 bg-rose-500/[0.04] p-6">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="flex items-start gap-3">
              <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-rose-600" />
              <div>
                <p className="text-sm font-extrabold text-foreground">Não foi possível carregar as Não Conformidades</p>
                <p className="mt-1 text-xs text-muted-foreground">{ncError?.message || 'Falha ao consultar os dados de Qualidade.'}</p>
              </div>
            </div>
            <Button type="button" variant="outline" size="sm" onClick={() => refetch()} className="rounded-xl gap-2">
              <RefreshCw className="h-4 w-4" />
              Tentar novamente
            </Button>
          </div>
        </div>
      ) : ncs.length === 0 ? (
        <div><div className="quality-nc-table-wrap"><table className="quality-nc-table" aria-label="Não conformidades e ações 5W2H"><thead><tr>{COLUMNS.map((label,index)=><th key={index}>{label}</th>)}</tr></thead></table></div><div className="quality-nc-empty"><Search /><strong>Nenhuma Não Conformidade encontrada para os filtros selecionados.</strong><p>Consulte outro período ou ajuste a busca e os filtros.</p>{(search || statusFilter !== 'all' || dispositionFilter !== 'all') && <Button size="sm" variant="outline" onClick={() => { setSearch(''); setStatusFilter('all'); setDispositionFilter('all'); resetPage(); }}>Limpar filtros da lista</Button>}</div></div>
      ) : (
        <div className="quality-nc-table-wrap"><table aria-label="Não conformidades e ações 5W2H" className="quality-nc-table"><thead><tr>{COLUMNS.map((label,index) => <th key={index}>{label}</th>)}</tr></thead><tbody>
          {ncs.map(nc => {
            const status = NC_STATUS_LABELS[nc.status] || { label: nc.status, color: '' };
            const disposition = NC_DISPOSITION_LABELS[nc.disposition];
            const severityBadge = SEVERITY[nc.severity] || ['Não definida','muted'];
            const expanded = expandedNcId === nc.id;
            return <Fragment key={nc.id}>
              <tr className="quality-nc-row" data-expanded={expanded}>
                <td><Button type="button" variant="ghost" size="icon" aria-expanded={expanded} aria-label={`${expanded ? 'Recolher' : 'Detalhes da'} NC ${nc.nc_code}`} onClick={() => setExpandedNcId(expanded ? null : nc.id)}>{expanded ? <ChevronUp /> : <ChevronDown />}</Button></td>
                <td><strong>{nc.nc_code}</strong><small>{new Date(nc.detected_at || nc.created_at).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' })}</small></td>
                <td><strong>{nc.defect_name}</strong><small>{nc.notes || `${nc.quantity || 1} unidade(s) · ${disposition?.label || 'Disposição não informada'}`}</small></td>
                <td><span className="quality-pill" data-tone={severityBadge[1]}><AlertTriangle />{severityBadge[0]}</span></td>
                <td><strong>{nc.lot_code || '—'}</strong><small>{nc.order_number ? `Pedido ${nc.order_number}` : 'Pedido não informado'}</small></td>
                <td><strong>{nc.cell_name || '—'}</strong><small>{nc.operator_name || 'Operador não informado'}</small></td>
                <td><Badge variant="outline" className={status.color}>{status.label}</Badge></td>
                <td>{userPermissions.manage_quality && nc.status !== 'closed' && nc.status !== 'cancelled' ? <Button variant="outline" size="sm" onClick={() => openAction(nc)}><Plus className="h-4 w-4" />Ação</Button> : <Button variant="outline" size="sm" onClick={() => setExpandedNcId(expanded ? null : nc.id)}>Ver</Button>}</td>
              </tr>
              {expanded && <tr className="quality-nc-expanded"><td colSpan={8}>
                <QualityActionPlan nc={nc} editable={userPermissions.manage_quality && !['closed', 'cancelled'].includes(nc.status)} onEdit={action => openAction(nc, action)} onAdd={() => openAction(nc)} />
                <div className="quality-nc-context-actions"><span>{nc.customer_name || ''}{disposition ? ` · ${disposition.label}` : ''}</span><div>
                  <Button type="button" asChild variant="outline" size="sm"><Link to={`/coleta?code=${encodeURIComponent(nc.piece_uid || nc.piece_code || nc.piece_id || nc.nc_code)}`}><Layers className="h-4 w-4" />Rastreabilidade</Link></Button>

                  {nc.status !== 'closed' && nc.status !== 'cancelled' && (userPermissions.close_quality_nonconformities ?? userPermissions.manage_quality) && <Button size="sm" onClick={() => handleCloseNc(nc)}><CheckCircle2 className="h-4 w-4" />Encerrar NC</Button>}
                </div></div>
              </td></tr>}
            </Fragment>;
          })}
        </tbody></table></div>
      )}
      {!isError && <div className="quality-pagination"><p>Mostrando {firstRow} a {Math.min(page * PAGE_SIZE + ncs.length, totalNcs)} de {totalNcs.toLocaleString('pt-BR')} registros</p><div><Button variant="outline" disabled={!page || isFetching} onClick={() => { setPage(value => value - 1); setExpandedNcId(null); }}>Anterior</Button><span>Página {page + 1} de {Math.max(1, Math.ceil(totalNcs / PAGE_SIZE))}</span><Button variant="outline" disabled={(page + 1) * PAGE_SIZE >= totalNcs || isFetching} onClick={() => { setPage(value => value + 1); setExpandedNcId(null); }}>Próxima</Button></div></div>}

      {allowed && <div className="quality-nc-export"><ExportReportMenu
        reportGroups={[{ id:'filtered-ncs',label:'Não conformidades da lista',description:'Todas as páginas, com os mesmos filtros exibidos.',getReport:prepareExport }]}
        disabled={invalidDates || isFetching || isError || !totalNcs || search.trim() !== deferredSearch}
        formatExporters={{ csv: prepared=>downloadFilteredNcExport(prepared,'csv'), xlsx: prepared=>downloadFilteredNcExport(prepared,'xlsx'), pdf: prepared=>downloadFilteredNcExport(prepared,'pdf') }}
      /></div>}
      {/* Modal 5W2H */}
      {actionModal && (
        <Dialog open={!!actionModal} onOpenChange={(open) => !open && !savingAction && setActionModal(null)}>
          <DialogContent className="leoflow-design-dialog max-h-[90dvh] overflow-y-auto sm:max-w-2xl rounded-xl p-6 bg-card border border-border/80 shadow-2xl">
            <DialogHeader>
              <DialogTitle className="text-base font-extrabold flex items-center gap-2 text-amber-600">
                <FileText className="w-5 h-5" />
                {actionForm.id ? 'Atualizar Plano de Ação 5W2H' : 'Criar Plano de Ação 5W2H'}
              </DialogTitle>
              <DialogDescription className="text-xs text-muted-foreground">
                Vincule um plano de ação para a Não Conformidade {actionModal.nc_code}.
              </DialogDescription>
            </DialogHeader>

            <form onSubmit={handleSaveAction} className="space-y-3 py-2 text-xs"><fieldset disabled={savingAction} className="space-y-3">
              <div className="space-y-1">
                <Label htmlFor="quality-action-action_type" className="font-bold text-muted-foreground">Tipo de Ação</Label>
                <select
                  id="quality-action-action_type"
                  value={actionForm.action_type}
                  onChange={(e) => setActionForm({ ...actionForm, action_type: e.target.value })}
                  className="w-full h-9 rounded-xl border border-input bg-background px-3 text-xs font-medium focus-visible:outline-none"
                >
                  <option value="containment">Contenção Imediata</option>
                  <option value="corrective">Ação Corretiva (Causa Raiz)</option>
                  <option value="preventive">Ação Preventiva</option>
                </select>
              </div>

              <div className="space-y-1">
                <Label htmlFor="quality-action-what" className="font-bold text-muted-foreground">O que será feito (What) *</Label>
                <Input
                  id="quality-action-what"
                  value={actionForm.what}
                  onChange={(e) => setActionForm({ ...actionForm, what: e.target.value })}
                  placeholder="Ex: Ajustar gabarito de furação da máquina CNC-02"
                  className="h-9 text-xs rounded-xl"
                  required
                />
              </div>

              <div className="space-y-1">
                <Label htmlFor="quality-action-why" className="font-bold text-muted-foreground">Por que será feito (Why)</Label>
                <Input
                  id="quality-action-why"
                  value={actionForm.why}
                  onChange={(e) => setActionForm({ ...actionForm, why: e.target.value })}
                  placeholder="Ex: Eliminar folga que causa deslocamento do furo"
                  className="h-9 text-xs rounded-xl"
                />
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div className="space-y-1">
                  <Label htmlFor="quality-action-who_owner_name" className="font-bold text-muted-foreground">Quem fará (Who)</Label>
                  <Input
                    id="quality-action-who_owner_name"
                  value={actionForm.who_owner_name}
                    onChange={(e) => setActionForm({ ...actionForm, who_owner_name: e.target.value })}
                    required placeholder="Nome do responsável"
                    className="h-9 text-xs rounded-xl"
                  />
                </div>

                <div className="space-y-1">
                  <Label htmlFor="quality-action-when_deadline" className="font-bold text-muted-foreground">Prazo (When)</Label>
                  <Input
                    type="date" required
                    id="quality-action-when_deadline"
                  value={actionForm.when_deadline}
                    onChange={(e) => setActionForm({ ...actionForm, when_deadline: e.target.value })}
                    className="h-9 text-xs rounded-xl"
                  />
                </div>
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                <div className="space-y-1"><Label htmlFor="quality-action-where">Onde (Where)</Label><Input id="quality-action-where" value={actionForm.where_location || ''} maxLength={200} onChange={e => setActionForm({ ...actionForm, where_location: e.target.value })} placeholder="Célula, máquina ou local" /></div>
                <div className="space-y-1"><Label htmlFor="quality-action-cost">Quanto (How much)</Label><Input id="quality-action-cost" type="number" min="0" step="0.01" value={actionForm.how_much ?? ''} onChange={e => setActionForm({ ...actionForm, how_much: e.target.value })} placeholder="Custo estimado" /></div>
              </div>
              <div className="space-y-1">
                <Label htmlFor="quality-action-how" className="font-bold text-muted-foreground">Como será feito (How)</Label>
                <Textarea
                  id="quality-action-how"
                  value={actionForm.how}
                  onChange={(e) => setActionForm({ ...actionForm, how: e.target.value })}
                  placeholder="Passo a passo da implementação..."
                  rows={2}
                  className="text-xs rounded-xl resize-none"
                />
              </div>

              <div className="space-y-2">
                <h3 className="border-t pt-3 text-sm font-bold">Acompanhamento</h3>
                <Label>Status da ação</Label>
                <select aria-label="Status da ação" className="w-full h-9 rounded-xl border bg-background px-3" value={actionForm.status || 'pending'} onChange={e => setActionForm({ ...actionForm, status: e.target.value })}>
                  <option value="pending">Pendente</option><option value="in_progress">Em execução</option><option value="completed">Concluída</option><option value="verified">Verificada</option><option value="cancelled">Cancelada</option>
                </select>
                <Label htmlFor="quality-action-evidence">Link da evidência (opcional)</Label>
                <Input id="quality-action-evidence" type="url" pattern="https?://.*" value={actionForm.evidence_url || ''} onChange={e => setActionForm({ ...actionForm, evidence_url: e.target.value })} placeholder="https://…" />
                <Label>Evidência, resultado e avaliação de eficácia</Label>
                <Textarea aria-label="Evidência e resultado" value={actionForm.result_notes || ''} onChange={e => setActionForm({ ...actionForm, result_notes: e.target.value })} required={['completed', 'verified', 'cancelled'].includes(actionForm.status)} />
                <label className="flex gap-2 items-center"><input type="checkbox" checked={actionForm.efficacy_verified === true} onChange={e => setActionForm({ ...actionForm, efficacy_verified: e.target.checked })} /> Eficácia verificada após execução</label>
              </div>
              <DialogFooter className="gap-2 sm:gap-0 pt-2">
                <Button
                  type="button"
                  variant="ghost"
                  onClick={() => setActionModal(null)}
                  className="text-xs font-semibold rounded-xl"
                >
                  Cancelar
                </Button>
                <Button
                  type="submit"
                  className="text-xs font-bold bg-amber-600 hover:bg-amber-700 text-white rounded-xl"
                >
                  {savingAction ? 'Salvando...' : 'Salvar Plano de Ação'}
                </Button>
              </DialogFooter></fieldset>
            </form>
          </DialogContent>
        </Dialog>
      )}
    </div>
  );
}
