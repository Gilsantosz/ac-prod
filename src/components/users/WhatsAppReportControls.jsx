import { unitTotalLabel } from '@/lib/flowTotals';
import { useEffect, useRef, useState } from 'react';
import { Copy, Send, RefreshCw, FileText, UserPlus, Users, Clock3, CheckCircle2, Info, CalendarClock } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useCells } from '@/hooks/useCells';
import { useReportContacts, useReportGroupMembers } from '@/hooks/useReportContacts';
import { useWhatsAppReports } from '@/hooks/useWhatsAppReports';
import { useWhatsAppSchedules } from '@/hooks/useWhatsAppSchedules';
import { whatsappScheduleAction } from '@/lib/whatsappSchedules';
import { reportRecipients, normalizeReportPhone } from '@/lib/reportAudience';
import { telegramReportAction } from '@/lib/telegramReports';
import { whatsappReportAction, whatsappStateLabels, whatsappDeliveryLabels, whatsappReportTypes, isRealtimeReportType } from '@/lib/whatsappReports';
import ReportChannelIcon from './ReportChannelIcon';
import WhatsAppContactDialog from './WhatsAppContactDialog';
import WhatsAppScheduleForm, { newWhatsAppSchedule, formatScheduledTime, scheduleFrequencyText } from './WhatsAppScheduleForm';
import WhatsAppScheduleList from './WhatsAppScheduleList';
import { AlertDialog, AlertDialogContent, AlertDialogHeader, AlertDialogTitle, AlertDialogDescription, AlertDialogFooter, AlertDialogCancel, AlertDialogAction } from '@/components/ui/alert-dialog';
import '@/styles/whatsapp-schedules.css';

const today = () => new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/Sao_Paulo' }).format(new Date());
const shifts = ['1º Turno', '2º Turno', '3º Turno'];
const recipientKey = person => `${person.kind === 'contact' ? 'contact' : 'profile'}:${person.id}`;

export default function WhatsAppReportControls({ onManageContacts, onManageGroups, initialGroup, workspace = false, channelSelector }) {
  const state = useReportContacts();
  const { activeCells } = useCells();
  const groups = state.data?.groups || [];
  const members = useReportGroupMembers(groups);
  const gateway = useWhatsAppReports({ enabled: Boolean(state.data) });
  const scheduleState = useWhatsAppSchedules({ enabled: Boolean(state.data) });
  const [mode, setMode] = useState('now');
  const [scheduleDraft, setScheduleDraft] = useState(newWhatsAppSchedule);
  const [scheduleBusy, setScheduleBusy] = useState(false);
  const [scheduleError, setScheduleError] = useState('');
  const [scheduleListError, setScheduleListError] = useState('');
  const [savedSchedule, setSavedSchedule] = useState(null);
  const [deletingSchedule, setDeletingSchedule] = useState(null);
  const scheduleOperation = useRef(false);
  const scheduleScope = useRef(scheduleState.scopeKey);
  scheduleScope.current = scheduleState.scopeKey;
  const scheduleMounted = useRef(true);
  const configRef = useRef(null);
  const configErrorRef = useRef(null);
  const previewErrorRef = useRef(null);
  const [date, setDate] = useState(today);
  const [reportTypes, setReportTypes] = useState(['daily_production']);
  const [includeGoals, setIncludeGoals] = useState(false);
  const [contactDialog, setContactDialog] = useState(false);
  const [allHistory, setAllHistory] = useState(false);
  const [recipientId, setRecipientId] = useState(initialGroup?.id ? `group:${initialGroup.id}` : '');
  const [shift, setShift] = useState('all');
  const [previews, setPreviews] = useState([]);
  const [previewIndex, setPreviewIndex] = useState(0);
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState('');
  const [errorTarget, setErrorTarget] = useState('config');
  const [qrImage, setQrImage] = useState('');
  const people = reportRecipients(state.data);
  const groupId = recipientId.startsWith('group:') ? recipientId.slice(6) : null;
  const groupMembers = (members.data || []).filter(member => member.group_id === groupId);
  const selected = groupId ? [...new Set(groupMembers.map(member => member.contact_id ? `contact:${member.contact_id}` : member.profile_id ? `profile:${member.profile_id}` : 'unsupported'))].map(key => people.find(person => recipientKey(person) === key)) : [people.find(person => recipientKey(person) === recipientId)].filter(Boolean);
  const ready = gateway.data?.state === 'connected' && !gateway.error;
  const preview = previews[previewIndex];
  // "Enviar agora" handles the regular reports; alerts and tracking are scheduled.
  const activeTypes = mode === 'now' ? reportTypes.filter(value => !isRealtimeReportType(value)) : reportTypes;
  const reportType = preview?.reportType || activeTypes[0] || 'daily_production';
  const typeLabel = value => whatsappReportTypes.find(item => item.value === value)?.label || 'Relatório';
  // Andamento dos lotes e acompanhamento percorrem o roteiro inteiro: sempre todas as células do setor.
  const FULL_SCOPE = ['lot_progress', 'item_tracking'];
  // O banco guarda alguns nomes com espaço extra (ex.: "Furação "): envia o nome original.
  const sourceCell = name => activeCells.find(cell => cell.name === name)?.sourceName || name;
  const cleanCell = name => String(name || '').trim().replace(/\s+/g, ' ');
  const previewSummary = reportType === 'production_goals' ? preview?.previewSummary : null;
  const currentLots = reportType === 'lot_progress';
  const needsDate = activeTypes.some(value => value !== 'lot_progress');
  const type = whatsappReportTypes.find(item => item.value === reportType);
  const history = gateway.data?.reports || [];
  const shownHistory = allHistory ? history : history.slice(0, 3);
  const reportDate = date ? new Date(date + 'T12:00:00').toLocaleDateString('pt-BR') : 'Escolha a data';
  const number = value => value == null ? '—' : new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 2 }).format(value);
  const percent = value => value == null ? '—' : number(value) + '%';
  const locked = busy || scheduleBusy;
  const paused = selected.filter(person => person?.report_phone && person.report_delivery_enabled !== true);
  const availableCells = [...new Set(selected.filter(Boolean).flatMap(person => person.managed_cells?.length ? activeCells.filter(cell => person.managed_cells.includes(cell.name)).map(cell => cell.name) : person.cell ? activeCells.filter(cell => cell.name === person.cell).map(cell => cell.name) : activeCells.map(cell => cell.name)))];
  const scheduleCells = scheduleDraft.cells ?? availableCells;
  const recipientName = recipient => recipient?.kind === 'group' ? groups.find(group => group.id === recipient.id)?.name || 'Grupo indisponível' : people.find(person => recipientKey(person) === `${recipient?.kind}:${recipient?.id}`)?.name || 'Contato indisponível';
  const scheduleRecipient = { kind: recipientId.split(':')[0], id: recipientId.split(':')[1] };

  useEffect(() => {
    scheduleMounted.current = true;
    return () => { scheduleMounted.current = false; };
  }, []);
  useEffect(() => {
    setScheduleDraft(newWhatsAppSchedule()); setSavedSchedule(null); setScheduleError(''); setScheduleListError(''); setDeletingSchedule(null);
    setPreviews([]); setSent(false); setError(''); setIncludeGoals(false);
    setRecipientId(initialGroup?.id ? `group:${initialGroup.id}` : '');
  }, [scheduleState.scopeKey, initialGroup?.id]);
  useEffect(() => {
    if (error && errorTarget === 'preview') previewErrorRef.current?.focus();
    if (error && errorTarget === 'config') configErrorRef.current?.focus();
  }, [error, errorTarget]);

  useEffect(() => {
    let active = true;
    setQrImage('');
    if (gateway.data?.canConfigure && gateway.data?.qr) {
      import('qrcode').then(module => (module.default || module).toDataURL(gateway.data.qr, { width: 280, margin: 3 })).then(value => { if (active) setQrImage(value); }).catch(() => { if (active) { setErrorTarget('connection'); setError('Não foi possível mostrar o QR Code. Atualize a conexão.'); } });
    }
    return () => { active = false; };
  }, [gateway.data?.qr, gateway.data?.canConfigure]);

  const change = (setter, value) => { setter(value); setPreviews([]); setPreviewIndex(0); setSent(false); setError(''); setSavedSchedule(null); setScheduleError(''); };
  const changeRecipient = value => { change(setRecipientId, value); setScheduleDraft(current => ({ ...current, cells: null })); };
  const resetSchedule = () => { setScheduleDraft(newWhatsAppSchedule()); setSavedSchedule(null); setScheduleError(''); };
  const selection = (person, reportType) => ({
    date: reportType === 'lot_progress' ? today() : date, reportType, shifts: reportType === 'lot_progress' || shift === 'all' ? shifts : [shift],
    ...(reportType === 'daily_production' ? { includeGoals } : {}),
    cells: person.managed_cells?.length ? activeCells.filter(cell => person.managed_cells.includes(cell.name)).map(cell => cell.name) : person.cell ? [person.cell] : activeCells.map(cell => cell.name),
    ...(person.kind === 'contact' ? { contactId: person.id } : { profileId: person.id }),
  });

  async function enableDelivery() {
    setBusy(true); setErrorTarget('config'); setError('');
    try {
      for (const person of paused) {
        const phone = normalizeReportPhone(person.report_phone);
        if (person.kind === 'contact') await telegramReportAction({ action: 'save_external_contact', contactId: person.id, name: person.name, phone, email: person.report_email || '', cells: person.managed_cells || [], enabled: true });
        else await telegramReportAction({ action: 'save_contact', profileId: person.id, phone, email: person.report_email || '', enabled: true });
      }
      const refreshed = await state.refetch();
      if (refreshed?.error) throw refreshed.error;
      setPreviews([]); setSent(false);
      toast.success(paused.length === 1 ? 'Recebimento ativado.' : 'Recebimento ativado para os contatos selecionados.');
    } catch (cause) { setError(cause.message || 'Não foi possível ativar o recebimento.'); }
    finally { setBusy(false); }
  }

  async function generate() {
    setBusy(true); setErrorTarget('config'); setError(''); setPreviews([]); setSent(false); setPreviewIndex(0);
    try {
      if (gateway.error) throw new Error('Não foi possível consultar a conexão do WhatsApp. Atualize a conexão e tente gerar a prévia novamente.');
      if (!selected.length || selected.some(person => !person?.report_phone)) throw new Error('Todos os membros precisam estar cadastrados como contatos com telefone neste setor.');
      if (selected.length > 50) throw new Error('Divida a distribuição em grupos de até 50 contatos.');
      if (groupId && (!ready || selected.some(person => person.report_delivery_enabled !== true))) throw new Error('Conecte o WhatsApp e habilite o recebimento de todos os contatos do grupo.');
      if (!activeTypes.length) throw new Error('Escolha ao menos um tipo de relatório para enviar agora. Alertas e acompanhamento ficam em Agendar envio.');
      if (selected.length * activeTypes.length > 50) throw new Error('Reduza os contatos ou os tipos de relatório: o limite é de 50 mensagens por envio.');
      const result = [];
      for (const reportType of activeTypes) for (const person of selected) {
        const filters = selection(person, reportType);
        if (!filters.cells.length) throw new Error('O contato não tem células disponíveis para este relatório.');
        const prepared = ready && person.report_delivery_enabled === true
          ? await whatsappReportAction('prepare', { ...filters, requestId: crypto.randomUUID() })
          : await telegramReportAction({ action: 'preview_message', ...filters });
        result.push({ ...prepared, reportType, name: person.name, phone: normalizeReportPhone(person.report_phone) });
      }
      setPreviews(result);
    } catch (cause) { setError(cause.message); }
    finally { setBusy(false); }
  }

  async function send() {
    setBusy(true); setErrorTarget('preview'); setError('');
    try {
      let uncertain = false;
      for (const item of previews.filter(item => item.hasProduction && item.id)) {
        const result = await whatsappReportAction('send', { id: item.id, confirmed: true });
        uncertain ||= result.state === 'unknown';
      }
      setSent(true);
      if (uncertain) setError('Há um envio com resultado incerto. Confira o recebimento no WhatsApp; essa mensagem não será repetida automaticamente.');
      else toast.success('Relatórios aceitos para envio individual. Acompanhe o histórico.');
      await gateway.refetch();
    } catch (cause) { setError(cause.message); await gateway.refetch(); }
    finally { setBusy(false); }
  }

  async function connection(action) {
    setBusy(true); setErrorTarget('connection'); setError('');
    try { await whatsappReportAction(action); await gateway.refetch(); }
    catch (cause) { setError(cause.message); }
    finally { setBusy(false); }
  }

  async function mutateSchedule(action, body, after) {
    if (scheduleOperation.current) return;
    const scope = scheduleScope.current;
    const current = () => scheduleMounted.current && scope === scheduleScope.current;
    scheduleOperation.current = true; setScheduleBusy(true); setScheduleError(''); setScheduleListError('');
    try {
      const result = await whatsappScheduleAction(action, body);
      if (!current()) return;
      if (action !== 'delete' && !result.schedule?.id) throw new Error('O servidor não confirmou o agendamento. Atualize a lista antes de tentar novamente.');
      after?.(result);
      const refreshed = await scheduleState.refetch();
      if (current() && refreshed.error) setScheduleListError('A alteração foi salva, mas a lista não foi atualizada. Clique em Atualizar agendamentos.');
    } catch (cause) {
      if (current()) {
        if (action === 'save') setScheduleError(cause.message);
        else setScheduleListError(cause.message);
      }
    } finally {
      scheduleOperation.current = false;
      if (scheduleMounted.current) setScheduleBusy(false);
    }
  }

  function scheduleFor(reportType) {
    const realtime = isRealtimeReportType(reportType);
    const label = typeLabel(reportType);
    const keep = scheduleDraft.id && scheduleDraft.reportType === reportType;
    const lots = reportType === 'lot_progress';
    return {
      ...(keep ? { id: scheduleDraft.id, version: scheduleDraft.version } : {}),
      name: (reportTypes.length > 1 ? `${scheduleDraft.name.trim()} · ${label}` : scheduleDraft.name.trim()).slice(0, 120),
      recipient: scheduleRecipient, cells: (FULL_SCOPE.includes(reportType) ? activeCells.map(cell => cell.name) : scheduleCells).map(sourceCell), reportType,
      shifts: realtime || lots ? shifts : scheduleDraft.shifts,
      ...(reportType === 'daily_production' ? { includeGoals: scheduleDraft.includeGoals === true } : {}),
      ...(realtime ? { frequency: 'every_15_minutes', timeLocal: '00:00', dateMode: 'current_day' } : {
        frequency: scheduleDraft.frequency, timeLocal: scheduleDraft.timeLocal,
        ...(scheduleDraft.frequency === 'once' ? { runDate: scheduleDraft.runDate } : {}),
        ...(scheduleDraft.frequency === 'weekly' ? { daysOfWeek: [...scheduleDraft.daysOfWeek].sort((a, b) => a - b) } : {}),
        dateMode: lots ? 'current_day' : scheduleDraft.dateMode }),
      ...(reportType === 'system_alerts' ? { alertSeverities: scheduleDraft.alertSeverities, alertTypes: scheduleDraft.alertTypes } : {}),
      ...(reportType === 'item_tracking' ? { tracking: scheduleDraft.tracking } : {}),
      enabled: scheduleDraft.enabled,
    };
  }

  async function saveSchedule() {
    setScheduleError('');
    const regular = reportTypes.filter(value => !isRealtimeReportType(value));
    if (!reportTypes.length) return setScheduleError('Escolha ao menos um tipo de relatório.');
    if (!selected.length || selected.some(person => !person?.report_phone || person.report_delivery_enabled !== true)) return setScheduleError('Selecione contatos com telefone e recebimento habilitado neste setor.');
    if (selected.length > 50) return setScheduleError('Divida a distribuição em grupos de até 50 contatos.');
    if (!scheduleDraft.name.trim() || !scheduleCells.length || scheduleCells.some(cell => !availableCells.includes(cell))) return setScheduleError('Confira o nome e as células autorizadas do agendamento.');
    const missingCells = activeCells.map(cell => cell.name).filter(cell => !availableCells.includes(cell));
    if (reportTypes.some(value => FULL_SCOPE.includes(value)) && missingCells.length) return setScheduleError(`Andamento dos lotes e acompanhamento percorrem todas as células do setor. O destinatário não recebe: ${missingCells.join(', ')}. Libere essas células no cadastro dele ou escolha outro destinatário.`);
    if (regular.length && (!scheduleDraft.timeLocal || regular.some(value => value !== 'lot_progress') && !scheduleDraft.shifts.length)) return setScheduleError('Confira o horário e os turnos do agendamento.');
    if (regular.length && scheduleDraft.frequency === 'weekly' && !scheduleDraft.daysOfWeek.length) return setScheduleError('Selecione ao menos um dia da semana.');
    if (regular.length && scheduleDraft.frequency === 'once' && !scheduleDraft.runDate) return setScheduleError('Informe a data do envio.');
    if (reportTypes.includes('system_alerts') && (!scheduleDraft.alertTypes.length || !scheduleDraft.alertSeverities.length)) return setScheduleError('Escolha ao menos um tipo de alerta e uma severidade.');
    if (reportTypes.includes('item_tracking') && !scheduleDraft.tracking) return setScheduleError('Busque e escolha o lote, pedido ou peça a acompanhar.');
    if (scheduleOperation.current) return;
    const scope = scheduleScope.current;
    const current = () => scheduleMounted.current && scope === scheduleScope.current;
    scheduleOperation.current = true; setScheduleBusy(true); setScheduleListError('');
    const saved = [];
    try {
      // One schedule per report type: each keeps its own frequency and history.
      for (const reportType of reportTypes) {
        const result = await whatsappScheduleAction('save', { schedule: scheduleFor(reportType) });
        if (!current()) return;
        if (!result.schedule?.id) throw new Error('O servidor não confirmou o agendamento. Atualize a lista antes de tentar novamente.');
        saved.push(result.schedule);
      }
      setScheduleDraft({ ...newWhatsAppSchedule(), ...saved[0], name: scheduleDraft.name.trim() });
      setSavedSchedule(saved.length === 1 ? saved[0] : { ...saved[0], count: saved.length });
    } catch (cause) {
      if (current()) setScheduleError(saved.length ? `${saved.length} de ${reportTypes.length} agendamentos foram salvos. ${cause.message}` : cause.message);
    } finally {
      scheduleOperation.current = false;
      if (scheduleMounted.current) setScheduleBusy(false);
      if (current()) { const refreshed = await scheduleState.refetch(); if (current() && refreshed?.error) setScheduleListError('A alteração foi salva, mas a lista não foi atualizada. Clique em Atualizar agendamentos.'); }
    }
  }

  function editSchedule(schedule) {
    setMode('schedule'); setScheduleDraft({ ...newWhatsAppSchedule(), ...schedule, cells: Array.isArray(schedule.cells) ? schedule.cells.map(cleanCell) : null, timeLocal: schedule.timeLocal.slice(0, 5) });
    setRecipientId(`${schedule.recipient.kind}:${schedule.recipient.id}`); setReportTypes([schedule.reportType]);
    setSavedSchedule(null); setScheduleError(''); setPreviews([]); setError(''); setSent(false);
    configRef.current?.scrollIntoView?.({ behavior: 'smooth', block: 'start' });
  }

  return <>
    <div className={workspace ? 'reference-report-workspace reference-report-whatsapp' : 'reference-report-whatsapp space-y-4'}>
      <section ref={configRef} className="reference-report-config reference-surface report-whatsapp-config" aria-label="Configuração do envio WhatsApp">
        {channelSelector}
        <div className="report-config-body">
          <h3>Configuração do envio (WhatsApp)</h3>
          <div className="report-send-mode" role="group" aria-label="Quando enviar pelo WhatsApp"><Button type="button" variant="ghost" aria-pressed={mode === 'now'} disabled={locked} onClick={() => change(setMode, 'now')}><Send aria-hidden="true"/>Enviar agora</Button><Button type="button" variant="ghost" aria-pressed={mode === 'schedule'} disabled={locked} onClick={() => change(setMode, 'schedule')}><CalendarClock aria-hidden="true"/>Agendar envio</Button></div>
          <label className="report-field">Destinatário
            <span className="report-field-control"><Users aria-hidden="true"/><select aria-label="Contato do WhatsApp" value={recipientId} disabled={locked} onChange={event => changeRecipient(event.target.value)}><option value="">Selecione o contato ou grupo</option><optgroup label="Contatos">{people.filter(person => person.report_phone).map(person => <option key={recipientKey(person)} value={recipientKey(person)}>{person.name}{person.report_delivery_enabled === true ? '' : ' (recebimento pausado)'}</option>)}</optgroup>{groups.length > 0 && <optgroup label="Grupos internos">{groups.map(group => <option key={group.id} value={'group:' + group.id} disabled={!members.data || Boolean(members.error)}>{group.name}</option>)}</optgroup>}</select></span>
          </label>
          <div className="report-contact-actions">
            <Button variant="outline" size="sm" disabled={locked} onClick={() => setContactDialog(true)}><UserPlus aria-hidden="true"/>Cadastrar telefone</Button>
            {onManageContacts && <Button variant="ghost" size="sm" onClick={onManageContacts}>Gerenciar contatos</Button>}
            {onManageGroups && <Button variant="ghost" size="sm" onClick={onManageGroups}>Gerenciar grupos</Button>}
          </div>
          {paused.length > 0 && <div role="status" className="report-paused-notice rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-sm">
            <p>{paused.length === 1 ? `O recebimento de ${paused[0].name} está pausado` : `${paused.length} contatos estão com o recebimento pausado`}. Isso acontece ao restaurar um contato excluído ou ao desmarcar “Receber relatórios”.</p>
            <Button type="button" size="sm" className="mt-2" disabled={locked} onClick={enableDelivery}><CheckCircle2 aria-hidden="true"/>{paused.length === 1 ? 'Ativar recebimento' : 'Ativar recebimento de todos'}</Button>
          </div>}
          <fieldset className="report-schedule-options report-type-options"><legend>Tipos de relatório</legend>
            {whatsappReportTypes.map(item => {
              const scheduleOnly = item.realtime && mode === 'now';
              return <label key={item.value} title={item.description}><input type="checkbox" aria-label={'Tipo de relatório: ' + item.label} checked={reportTypes.includes(item.value)} disabled={locked}
                onChange={() => { change(setReportTypes, reportTypes.includes(item.value) ? reportTypes.filter(value => value !== item.value) : [...reportTypes, item.value]); setScheduleDraft(current => ({ ...current, id: undefined, version: undefined })); if (item.realtime && !reportTypes.includes(item.value)) setMode('schedule'); }}/>
                <span>{item.label}{scheduleOnly ? ' · só agendamento' : ''}<small className="report-field-help">{item.description}</small></span></label>;
            })}
          </fieldset>
          {mode === 'now' && activeTypes.includes('daily_production') && <label className="report-goals-option"><input type="checkbox" checked={includeGoals} disabled={locked} onChange={event => change(setIncludeGoals, event.target.checked)}/>Incluir metas na mensagem</label>}
          {mode === 'now' && needsDate && <div className="report-date-fields">
            <label className="report-field">Data produtiva<Input type="date" aria-label="Data produtiva do WhatsApp" value={date} disabled={busy} onChange={event => change(setDate, event.target.value)} /></label>
            <label className="report-field">Turno<select aria-label="Turno do WhatsApp" value={shift} disabled={busy} onChange={event => change(setShift, event.target.value)}><option value="all">Dia consolidado</option>{shifts.map(value => <option key={value}>{value}</option>)}</select></label>
          </div>}
          <div className="report-scope-note"><Info aria-hidden="true"/><p>{groupId ? 'Cada integrante recebe uma mensagem individual, com as células permitidas para ele.' : 'O relatório inclui somente as células autorizadas para este destinatário.'}</p></div>
          {state.error && <p role="alert" className="report-inline-error">{state.error.message}</p>}
          {mode === 'now' ? <>
            {error && errorTarget === 'config' && <p ref={configErrorRef} tabIndex={-1} role="alert" className="report-inline-error">{error}</p>}
            <Button className="report-primary-action" disabled={locked || !selected.length || !activeTypes.length || needsDate && !date} onClick={generate}><FileText aria-hidden="true"/>{busy ? 'Processando…' : 'Conferir relatório'}</Button>
          </> : <WhatsAppScheduleForm draft={scheduleDraft} onChange={draft => { setScheduleDraft(draft); setSavedSchedule(null); setScheduleError(''); }} availableCells={availableCells} reportTypes={reportTypes} fullScopeOnly={reportTypes.length > 0 && reportTypes.every(value => FULL_SCOPE.includes(value))} disabled={locked} canSave={Boolean(selected.length && !state.error && (!groupId || members.data && !members.error))} error={scheduleError} onSave={saveSchedule} onCancel={resetSchedule}/>}
        </div>
      </section>

      <section className="reference-report-preview reference-surface report-whatsapp-preview" aria-label="Prévia do relatório WhatsApp">
        {mode === 'schedule' ? <>
          <div className="report-panel-heading"><h3>Resumo do agendamento</h3></div>
          <div className="report-schedule-summary"><CalendarClock aria-hidden="true"/><h4>{scheduleDraft.name || 'Defina seu envio automático'}</h4><dl><dt>Destinatário</dt><dd>{recipientId ? recipientName(scheduleRecipient) : 'Escolha um contato ou grupo'}</dd><dt>{reportTypes.length > 1 ? 'Relatórios' : 'Relatório'}</dt><dd>{reportTypes.map(typeLabel).join(', ') || 'Escolha ao menos um tipo'}</dd>{reportType === 'daily_production' && <><dt>Metas</dt><dd>{scheduleDraft.includeGoals ? 'Incluídas na mensagem' : 'Sem metas na mensagem'}</dd></>}<dt>Quando</dt><dd>{[reportTypes.some(value => !isRealtimeReportType(value)) && `${scheduleFrequencyText(scheduleDraft)} às ${scheduleDraft.timeLocal || '—'} (Brasília)`, reportTypes.some(isRealtimeReportType) && 'Alertas e acompanhamento: a cada 15 minutos, quando houver novidade'].filter(Boolean).join(' · ')}</dd>{reportTypes.includes('item_tracking') && <><dt>Acompanhando</dt><dd>{scheduleDraft.tracking?.label || 'Escolha o lote, pedido ou peça'}</dd></>}<dt>Referência</dt><dd>{currentLots ? 'Posição atual dos lotes em cada execução' : scheduleDraft.dateMode === 'previous_day' ? 'Dia anterior à execução' : 'Mesmo dia da execução'}</dd>{!currentLots && <><dt>Turnos</dt><dd>{scheduleDraft.shifts.join(', ') || 'Escolha ao menos um turno'}</dd></>}<dt>Células</dt><dd>{scheduleCells.join(', ') || 'Escolha células autorizadas'}</dd></dl><p>O relatório será gerado com os dados disponíveis no momento do envio. Sem conteúdo válido para este tipo de relatório, nenhuma mensagem será enviada.</p>{!ready && <p className="report-empty-note">O WhatsApp precisa estar conectado no horário programado.</p>}</div>
          {savedSchedule && <div role="status" className="report-schedule-saved"><CheckCircle2 aria-hidden="true"/><div><strong>{savedSchedule.count > 1 ? `${savedSchedule.count} agendamentos salvos` : 'Agendamento salvo'}{savedSchedule.enabled ? (savedSchedule.count > 1 ? ' e ativos' : ' e ativo') : (savedSchedule.count > 1 ? ' e pausados' : ' e pausado')}.</strong><p>Próximo envio: {formatScheduledTime(savedSchedule.nextRunAt)} · Brasília</p></div></div>}
        </> : <>
        <div className="report-panel-heading"><h3>Prévia do relatório</h3>{preview && <span className="report-count">{previews.length} {previews.length === 1 ? 'contato' : 'contatos'}</span>}</div>
        {previews.length > 1 && <label className="report-field">Conferir destinatário<select aria-label="Prévia por destinatário" value={previewIndex} onChange={event => setPreviewIndex(Number(event.target.value))}>{previews.map((item, index) => <option key={item.id || index} value={index}>{activeTypes.length > 1 ? item.name + ' · ' + typeLabel(item.reportType) : item.name}</option>)}</select></label>}
        <div className="report-document">
          <div className="report-document-heading"><strong className="report-document-brand">LeoFlow</strong><div><h4>{previewSummary?.title || type.label}</h4><p>{currentLots ? 'Posição atual na consulta' : shift === 'all' ? 'Produção · Diário' : 'Produção · ' + shift}</p>{!currentLots && <p>{reportDate}</p>}</div></div>
          {preview ? <>
            <p className="report-document-recipient">Destinatário: <strong>{preview.name}</strong></p>
            {previewSummary ? <>
              <div className="report-preview-table-wrap"><table className="report-preview-table"><caption className="sr-only">Produção e metas autorizadas para {preview.name}</caption><thead><tr><th scope="col">Célula</th><th scope="col">Produzido</th><th scope="col">Meta</th><th scope="col">Atingimento</th></tr></thead><tbody>{previewSummary.rows.map(row => <tr key={row.cell + ':' + row.metricUnit}><th scope="row">{row.cell}<small>{row.unitLabel}</small></th><td>{number(row.produced)}</td><td>{number(row.target)}</td><td>{percent(row.attainment)}</td></tr>)}</tbody></table></div>
              {previewSummary.totalsByUnit.map(total => <div className="report-preview-totals" key={total.metricUnit}><div><span>Total · {unitTotalLabel(total)}</span><strong>{number(total.produced)}</strong></div><div><span>Meta</span><strong>{number(total.target)}</strong></div><div><span>Atingimento</span><strong>{percent(total.attainment)}</strong></div></div>)}
              <details className="report-message-detail"><summary>Conferir mensagem completa</summary><pre className="report-message-text">{preview.text}</pre></details>
            </> : <pre className="report-message-text">{preview.text}</pre>}
            {!preview.hasProduction && <p role="status" className="report-empty-note">{preview.emptyReason || (currentLots ? 'Nenhum lote com andamento disponível nas células autorizadas.' : reportType === 'production_alerts' ? 'Nenhum alerta produtivo encontrado neste recorte. Escolha outra data ou confira os apontamentos.' : `Nenhuma quantidade positiva de produção foi registrada em ${reportDate} para este destinatário e turno. Escolha outra data produtiva ou confira os apontamentos.`)} Nenhuma mensagem foi enviada.</p>}
          </> : <div className="report-document-placeholder"><span><FileText aria-hidden="true"/></span><h4>Confira antes de enviar</h4><p>{currentLots ? 'Escolha o destinatário para consultar a posição atual dos lotes. Depois, clique em ' : 'Escolha o destinatário, o tipo de relatório e a data. Depois, clique em '}<strong>Conferir relatório</strong>.</p><small>A prévia mostra os dados reais permitidos para cada contato.</small></div>}
        </div>
        {error && errorTarget === 'preview' && <p ref={previewErrorRef} tabIndex={-1} role="alert" className="report-inline-error report-send-error">{error}</p>}
        {preview && <div className="report-preview-actions">
          {previews.some(item => item.id && item.hasProduction) && <Button className="report-primary-action" disabled={busy || sent || !ready} onClick={send}><Send aria-hidden="true"/>{sent ? 'Envio solicitado' : previews.length > 1 ? (activeTypes.length > 1 ? 'Enviar ' + previews.filter(item => item.hasProduction).length + ' mensagens' : 'Enviar para ' + previews.filter(item => item.hasProduction).length + ' contatos') : 'Enviar pelo LeoFlow'}</Button>}
          <Button variant="outline" onClick={async () => { try { await navigator.clipboard.writeText(preview.text); toast.success('Relatório copiado.'); } catch { toast.error('Não foi possível copiar. Selecione o texto do relatório.'); } }}><Copy aria-hidden="true"/>Copiar relatório</Button>
          {previews.length === 1 && preview.hasProduction && !preview.id && <a className="report-manual-share" href={'https://wa.me/' + preview.phone.replace(/\D/g, '') + '?text=' + encodeURIComponent(preview.text)} target="_blank" rel="noreferrer">Abrir WhatsApp para conferir</a>}
          {!previews.some(item => item.hasProduction) && <Button className="report-primary-action" disabled>{currentLots || reportType === 'production_alerts' ? 'Nenhum conteúdo para enviar' : 'Nenhuma produção para enviar'}</Button>}
          {preview.id && !ready && <p className="report-empty-note">A conexão não está disponível. Atualize a conexão antes de confirmar o envio.</p>}
          {preview.hasProduction && !preview.id && <p className="report-field-help">Para enviar pelo LeoFlow, conecte o WhatsApp e habilite o recebimento do contato. Você pode conferir a mensagem no aplicativo.</p>}
          {preview.id && !sent && <p className="report-field-help">A prévia vale por 15 minutos. Confirme o conteúdo para enviar aos contatos selecionados.</p>}
          {sent && <p className="report-submitted"><CheckCircle2 aria-hidden="true"/>Envio solicitado. Acompanhe o resultado ao lado.</p>}
        </div>}
        </>}
      </section>

      <aside className="reference-report-active report-whatsapp-sidebar" aria-label="Conexão e envios do WhatsApp">
        <WhatsAppScheduleList state={scheduleState} recipientName={recipientName} busy={locked} error={scheduleListError} onEdit={editSchedule} onToggle={schedule => mutateSchedule('toggle', { id: schedule.id, version: schedule.version, enabled: !schedule.enabled }, result => { if (scheduleDraft.id === result.schedule.id) setScheduleDraft(current => ({ ...current, version: result.schedule.version, enabled: result.schedule.enabled })); setSavedSchedule(null); })} onDelete={schedule => { setScheduleListError(''); setDeletingSchedule(schedule); }}/>
        <section className="reference-surface report-whatsapp-history">
          <div className="report-panel-heading"><h3>Seus envios</h3><span className="report-count" aria-label={history.length + ' envios no histórico'}>{history.length}</span>{history.length > 3 && <Button variant="outline" size="sm" onClick={() => setAllHistory(value => !value)}>{allHistory ? 'Ver menos' : 'Ver todos'}</Button>}</div>
          {!history.length ? <div className="report-history-empty"><Clock3 aria-hidden="true"/><strong>Nenhum envio neste setor</strong><p>Depois de confirmar o relatório, acompanhe aqui o envio para cada contato.</p></div> : <ul className="report-delivery-list">{shownHistory.map(item => <li key={item.id}><span className="report-channel-tile" data-channel="whatsapp"><ReportChannelIcon channel="whatsapp"/></span><div className="report-delivery-info"><h4>{whatsappReportTypes.find(type => type.value === item.reportType)?.label || 'Relatório de produção'}</h4><p>{item.name}</p><small>Celular · final {item.phoneSuffix}</small><time dateTime={new Date(item.createdAt).toISOString()}>{new Date(item.createdAt).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo', dateStyle: 'short', timeStyle: 'short' })}</time><span className="report-delivery-state" data-state={item.state}>{item.error === 'WHATSAPP_NUMBER_NOT_FOUND' ? 'Não enviado: este número não tem WhatsApp' : whatsappDeliveryLabels[item.state] || item.state}</span></div></li>)}</ul>}
        </section>
        <section className="reference-surface report-connection-panel" data-connected={ready && !gateway.error}>
          <div className="report-connection-heading"><span className="report-connection-icon"><ReportChannelIcon channel="whatsapp"/></span><div><h3>Conexão do WhatsApp</h3><p role="status">{gateway.error ? 'Conexão temporariamente indisponível' : whatsappStateLabels[gateway.data?.state] || 'Consultando a conexão…'}{ready && gateway.data?.phoneSuffix ? ' · final ' + gateway.data.phoneSuffix : ''}</p></div><Button variant="ghost" size="icon" aria-label="Atualizar conexão" title="Atualizar conexão" disabled={busy || gateway.isFetching} onClick={() => gateway.refetch()}><RefreshCw aria-hidden="true"/></Button></div>
          <p className="report-connection-description">{ready ? 'Pronto para enviar pelo LeoFlow. Confira a prévia e confirme o envio.' : 'Conecte o número autorizado para enviar os relatórios pelo LeoFlow.'}</p>
          {gateway.error && <p className="report-inline-error">Não foi possível consultar o serviço do WhatsApp. Isso não informa se existe produção no período. Atualize a conexão para tentar novamente.</p>}
          {error && errorTarget === 'connection' && <p role="alert" className="report-inline-error">{error}</p>}
          {gateway.data?.canConfigure && <div className="report-connection-actions">
            {!ready && <Button variant="outline" size="sm" disabled={busy || ['connecting', 'waiting_for_qr'].includes(gateway.data.state)} onClick={() => connection('connect')}>Conectar WhatsApp</Button>}
            <Button variant="outline" size="sm" disabled={busy || gateway.data.state === 'stopped'} onClick={() => connection('pause')}>Pausar conexão</Button>
          </div>}
          {qrImage && gateway.data?.canConfigure && <div className="report-pairing"><img src={qrImage} width="280" height="280" alt="QR Code para conectar o WhatsApp ao LeoFlow"/><p>No WhatsApp do número autorizado, abra Aparelhos conectados → Conectar um aparelho e escaneie este código.</p></div>}
        </section>
        <p className="report-delivery-help">“Enviado pelo serviço” indica que a conexão aceitou a mensagem. Confira no WhatsApp um envio a confirmar; ele não será repetido automaticamente.</p>
      </aside>
    </div>
    <WhatsAppContactDialog open={contactDialog} onOpenChange={setContactDialog} onSaved={contact => changeRecipient('contact:' + contact.id)}/>
    <AlertDialog open={Boolean(deletingSchedule)} onOpenChange={open => { if (!open && !scheduleBusy) setDeletingSchedule(null); }}><AlertDialogContent><AlertDialogHeader><AlertDialogTitle>Excluir agendamento {deletingSchedule?.name}?</AlertDialogTitle><AlertDialogDescription>Os próximos envios deste agendamento serão cancelados. Os contatos e o histórico de mensagens serão preservados.</AlertDialogDescription></AlertDialogHeader>{scheduleListError && <p role="alert" className="report-inline-error">{scheduleListError}</p>}<AlertDialogFooter><AlertDialogCancel disabled={scheduleBusy}>Cancelar</AlertDialogCancel><AlertDialogAction disabled={scheduleBusy} onClick={event => { event.preventDefault(); if (deletingSchedule) void mutateSchedule('delete', { id: deletingSchedule.id, version: deletingSchedule.version }, () => { if (scheduleDraft.id === deletingSchedule.id) resetSchedule(); setDeletingSchedule(null); }); }}>Excluir agendamento</AlertDialogAction></AlertDialogFooter></AlertDialogContent></AlertDialog>
  </>;
}
