import { useEffect, useState } from 'react';
import { CalendarRange, Sparkles } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { usePeopleWorkspace } from '@/hooks/usePeopleWorkspace';
import { generateVacationPlan } from '@/lib/peopleVacationAutoPlanner';
import { registeredPeopleTeam } from '@/lib/peopleRegisteredTeam';
import { addCivilDays } from '@/lib/peopleCapacityDomain';
import { validPeopleDateRange } from '@/lib/peopleDashboardNavigation';
import { civilDate, civilToday } from './peoplePresentation';

export default function PeopleVacationAutoPlanner({ filters, onUse }) {
  const [open, setOpen] = useState(false);
  const [from, setFrom] = useState(filters.from || civilToday());
  const [to, setTo] = useState(() => filters.to && filters.to < addCivilDays(from, 365) ? filters.to : addCivilDays(from, 365));
  const [days, setDays] = useState('30');
  const [employee, setEmployee] = useState('');
  const [generated, setGenerated] = useState(null);
  const [error, setError] = useState('');
  const cells = filters.cells || [], shifts = filters.shifts || [];
  const validWindow = validPeopleDateRange(from, to) && to <= addCivilDays(from, 365);
  const workspace = usePeopleWorkspace({ from, to, cell: cells, shift: shifts, capacity: false, goals: false, detail: true, enabled: open && validWindow });
  const data = workspace.data;
  const fingerprint = JSON.stringify([from, to, days, employee, cells, shifts, workspace.scope?.id, workspace.scope?.generation, workspace.user?.id, workspace.user?.permission_version, data?.config?.revision]);
  const result = generated?.fingerprint === fingerprint ? generated.result : null;
  useEffect(() => { setError(''); }, [fingerprint]);
  const generate = () => {
    setError('');
    try {
      if (!data || workspace.isFetching || workspace.error) throw new Error('Aguarde a atualização da equipe e dos períodos.');
      setGenerated({ fingerprint, result: generateVacationPlan({ data, from, to, days, cells, shifts, employee, today: civilToday() }) });
    } catch (failure) { setError(failure.message); }
  };
  const team = data ? registeredPeopleTeam(data, { from, to, cells, shifts }) : [];
  return <details className="rounded-xl border bg-card p-4" onToggle={event => setOpen(event.currentTarget.open)}>
    <summary className="cursor-pointer text-sm font-semibold"><Sparkles className="mr-2 inline size-4" />Gerador automático de férias</summary>
    {open && <section aria-label="Gerador automático de férias" className="mt-4 space-y-4">
      <p className="text-sm text-muted-foreground">Defina a janela e os dias por colaborador. O motor testa as datas e distribui as sugestões para reduzir ausências simultâneas por célula e turno. Os filtros de célula e turno da página são respeitados.</p>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <div><Label htmlFor="auto-vacation-from">Início da janela</Label><Input id="auto-vacation-from" type="date" value={from} onChange={e => setFrom(e.target.value)} /></div>
        <div><Label htmlFor="auto-vacation-to">Fim da janela</Label><Input id="auto-vacation-to" type="date" value={to} onChange={e => setTo(e.target.value)} /></div>
        <div><Label htmlFor="auto-vacation-days">Dias por colaborador</Label><Input id="auto-vacation-days" type="number" min="1" max="61" step="1" value={days} onChange={e => setDays(e.target.value)} /></div>
        <div><Label htmlFor="auto-vacation-person">Gerar para</Label><select id="auto-vacation-person" className="people-field" value={employee} onChange={e => setEmployee(e.target.value)}><option value="">Toda a equipe filtrada</option>{team.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}</select></div>
      </div>
      {!validWindow && <p role="alert" className="text-sm text-destructive">Defina uma janela válida de até 366 dias.</p>}
      {workspace.isLoading && <p role="status" className="text-sm">Consultando equipe, férias e ausências desta janela…</p>}
      {workspace.error && <div role="alert" className="text-sm text-destructive">{workspace.error.message}<Button type="button" variant="outline" onClick={() => workspace.refetch()}>Tentar novamente</Button></div>}
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      <Button type="button" disabled={!validWindow || !data || workspace.isFetching || !!workspace.error} onClick={generate}><CalendarRange className="mr-2 size-4" />Gerar melhores datas</Button>
      {result && <div className="space-y-4">
        <div role="status" className="rounded-xl border bg-muted/30 p-3 text-sm"><strong>{result.suggestions.length} sugestões geradas</strong><p>Menor equipe prevista na janela: {result.before} antes → {result.after} com as sugestões, de {result.registered_people} pessoas cadastradas.</p><p className="mt-1 text-xs text-muted-foreground">Impacto em pessoas disponíveis, incluindo planejamentos e ausências salvos. Produção em peças ou horas depende de capacidade e escala confirmadas. Nenhuma sugestão foi salva ou aprovada automaticamente.</p></div>
        <div className="people-planner-result-columns"><div className="overflow-x-auto"><table className="w-full text-left text-sm"><caption className="mb-2 text-left font-semibold">Impacto previsto por célula e turno</caption><thead><tr><th className="p-2">Célula / turno</th><th className="p-2">Cadastrados</th><th className="p-2">Menor equipe antes</th><th className="p-2">Com sugestões</th></tr></thead><tbody>{result.groups.map(g => <tr key={`${g.cell}/${g.shift}`} className="border-t"><td className="p-2">{g.cell} · {g.shift}{g.context_pending && <span className="block text-xs text-amber-700">Célula ou turno pendente</span>}</td><td className="p-2">{g.registered_people}</td><td className="p-2">{g.before}</td><td className={`p-2 font-semibold ${g.after === 0 ? 'text-red-700' : 'text-emerald-700'}`}>{g.after}{g.after === 0 && <span className="block text-xs">Sem cobertura no pico</span>}</td></tr>)}</tbody></table></div>
        <div className="space-y-2">{result.suggestions.map(s => <article key={s.employee_id} className="rounded-xl border p-3 text-sm"><div className="flex flex-wrap items-start justify-between gap-3"><div><strong>{s.name}</strong><p>{civilDate(s.start_date)} a {civilDate(s.end_date)} · {s.days} dias</p>{s.impact.map(g => <p key={`${g.cell}/${g.shift}`} className="text-xs text-muted-foreground">{g.cell} · {g.shift}: menor equipe de {g.before} → {g.after} pessoas neste intervalo</p>)}{s.approval_kind === 'emergency' && <p className="mt-1 font-medium text-orange-700">Fora do prazo ou período aquisitivo: pode ser aprovado em caráter emergencial.</p>}{s.reference_pending && <p className="mt-1 text-xs text-amber-700">Período aquisitivo não informado; confira a referência antes da aprovação.</p>}</div><Button type="button" variant="outline" disabled={workspace.isFetching || !!workspace.error || workspace.isSaving} onClick={() => onUse(s)}>Revisar para salvar</Button></div></article>)}</div>
        </div>
        {result.skipped.length > 0 && <details className="text-sm"><summary className="cursor-pointer">{result.skipped.length} pessoas sem nova sugestão</summary><ul className="mt-2 list-disc pl-5">{result.skipped.map(p => <li key={p.employee_id}>{p.name}: {p.reason}</li>)}</ul></details>}
      </div>}
    </section>}
  </details>;
}
