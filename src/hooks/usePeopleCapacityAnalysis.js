import { useEffect, useMemo, useState } from 'react';
import { peopleCapacityAnalysisInput } from '@/lib/peopleCapacityAnalysisInput';

export const CAPACITY_ANALYSIS_TIMEOUT_MS = 20000;
export function usePeopleCapacityAnalysis({ data, scope, user, filters, advanced }) {
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState(null);
  const input = useMemo(() => peopleCapacityAnalysisInput(data), [data?.sector_id, data?.timezone, data?.updated_at, data?.permissions, data?.cells,
    data?.employees, data?.allocations, data?.schedules, data?.vacations, data?.absences, data?.capacity_models,
    data?.employee_skills, data?.goalContext, data?.goalError]);
  const key = JSON.stringify([scope?.id, scope?.generation, scope?.accountId, user?.id, user?.permission_version,
    filters.from, filters.to, filters.cells, filters.shifts, filters.employee, filters.operator, advanced, attempt]);
  const selection = useMemo(() => ({ from: filters.from, to: filters.to, cells: filters.cells || [], shifts: filters.shifts || [], employee: filters.employee || '', operator: filters.operator || '' }), [key]);
  useEffect(() => {
    if (!input || !scope?.id) return undefined;
    let worker, timer, active = true;
    const id = crypto.randomUUID();
    const stop = () => { clearTimeout(timer); if (worker) { worker.onmessage = null; worker.onerror = null; worker.terminate(); } };
    const finish = update => {
      if (!active) return;
      active = false; stop(); setState({ key, source: input, ...update });
    };
    try {
      worker = new Worker(new URL('../workers/peopleCapacityAnalysis.worker.js', import.meta.url), { type: 'module' });
      worker.onmessage = event => {
        if (event.data.id !== id) return;
        finish(event.data.error ? { error: event.data.error } : { result: event.data.result });
      };
      worker.onerror = () => finish({ error: 'Não foi possível calcular a análise. Tente novamente.' });
      timer = setTimeout(() => finish({ error: 'O cálculo demorou além do esperado. Reduza o período ou tente novamente.' }), CAPACITY_ANALYSIS_TIMEOUT_MS);
      worker.postMessage({ id, input: { data: input, filters: selection, advanced } });
    } catch { finish({ error: 'Não foi possível iniciar a análise em segundo plano. Atualize a página e tente novamente.' }); }
    return () => { active = false; stop(); };
  }, [input, key, selection, advanced, scope?.id]);
  const current = state?.key === key && state.source === input ? state : null;
  return { data: current?.result, error: current?.error || current?.result?.advancedError || null,
    isLoading: !!input && !!scope?.id && !current, retry: () => setAttempt(value => value + 1) };
}

