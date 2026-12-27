import { lazy, Suspense, useId, useState } from 'react';
import { ChevronDown, ClipboardPenLine } from 'lucide-react';
import { getWorkspaceContext } from '@/lib/sectorWorkspaceRuntime.mjs';
const ManualDailyReportPanel = lazy(() => import('./ManualDailyReportPanel'));
export default function ManualDailyReportSection(props) {
  const [open, setOpen] = useState(Boolean(props.initialOpen));
  const [loaded, setLoaded] = useState(Boolean(props.initialOpen));
  const id = useId();
  const scope = getWorkspaceContext();
  // overflow:clip corta os cantos como o hidden, mas não vira área de rolagem: com hidden a barra
  // de Salvar/Gerar não acompanhava a rolagem aqui, só na página avulsa do relatório.
  return <section className="min-w-0 rounded-2xl border border-border bg-card [overflow:clip]">
    <button type="button" aria-expanded={open} aria-controls={id} className="flex w-full items-center justify-between gap-3 p-4 text-left font-bold sm:p-5" onClick={() => { setOpen(!open); setLoaded(true); }}>
      <span className="flex items-center gap-2"><ClipboardPenLine className="size-5 text-primary" />Relatar produção manual</span><ChevronDown className={'size-5 shrink-0 transition-transform ' + (open ? 'rotate-180' : '')} />
    </button>
    <div id={id} hidden={!open} className="min-w-0 border-t border-border">{loaded && <Suspense fallback={<p className="p-4 text-sm" role="status">Abrindo relatório manual…</p>}><ManualDailyReportPanel key={scope.id + '/' + scope.generation + '/' + scope.accountId + '/' + props.date} {...props} active={open} /></Suspense>}</div>
  </section>;
}
