import { useMemo, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from '@/components/ui/dialog';
import { savePeopleBulk } from '@/lib/peopleBulkService';
import { refreshPeopleAfterSave } from '@/lib/peopleRefresh';
import { scheduleDate, vacationEnd } from '@/lib/vacationSchedule';
import { ownVacationOverlap, vacationTeamPreview } from '@/lib/vacationTeamPreview';
import PeopleMultiSelect from './PeopleMultiSelect';
import PeopleVacationDates from './PeopleVacationDates';
import PeopleVacationAbono from './PeopleVacationAbono';
import { VacationTeamPreview } from './PeopleControlVacationEditor';

export default function PeopleBulkVacationEditor({ workspace, canApprove, onClose, onSaved, onSingle }) {
  const client = useQueryClient();
  const [selected, setSelected] = useState([]);
  const [mode, setMode] = useState('collective');
  const [period, setPeriod] = useState({ start: '', days: '' });
  const [individual, setIndividual] = useState({});
  const [selling, setSelling] = useState(false);
  const [abonoDays, setAbonoDays] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const pending = useRef(null);
  const people = (workspace.data?.employees || []).filter(row => row.active !== false);
  const records = selected.map(id => {
    const choice = mode === 'individual' ? individual[id] || period : period;
    return { employee_id: id, start_date: choice.start, end_date: vacationEnd(choice.start, choice.days), abono_days: selling ? Number(abonoDays) : 0, control_confirmed: false };
  });
  const valid = records.length > 0 && records.every(row => row.end_date && people.some(person => person.id === row.employee_id));
  const previewKey = JSON.stringify(records);
  const overlaps = useMemo(() => JSON.parse(previewKey).map(row => ({ id: row.employee_id, period: ownVacationOverlap(workspace.data, { employeeId: row.employee_id, start: row.start_date, end: row.end_date }) })).filter(row => row.period), [workspace.data, previewKey]);
  const previews = useMemo(() => {
    const proposals = JSON.parse(previewKey).filter(row => row.end_date);
    const data = { ...workspace.data, vacations: [...(workspace.data?.vacations || []), ...proposals.map(row => ({ ...row, id: `proposal-${row.employee_id}`, status: 'draft' }))] };
    return proposals.map(row => ({ id: row.employee_id, preview: vacationTeamPreview(data, { employeeId: row.employee_id, start: row.start_date, end: row.end_date }) }));
  }, [workspace.data, previewKey]);
  async function submit(approve) {
    if (saving) return;
    if (!valid) return setError('Selecione os colaboradores e informe um período válido para cada um.');
    if (selling && (!Number.isInteger(Number(abonoDays)) || Number(abonoDays) < 1 || Number(abonoDays) > 10)) return setError('Informe a quantidade de dias para venda, de 1 a 10.');
    if (overlaps.length) return setError('Tire da lista ou mude as datas de quem já tem férias nesse período.');
    if (approve && !canApprove) return;
    const fingerprint = JSON.stringify([records, approve]);
    if (pending.current?.fingerprint !== fingerprint) pending.current = { fingerprint, id: crypto.randomUUID() };
    setSaving(true); setError('');
    try {
      const result = await savePeopleBulk({ entity: 'vacation', records, approve, requestId: pending.current.id });
      await refreshPeopleAfterSave(client);
      onSaved?.(result.records);
      onClose();
    } catch (failure) { setError(failure.message || 'Não foi possível confirmar o grupo. Confira os dados e tente novamente.'); }
    finally { setSaving(false); }
  }
  return <Dialog open onOpenChange={open => { if (!open && !saving) onClose(); }}><DialogContent className="leoflow-design-dialog people-dialog max-h-[calc(100dvh-2rem)] overflow-y-auto">
    <DialogHeader><DialogTitle>Planejar férias da equipe</DialogTitle><DialogDescription>Escolha os colaboradores e aplique o mesmo período a todos ou informe as datas de cada pessoa.</DialogDescription></DialogHeader>
    <form className="space-y-4" onSubmit={event => { event.preventDefault(); submit(false); }}>
      <fieldset disabled={saving} className="min-w-0 space-y-4">
        <PeopleMultiSelect options={people.map(person => ({ id: person.id, label: `${person.name}${person.corporate_id ? ` · ${person.corporate_id}` : ''}` }))} value={selected} onChange={setSelected} disabled={saving} />
        <fieldset className="flex flex-wrap gap-4"><legend className="mb-2 font-semibold">Período das férias</legend>{[['collective', 'Mesmo período para todos'], ['individual', 'Datas por colaborador']].map(([value, label]) => <label key={value} className="flex items-center gap-2 text-sm"><input type="radio" name="vacation-period-mode" value={value} checked={mode === value} onChange={() => setMode(value)} />{label}</label>)}</fieldset>
        {mode === 'collective' ? <PeopleVacationDates prefix="bulk-common" {...period} onChange={(start, days) => setPeriod({ start, days })} disabled={saving} /> : <div className="space-y-3">{selected.map(id => <fieldset key={id} className="rounded-xl border p-3"><legend className="px-1 font-semibold">{people.find(row => row.id === id)?.name}</legend><PeopleVacationDates prefix={`bulk-${id}`} {...(individual[id] || period)} onChange={(start, days) => setIndividual(previous => ({ ...previous, [id]: { start, days } }))} disabled={saving} /></fieldset>)}</div>}
        <details className="rounded-xl border p-3"><summary className="cursor-pointer font-semibold">Prévia conjunta na equipe</summary><div className="mt-3 space-y-3">{previews.length ? previews.map(({ id, preview }) => <div key={id}><p className="mb-1 font-medium">{people.find(row => row.id === id)?.name}</p><VacationTeamPreview preview={preview} /></div>) : <p className="text-sm">Informe os períodos para calcular a prévia.</p>}</div></details>
        <details className="rounded-xl border p-3"><summary className="cursor-pointer font-semibold">Venda de dias para os selecionados (opcional)</summary><div className="mt-3"><PeopleVacationAbono prefix="bulk" selling={selling} days={abonoDays} disabled={saving} onSellingChange={value => { setSelling(value); setAbonoDays(''); }} onDaysChange={setAbonoDays} /></div></details>
        <p className="text-sm text-muted-foreground">Serão criados {selected.length} registros. Se algum cadastro não for aceito, o grupo inteiro permanece sem salvar para você corrigir.</p>
      </fieldset>
      {overlaps.length > 0 && <div role="alert" className="rounded-xl border border-rose-500/40 bg-rose-500/10 p-3 text-sm"><strong>Datas repetidas.</strong> Já têm férias nesse período: <ul className="mt-1 list-disc pl-5">{overlaps.map(({ id, period: own }) => <li key={id}>{people.find(row => row.id === id)?.name || 'Colaborador'}: {scheduleDate(own.start_date)} a {scheduleDate(own.end_date)}</li>)}</ul></div>}
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      <footer className="flex flex-wrap justify-end gap-2"><Button type="button" variant="ghost" disabled={saving} onClick={onSingle}>Cadastro individual</Button><Button type="button" variant="outline" disabled={saving} onClick={onClose}>Fechar</Button><Button type="submit" variant={canApprove ? 'outline' : 'default'} disabled={saving || !valid}>{saving ? 'Salvando…' : 'Salvar planejamentos'}</Button>{canApprove && <Button type="button" disabled={saving || !valid} onClick={() => submit(true)}>Aprovar férias selecionadas</Button>}</footer>
    </form>
  </DialogContent></Dialog>;
}
