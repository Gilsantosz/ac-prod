import { useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from '@/components/ui/dialog';
import { usePeopleDashboardSources } from '@/hooks/usePeopleDashboardSources';
import { addCivilDays } from '@/lib/peopleCapacityDomain';
import { getUnitLabel } from '@/lib/productionUnitRules';
import { registeredPeopleTeam } from '@/lib/peopleRegisteredTeam';
import { fetchBatchVacationWorkspace } from '@/lib/peopleVacationBatchWorkspace';
import { analyzeVacationBatch } from '@/lib/peopleVacationBatchAnalysis';
import { batchAbonoOffer, batchReferences, batchRowIssues, batchRowsToRecords, periodKey, validBatchWindow } from '@/lib/peopleVacationBatchPlanning';
import { vacationEnd } from '@/lib/vacationSchedule';
import { civilDate, civilToday, fmtNumber } from './peoplePresentation';
import PeopleMultiSelect from './PeopleMultiSelect';
import './peopleVacationBatchPlanner.css';

export default function PeopleVacationBatchPlanner({ workspace, filters = {}, preset, onClose, onSaved, onSingle }) {
  const today = civilToday();
  const [from, setFrom] = useState(filters.from || today);
  const [to, setTo] = useState(filters.to || addCivilDays(today, 365));
  const [selected, setSelected] = useState(() => {
    const employment = workspace.data?.employments?.find(row => row.id === preset?.employment_id);
    return employment ? [employment.employee_id] : [];
  });
  const [rows, setRows] = useState([]);
  const [snapshot, setSnapshot] = useState(null);
  const [analysis, setAnalysis] = useState(null);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState('');
  const [error, setError] = useState('');
  const [startedSave, setStartedSave] = useState(false);
  const [saved, setSaved] = useState({});
  const savedRef = useRef({});
  const pending = useRef(null);
  const worker = useRef(null);
  const workerTimer = useRef(null);
  const request = useRef(null);
  const alive = useRef(true);
  const scope = JSON.stringify([workspace.scope?.id, workspace.scope?.generation, workspace.user?.id]);
  const origin = useRef(scope);
  const scopeChanged = origin.current !== scope;
  const locked = busy || startedSave || scopeChanged;
  const historicalTo = addCivilDays(from && from < today ? from : today, -1);
  const historicalFrom = addCivilDays(historicalTo, -29);
  const sources = usePeopleDashboardSources({ from: historicalFrom, to: historicalTo, enabled: validBatchWindow(from, to), includePcp: false });
  const data = snapshot || workspace.data || {};
  const team = registeredPeopleTeam(workspace.data || {}, filters);
  const window = { from, to };
  const allowed = data.permissions?.manage_hr_records || data.permissions?.manage_vacations;
  const activeRows = rows.filter(row => row.days !== '' && Number(row.days) > 0 && !saved[row.employee_id]);
  const issues = rows.flatMap(row => saved[row.employee_id] ? [] : batchRowIssues(data, row, window).map(message => row.name + ': ' + message));
  const inputKey = JSON.stringify([rows, from, to, sources.production?.source_revision, sources.production?.state]);
  const currentAnalysis = analysis?.key === inputKey ? analysis.result : null;
  useEffect(() => { alive.current = true; return () => {
    alive.current = false;
    request.current?.abort();
    worker.current?.terminate();
    clearTimeout(workerTimer.current);
  }; }, []);
  useEffect(() => {
    if (scopeChanged) { request.current?.abort(); worker.current?.terminate(); clearTimeout(workerTimer.current); setBusy(false); }
  }, [scopeChanged]);
  const reset = () => { setRows([]); setSnapshot(null); setAnalysis(null); setError(''); };
  const update = (id, patch) => {
    setRows(previous => previous.map(row => row.employee_id === id ? { ...row, ...patch,
      ...('days' in patch || 'period_key' in patch ? { abono_choice: '' } : {}) } : row));
    setAnalysis(null); setError('');
  };
  const compute = params => {
    if (typeof Worker === 'undefined') return Promise.resolve(analyzeVacationBatch(params));
    return new Promise((resolve, reject) => {
      const current = new Worker(new URL('../../lib/peopleVacationBatch.worker.js', import.meta.url), { type: 'module' });
      worker.current = current;
      const finish = (failure, result) => {
        clearTimeout(workerTimer.current); current.terminate(); worker.current = null;
        if (failure) reject(new Error(failure)); else resolve(result);
      };
      current.onmessage = event => finish(event.data.error, event.data.result);
      current.onerror = () => finish('Não foi possível concluir a análise. Tente novamente.');
      workerTimer.current = setTimeout(() => finish('A análise excedeu 45 segundos. Reduza o período ou a seleção.'), 45000);
      current.postMessage(params);
    });
  };
  const analyze = async suggest => {
    if (locked || !allowed) return;
    if (!validBatchWindow(from, to)) return setError('Informe um período permitido válido de até 10 anos.');
    if (!selected.length) return setError('Selecione os colaboradores.');
    if (!suggest && issues.length) return setError(issues[0]);
    setBusy(true); setError(''); setProgress('Consultando férias, períodos e jornadas…');
    const controller = new AbortController(); request.current = controller;
    try {
      const fresh = await fetchBatchVacationWorkspace({ from, to, signal: controller.signal,
        onProgress: (done, total) => { if (alive.current) setProgress('Consultando período ' + done + ' de ' + total + '…'); } });
      if (controller.signal.aborted || !alive.current) return;
      let reviewedRows = rows;
      if (!suggest) {
        batchRowsToRecords(fresh, rows, window);
        reviewedRows = rows.map(row => {
          const before = batchReferences(data, row.employee_id, window).find(period => periodKey(period) === row.period_key);
          const after = batchReferences(fresh, row.employee_id, window).find(period => periodKey(period) === row.period_key);
          return batchAbonoOffer(before, row.days) === batchAbonoOffer(after, row.days) ? row : { ...row, abono_choice: '' };
        });
      }
      setProgress('Calculando datas e impacto conjunto…');
      const result = await compute({ data: fresh, rows: reviewedRows, selected, from, to, cells: filters.cells || [], shifts: filters.shifts || [], today,
        suggest, production: { productionSource: sources.production, historicalFrom, historicalTo } });
      if (!alive.current || controller.signal.aborted) return;
      setSnapshot(fresh); setRows(result.rows);
      setAnalysis({ key: JSON.stringify([result.rows, from, to, sources.production?.source_revision, sources.production?.state]), result });
    } catch (failure) { if (alive.current && !controller.signal.aborted) setError(failure.message); }
    finally { if (alive.current) { setBusy(false); setProgress(''); } }
  };
  const save = async event => {
    event.preventDefault();
    if (busy || scopeChanged || !allowed) return;
    if (issues.length) return setError(issues[0]);
    if (!activeRows.length) return setError('Informe dias de descanso para pelo menos um colaborador.');
    setBusy(true); setError('');
    try {
      if (!pending.current) {
        const controller = new AbortController(); request.current = controller;
        const fresh = await fetchBatchVacationWorkspace({ from, to, signal: controller.signal });
        const records = batchRowsToRecords(fresh, rows, window);
        if (JSON.stringify(records) !== JSON.stringify(batchRowsToRecords(data, rows, window)))
          throw new Error('O saldo ou o abono mudou desde a revisão. Atualize o impacto e confirme novamente a escolha do colaborador.');
        if (!records.length) throw new Error('Nenhum descanso para salvar.');
        pending.current = records;
        setStartedSave(true);
      }
      // Stop on the first uncertain response. The workspace command reuses its
      // request ID on retry; acknowledged rows are never sent a second time.
      for (const record of pending.current) {
        if (savedRef.current[record.employee_id]) continue;
        setProgress('Salvando ' + (Object.keys(savedRef.current).length + 1) + ' de ' + pending.current.length + '…');
        const { employee_id, ...payload } = record;
        const result = await workspace.command({ entity: 'vacation', operation: 'save', payload, expectedRevision: 0 });
        if (!result?.record?.id) throw new Error('O servidor não confirmou o planejamento. Tente novamente para conferir o mesmo envio.');
        savedRef.current = { ...savedRef.current, [employee_id]: { ...record, ...result.record } };
        if (alive.current) setSaved(savedRef.current);
      }
      onSaved?.(Object.values(savedRef.current)); onClose();
    } catch (failure) {
      if (alive.current) setError(failure.message || 'Não foi possível concluir. Os dados foram mantidos.');
    } finally { if (alive.current) { setBusy(false); setProgress(''); } }
  };
  return <Dialog open onOpenChange={open => { if (!open && !busy) onClose(); }}>
    <DialogContent className="leoflow-design-dialog people-dialog people-vacation-batch">
      <DialogHeader><DialogTitle>Simular e planejar férias em grupo</DialogTitle>
        <DialogDescription>Selecione os colaboradores, defina o período permitido e revise as datas sugeridas e o impacto conjunto.</DialogDescription></DialogHeader>
      <form onSubmit={save} className="space-y-4">
        <fieldset disabled={locked} className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="space-y-1 text-sm font-medium">Início do período permitido<Input type="date" value={from} onChange={e => { setFrom(e.target.value); reset(); }} /></label>
            <label className="space-y-1 text-sm font-medium">Fim do período permitido<Input type="date" value={to} min={from} onChange={e => { setTo(e.target.value); reset(); }} /></label>
          </div>
          <p className="text-sm text-muted-foreground">O primeiro e o último dia de descanso devem ficar dentro deste intervalo. As sugestões também respeitam a aquisição, o prazo concessivo e 30 dias para o aviso.</p>
          <PeopleMultiSelect options={team.map(person => ({ id: person.id, label: person.name + (person.corporate_id ? ' · ' + person.corporate_id : '') }))}
            value={selected} onChange={value => { setSelected(value); reset(); }} disabled={locked} />
          {sources.production?.state === 'loading' && <p role="status" className="text-sm">Consultando a base produtiva para a análise…</p>}
          <Button type="button" disabled={locked || !allowed || !selected.length || !validBatchWindow(from, to) || sources.production?.state === 'loading'} onClick={() => analyze(true)}>Sugerir datas para os selecionados</Button>
          <p className="text-xs text-muted-foreground">As datas priorizam os períodos que vencem primeiro e reduzem saídas simultâneas na célula e no turno. Confira feriados, repousos e fracionamento com RH antes de aprovar.</p>
          {rows.length > 0 && <section aria-label="Propostas por colaborador" className="space-y-3">
            {rows.map(row => {
              const references = batchReferences(data, row.employee_id, window);
              const reference = references.find(period => periodKey(period) === row.period_key);
              const offer = batchAbonoOffer(reference, row.days);
              const rowErrors = batchRowIssues(data, row, window);
              return <fieldset key={row.employee_id} className="people-batch-person" disabled={locked || !!saved[row.employee_id]}>
                <legend>{row.name}{saved[row.employee_id] ? ' · Salvo' : ''}</legend>
                <label className="block text-sm">Período aquisitivo<select className="people-field" value={row.period_key} onChange={e => update(row.employee_id, { period_key: e.target.value })}>
                  <option value="">Sem referência disponível</option>{references.map(period => <option key={periodKey(period)} value={periodKey(period)}>{civilDate(period.acquisition_start)} a {civilDate(period.acquisition_end)} · {period.balance} dias{period.derived ? ' · estimado' : ''}</option>)}
                </select></label>
                <div className="people-batch-dates">
                  <label>Início sugerido<Input type="date" min={from} max={to} disabled={locked || Number(row.days) === 0} value={row.start_date} onChange={e => update(row.employee_id, { start_date: e.target.value })} /></label>
                  <label>Dias de descanso<Input type="number" inputMode="numeric" min="0" max="30" step="1" value={row.days} onChange={e => update(row.employee_id, { days: e.target.value })} /></label>
                  <div><span>Último dia de descanso</span><strong>{Number(row.days) === 0 ? 'Sem saída nesta rodada' : civilDate(vacationEnd(row.start_date, row.days))}</strong></div>
                </div>
                {reference && <p className="text-xs text-muted-foreground">Saldo: {reference.balance} dias · Prazo concessivo: {civilDate(reference.concession_end)}{reference.derived || reference.validation_status !== 'validated' ? ' · Referência pendente de conferência' : ''}</p>}
                {row.notice && <p className="text-sm">{row.notice}</p>}
                {offer > 0 && <div className="people-batch-abono" role="group" aria-label={'Confirmar abono de ' + row.name}>
                  <p>O colaborador quer vender os {offer} dias restantes de férias?</p>
                  <p className="text-xs">{row.days} dias de descanso + {offer} dias de abono, se ele optar pela venda. Esses {offer} dias não entram como ausência.</p>
                  <div className="flex flex-wrap gap-4">{[['yes', 'Sim, quer vender'], ['no', 'Não, manter saldo']].map(([value, label]) => <label key={value}><input type="radio" name={'abono-' + row.employee_id} value={value} checked={row.abono_choice === value} onChange={() => update(row.employee_id, { abono_choice: value })} /> {label}</label>)}</div>
                </div>}
                {Number(row.days) > 0 && reference && !offer && reference.balance > Number(row.days) && <p className="text-xs">Os {reference.balance - Number(row.days)} dias restantes continuam no saldo. A venda respeita o limite de um terço do direito e abonos já registrados.</p>}
                {rowErrors.length > 0 && !saved[row.employee_id] && <ul className="text-sm text-destructive">{rowErrors.map(message => <li key={message}>{message}</li>)}</ul>}
              </fieldset>;
            })}
            <p className="text-sm">0 dias mantém o colaborador fora desta rodada, sem ausência e sem abono. Nada é aprovado automaticamente.</p>
            <Button type="button" variant="outline" disabled={locked || issues.length > 0 || !activeRows.length || sources.production?.state === 'loading'} onClick={() => analyze(false)}>Atualizar impacto conjunto</Button>
          </section>}
        </fieldset>
        {currentAnalysis?.team && <section aria-label="Impacto conjunto" className="people-batch-impact">
          <h3 className="font-semibold">Impacto conjunto na equipe e na produção</h3>
          <p>Menor equipe prevista: {currentAnalysis.team.before} antes → {currentAnalysis.team.after} com as propostas.</p>
          <div className="overflow-x-auto"><table><thead><tr><th>Célula</th><th>Turno</th><th>Antes</th><th>Com as saídas</th></tr></thead><tbody>{currentAnalysis.team.groups.map(group => <tr key={group.cell + '/' + group.shift}><td>{group.cell}</td><td>{group.shift}</td><td>{group.before}</td><td>{group.after}{group.after === 0 ? ' · Sem cobertura' : ''}</td></tr>)}</tbody></table></div>
          {!currentAnalysis.production.complete && <p className="text-sm">Estimativa produtiva pendente. A cobertura em pessoas não equivale a quantidade produzida.</p>}
          {currentAnalysis.production.pending.map(message => <p className="text-xs" key={message}>{message}</p>)}
          {!!currentAnalysis.production.rows.length && <details><summary>Capacidade conjunta por data e recurso</summary><div className="overflow-x-auto"><table><thead><tr><th>Data / célula / turno</th><th>Recurso / unidade</th><th>Antes</th><th>Com as saídas</th><th>Variação</th></tr></thead><tbody>{currentAnalysis.production.rows.map(row => <tr key={row.id}><td>{civilDate(row.date)} · {row.cell} · {row.shift}</td><td>{row.machine_name || row.machine_id || 'Célula'} · {getUnitLabel(row.unit)}</td><td>{row.comparable ? fmtNumber(row.before_capacity) : 'A conferir'}</td><td>{row.comparable ? fmtNumber(row.after_capacity) : 'A conferir'}</td><td>{row.comparable ? fmtNumber(row.delta_capacity) : 'A conferir'}</td></tr>)}</tbody></table></div></details>}
        </section>}
        {rows.length > 0 && !currentAnalysis && !startedSave && <p role="status" className="text-sm">Atualize o impacto conjunto para avaliar as datas editadas.</p>}
        {startedSave && <p role="status" className="text-sm">{Object.keys(saved).length} de {pending.current?.length || 0} planejamentos confirmados. Uma nova tentativa continua pelos registros ainda não confirmados.</p>}
        {progress && <p role="status">{progress}</p>}
        {scopeChanged && <p role="alert">O setor ou a conta mudou. Feche e abra o planejamento novamente.</p>}
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        <footer className="flex flex-wrap justify-end gap-2">
          {!startedSave && <Button type="button" variant="ghost" disabled={busy} onClick={onSingle}>Planejamento individual</Button>}
          <Button type="button" variant="outline" disabled={busy} onClick={onClose}>Fechar</Button>
          <Button type="submit" disabled={busy || scopeChanged || !allowed || !activeRows.length || issues.length > 0}>{busy ? 'Aguarde…' : startedSave ? 'Continuar salvamento' : 'Salvar planejamentos'}</Button>
        </footer>
      </form>
    </DialogContent>
  </Dialog>;
}
