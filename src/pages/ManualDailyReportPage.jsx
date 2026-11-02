import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { getWorkspaceContext } from '@/lib/sectorWorkspaceRuntime.mjs';
import { useGoalProgressData } from '@/hooks/useGoalProgressData';
import ManualDailyReportPanel from '@/components/daily/ManualDailyReportPanel';

function today() { const now = new Date(); return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`; }
export default function ManualDailyReportPage() {
  const [params] = useSearchParams();
  const scope = getWorkspaceContext();
  const [date, setDate] = useState(() => /^\d{4}-\d{2}-\d{2}$/.test(params.get('date') || '') ? params.get('date') : today());
  const data = useGoalProgressData(date, date, { enabled: Boolean(scope?.id) });
  return <main className="manual-block2-page"><ManualDailyReportPanel standalone key={`${scope.id}/${scope.generation}/${scope.accountId}/${date}`} date={date} onDateChange={setDate} goalContext={data.context} goalsReady={data.status === 'ready'} /></main>;
}
