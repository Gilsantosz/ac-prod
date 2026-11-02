import { useState } from 'react';
import { CalendarCheck, FlaskConical, Save } from 'lucide-react';
import { Link } from 'react-router-dom';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from '@/components/ui/dialog';
import { VACATION_LEGAL_SOURCES } from '@/lib/peopleCapacityDomain';
import { civilDate, fmtNumber, personForEmployment } from './peoplePresentation';
import PeopleVacationDates from './PeopleVacationDates';
import PeopleVacationAbono from './PeopleVacationAbono';
import PeopleVacationShare from './PeopleVacationShare';
import { vacationDuration, vacationEnd } from '@/lib/vacationSchedule';
import { vacationApprovalReadiness, simulateVacationTeam } from './peopleVacationPlanning';

const officialStatuses = new Set(['approved', 'in_progress', 'completed']);
const initialForm = (record = {}, preset = {}) => Object.fromEntries(Object.entries({
  employment_id: '', period_id: '', start_date: '', end_date: '', notice_date: '',
  payment_date: '', abono_days: 0, abono_request_date: '', consent_split: false,
  source: 'manual', ...preset, ...record, change_reason: '',
}).filter(([key]) => ['employment_id', 'period_id', 'start_date', 'end_date', 'notice_date', 'payment_date', 'abono_days', 'abono_request_date', 'consent_split', 'source', 'change_reason'].includes(key)));

export default function PeopleVacationWorkflowEditor({ workspace, record, preset, filters, prepare = false, onClose, onSaved }) {
  const data = workspace.data || {};
  const [current, setCurrent] = useState(record);
  const [form, setForm] = useState(() => initialForm(record, preset));
  const [selling, setSelling] = useState(() => Number(initialForm(record, preset).abono_days || 0) > 0);
  const [days, setDays] = useState(() => vacationDuration(record?.start_date || preset?.start_date, record?.end_date || preset?.end_date) || '');
  const [sharing, setSharing] = useState(false);
  const [search, setSearch] = useState('');
  const [review, setReview] = useState(prepare);
  const [simulation, setSimulation] = useState(prepare);
  const [decision, setDecision] = useState(false);
  const [accepted, setAccepted] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const busy = saving || workspace.isSaving;
  const official = officialStatuses.has(current?.status);
  const legal = vacationApprovalReadiness({ data, form, record: current });
  const impact = simulation ? simulateVacationTeam({ data, form, record: current }) : null;
  const employment = data.employments?.find(item => item.id === form.employment_id);
  const person = personForEmployment(data, form.employment_id, current?.employee_id);
  const field = (key, value) => {
    setForm(previous => ({ ...previous, [key]: value, ...(key === 'employment_id' ? { period_id: '' } : {}) }));
    setSimulation(false); setAccepted(false); setError('');
  };
  const input = (key, label, type = 'date', required = false) => <div className="space-y-1.5"><Label htmlFor={`vacation-${key}`}>{label}</Label><Input id={`vacation-${key}`} type={type} required={required} value={form[key] ?? ''} min={type === 'number' ? 0 : undefined} step={type === 'number' ? 1 : undefined} onChange={event => field(key, event.target.value)} disabled={busy || decision} /></div>;
  const validDates = Boolean((data.permissions?.manage_hr_records || data.permissions?.manage_vacations) && employment && legal.currentDays > 0);
  const save = async event => {
    event.preventDefault();
    if (busy) return;
    if (!validDates) return setError('Selecione o colaborador e confira o primeiro e o último dia de gozo.');
    if (selling && (!Number.isInteger(Number(form.abono_days)) || Number(form.abono_days) < 1 || Number(form.abono_days) > 10)) return setError('Informe a quantidade de dias para venda, de 1 a 10.');
    if (review && !current?.id) return setError('Salve o planejamento antes de preparar o lançamento definitivo.');
    if ((review || official) && !legal.ready) return setError('Resolva as pendências antes de lançar ou alterar férias definitivas. O planejamento pode ser salvo separadamente.');
    setSaving(true); setError('');
    try {
      const payload = Object.fromEntries(Object.entries(form).map(([key, value]) => [key, value === '' ? null : value]));
      if (!official) delete payload.change_reason;
      payload.abono_days = Number(form.abono_days || 0);
      payload.status = current?.status || 'draft';
      if (review && payload.status === 'draft') payload.status = 'requested';
      if (current?.id) payload.id = current.id;
      const result = await workspace.command({ entity: 'vacation', operation: 'save', payload, expectedRevision: current?.revision ?? 0 });
      if (!result?.record?.id) throw new Error('O servidor não confirmou o registro. Atualize a base antes de repetir.');
      setCurrent(result.record);
      if (review && !official) { setDecision(true); setAccepted(false); }
      else { onSaved?.(result.record); onClose(); }
    } catch (failure) { setError(failure.message || 'Não foi possível salvar. Seus dados foram mantidos.'); }
    finally { setSaving(false); }
  };
  const approve = async () => {
    if (busy || !accepted || !legal.ready || !decision) return;
    setSaving(true); setError('');
    try {
      const result = await workspace.command({ entity: 'vacation', operation: 'approve_visual', payload: { id: current.id, status: 'approved', emergency: legal.emergency }, expectedRevision: current.revision });
      if (result?.record?.status !== 'approved') throw new Error('O servidor não confirmou a concessão. Atualize os dados antes de continuar.');
      onSaved?.(result.record); onClose();
    } catch (failure) { setError(failure.message || 'O lançamento não foi confirmado. O planejamento continua salvo para revisão.'); }
    finally { setSaving(false); }
  };
  return <><Dialog open onOpenChange={open => { if (!open && !busy) onClose(); }}><DialogContent className="leoflow-design-dialog people-dialog sm:max-w-4xl"><DialogHeader>
    <DialogTitle>{decision ? 'Confirmar aprovação no controle' : official ? 'Editar férias lançadas' : review ? 'Aprovar e lançar férias' : current ? 'Simular e editar planejamento' : 'Simular e planejar férias'}</DialogTitle>
    <DialogDescription>{decision ? 'O planejamento foi salvo. Confirme abaixo para aprovar as datas no controle visual da equipe.' : official ? 'As alterações ficam registradas no histórico.' : 'Planeje e aprove as datas para o controle visual. Pendências de referências e períodos aquisitivos são avisos.'}</DialogDescription>
  </DialogHeader>
  {form.employment_id && <div className="people-vacation-person"><span aria-hidden="true" className="people-person-avatar">{person.name.split(/\s+/).filter(Boolean).slice(0, 2).map(part => part[0]).join('')}</span><div className="min-w-0 flex-1"><strong>{person.name}</strong><p>{employment?.status === 'active' ? 'Vínculo ativo' : 'Confira o vínculo do colaborador'}</p></div><div><span>Matrícula</span><strong>{person.person?.corporate_id || 'Não informada'}</strong></div></div>}
  {decision ? <div className="space-y-4">
    <div className="rounded-xl border bg-muted/30 p-4 text-sm"><strong>{person.name}</strong><p>{civilDate(form.start_date)} a {civilDate(form.end_date)} · {fmtNumber(legal.currentDays)} dias corridos</p><p>Saldo atual: {fmtNumber(legal.period?.available_days)} dias · Abono: {form.abono_days || 0} dias</p><p>Data do aviso escrito: {civilDate(form.notice_date)}</p></div>
    <p className="text-sm">Os avisos sobre saldo, documentos, calendário e período aquisitivo não impedem esta aprovação no controle visual.</p>
    {legal.emergency && <p role="note" className="rounded-xl border border-orange-200 bg-orange-50 p-3 text-sm font-medium text-orange-900 dark:border-orange-900 dark:bg-orange-950 dark:text-orange-200">As datas estão fora do prazo ou do período aquisitivo de referência. A aprovação será registrada em caráter emergencial.</p>}
    {legal.warnings.length > 0 && <div role="note" className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900 dark:border-amber-900 dark:bg-amber-950 dark:text-amber-200">Há {legal.warnings.length} avisos de referência. Você pode confirmar as datas mesmo assim.</div>}
    <label className="flex items-start gap-2 rounded-xl border p-3 text-sm"><input type="checkbox" checked={accepted} disabled={busy} onChange={event => setAccepted(event.target.checked)} /><span>Conferi as datas e quero aprovar estas férias no controle visual.</span></label>
    {!legal.ready && <p role="alert" className="text-sm text-destructive">A base mudou ou há pendências de validação. Volte à revisão antes de confirmar.</p>}
    {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
    <footer className="flex flex-wrap justify-end gap-2"><Button variant="outline" disabled={busy} onClick={() => { setDecision(false); setAccepted(false); }}>Voltar à revisão</Button><Button disabled={busy || !accepted || !legal.ready} onClick={approve}>{busy ? 'Salvando…' : legal.emergency ? 'Confirmar aprovação emergencial' : 'Confirmar aprovação'}</Button></footer>
  </div> : <form onSubmit={save} className="space-y-4">
    <fieldset disabled={busy} className="space-y-4">
      {!current && <div><Label htmlFor="vacation-search">Buscar nome ou matrícula</Label><Input id="vacation-search" value={search} onChange={event => setSearch(event.target.value)} /></div>}
      <div className="space-y-1.5"><Label htmlFor="vacation-employment">Colaborador e vínculo</Label><select id="vacation-employment" className="people-field" required value={form.employment_id || ''} disabled={!!current} onChange={event => field('employment_id', event.target.value)}><option value="">Selecione o colaborador</option>{(data.employments || []).filter(item => item.id === form.employment_id || `${personForEmployment(data, item.id).name} ${data.employees?.find(e => e.id === item.employee_id)?.corporate_id || ''}`.toLocaleLowerCase('pt-BR').includes(search.toLocaleLowerCase('pt-BR'))).map(item => <option key={item.id} value={item.id}>{personForEmployment(data, item.id).name} · {item.admission_date ? `Admissão ${civilDate(item.admission_date)}` : 'Admissão pendente'}</option>)}</select></div>
      <PeopleVacationDates start={form.start_date} days={days} disabled={busy} prefix="vacation" onChange={(date, count) => { setDays(count); setForm(previous => ({ ...previous, start_date: date, end_date: vacationEnd(date, count) })); setSimulation(false); setError(''); }} />
      <PeopleVacationAbono selling={selling} days={form.abono_days} requestDate={form.abono_request_date} disabled={busy || decision} onSellingChange={value => { setSelling(value); setForm(previous => ({ ...previous, abono_days: value ? '' : 0, abono_request_date: '' })); setSimulation(false); setAccepted(false); setError(''); }} onDaysChange={value => field('abono_days', value)} onRequestDateChange={value => field('abono_request_date', value)} />
      <details className="rounded-xl border p-3 text-sm"><summary className="cursor-pointer font-semibold">Saldo e documentos</summary><div className="mt-3 space-y-4">
      <div className="people-vacation-balance"><span>Saldo disponível<strong>{fmtNumber(legal.period?.available_days)} dias</strong></span><span>Período aquisitivo<strong>{civilDate(legal.period?.acquisition_start)} a {civilDate(legal.period?.acquisition_end)}</strong></span><span>Vencimento concessivo<strong>{civilDate(legal.period?.concession_end)}</strong></span></div>
      <div className="space-y-1.5"><Label htmlFor="vacation-period">Período aquisitivo</Label><select id="vacation-period" className="people-field" value={form.period_id || ''} disabled={!!current?.period_id} onChange={event => field('period_id', event.target.value)}><option value="">Opcional para o controle visual</option>{(data.vacation_periods || []).filter(item => item.employment_id === form.employment_id).map(item => <option key={item.id} value={item.id}>{civilDate(item.acquisition_start)} a {civilDate(item.acquisition_end)} · saldo {fmtNumber(item.available_days)} dias{item.validation_status !== 'validated' ? ' · Conferência pendente' : ''}</option>)}</select></div>
      <div className="grid gap-3 sm:grid-cols-2">{input('notice_date', 'Data do aviso escrito')}{input('payment_date', 'Data do pagamento realizado')}</div>
      <p className="text-xs text-muted-foreground">Aviso com pelo menos 30 dias de antecedência. Pagamento até 2 dias antes do início; preencha a data somente após o pagamento realizado.</p>
      <label className="flex items-start gap-2 text-sm"><input type="checkbox" checked={!!form.consent_split} onChange={event => field('consent_split', event.target.checked)} /><span>Concordância do empregado com o fracionamento registrada</span></label>
      </div></details>
      {official && <div className="space-y-2 rounded-xl border p-3 text-sm"><Label htmlFor="vacation-change-reason">Motivo da correção das datas</Label><textarea id="vacation-change-reason" className="people-field min-h-20" maxLength={2000} value={form.change_reason} onChange={event => field('change_reason', event.target.value)} /><p>Ao mudar datas já comunicadas, confira a necessidade imperiosa, a comunicação ao empregado e eventuais prejuízos a ressarcir com o responsável. A justificativa e as versões anterior e nova ficam no histórico. Não use este campo para dados médicos.</p></div>}
    </fieldset>
    <div className="flex flex-wrap gap-2"><Button type="button" variant="outline" disabled={busy || !validDates} onClick={() => setSharing(true)}>Ver / compartilhar calendário</Button><Button type="button" variant="outline" disabled={busy || !validDates} onClick={() => setSimulation(true)}><FlaskConical className="size-4" />Simular período sem gravar</Button>{!official && <Button type="button" variant="outline" disabled={busy || !current?.id} onClick={() => { setReview(value => !value); setSimulation(true); }}>{review ? 'Voltar ao planejamento' : 'Revisar para lançar definitivamente'}</Button>}</div>
    {!current && <p className="text-xs text-muted-foreground">Após salvar, reabra a linha do planejamento em “Lançar férias definitivas” para revisar e confirmar a concessão.</p>}
    {simulation && <section aria-label="Simulação de férias" className="space-y-3"><h3 className="font-semibold">Simulação sem alterações no cadastro</h3>{impact && <div className="rounded-xl border p-3 text-sm"><strong>Impacto na equipe autorizada do setor</strong><p>Menor equipe prevista no período: <strong>{impact.before} antes → {impact.after} com esta proposta</strong>, de {impact.registeredPeople} pessoas cadastradas.</p><p className="mt-1 text-xs text-muted-foreground">Inclui planejamentos salvos e ausências confirmadas; a mesma pessoa é descontada uma única vez. Esta contagem não estima horas, máquinas ou capacidade produtiva.</p></div>}</section>}
    {(review || official) && <section aria-label="Avisos do planejamento" className="rounded-xl border p-4 text-sm"><h3 className="font-semibold">{legal.ready ? 'Pronto para aprovar no controle visual' : 'Confira o colaborador, as datas e sua permissão'}</h3>{legal.warnings.length > 0 && <details className="mt-2"><summary className="cursor-pointer">Ver {legal.warnings.length} avisos · não bloqueiam a aprovação</summary><ul className="mt-2 list-disc space-y-1 pl-4">{legal.warnings.map(item => <li key={`${item.code}:${item.message}`}>{item.message}</li>)}</ul></details>}{legal.blockers.length > 0 && <ul className="mt-2 list-disc pl-4">{legal.blockers.map(item => <li key={item.code}>{item.message}</li>)}</ul>}<p className="mt-2">Referências incompletas podem ser conferidas depois do lançamento.</p><Link to="/pessoas-capacidade?tab=references" className="mt-2 inline-block underline">Abrir referências</Link></section>}
    <details className="text-xs text-muted-foreground"><summary className="cursor-pointer">Regras de férias individuais CLT verificadas</summary><p className="mt-2">Direito e saldo validados; gozo dentro do período concessivo; até 3 parcelas, uma com pelo menos 14 dias e demais com pelo menos 5; concordância no fracionamento; aviso de 30 dias; restrição de início nos 2 dias anteriores a feriado ou repouso semanal; abono e prazos de pagamento. O instrumento coletivo e o calendário individual precisam ser conferidos pelo responsável.</p><a href={VACATION_LEGAL_SOURCES.clt} target="_blank" rel="noreferrer" className="underline">Consultar CLT, arts. 130, 134, 135, 143 e 145</a></details>
    {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
    <footer className="flex flex-wrap justify-end gap-2"><Button type="button" variant="outline" disabled={busy} onClick={onClose}>Fechar</Button><Button type="submit" disabled={busy || !validDates || (review || official) && !legal.ready}>{official ? <CalendarCheck className="size-4" /> : <Save className="size-4" />}{busy ? 'Salvando…' : official ? 'Salvar alterações e revalidar' : review ? 'Continuar para confirmação' : 'Salvar planejamento'}</Button></footer>
  </form>}
  </DialogContent></Dialog>{sharing && <PeopleVacationShare schedule={{ name: person.name, corporate_id: person.person?.corporate_id, start: form.start_date, end: form.end_date, label: 'Simulação de férias · não salva' }} onClose={() => setSharing(false)} />}</>;
}


