import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { CalendarDays, ChevronLeft, LayoutGrid, Loader2, RefreshCw } from 'lucide-react';
import { Button } from '@/components/ui/button';
import RecordDateInput from '@/components/records/RecordDateInput';
import '@/styles/workspace-civil-dates.css';
import { ReferencePage } from '@/components/design/ReferencePage';
import { useAuth } from '@/lib/AuthContext';
import { useSectorWorkspace } from '@/components/sectors/SectorWorkspace';
import { canUseAiOperations } from '@/lib/ai/aiContextService';
import { authorizedPreviewCells } from '@/lib/ai/operationalPreviewScope';
import { readOperationalPreview } from '@/lib/ai/operationalPreview';
import { exportOperationalReport } from '@/lib/reports/reportExportService';
import AiReportPreview from '@/components/ai/AiReportPreview';
import '@/styles/ai-operational-preview-v3.css';

const dateKey = date => [date.getFullYear(), String(date.getMonth()+1).padStart(2,'0'), String(date.getDate()).padStart(2,'0')].join('-');
function firstDay(end, days) {
  if (!end) return '';
  const d = new Date(end + 'T12:00:00');
  if (Number.isNaN(d.getTime())) return '';
  d.setDate(d.getDate() - days + 1);
  return dateKey(d);
}
function Preview({ user, sector }) {
  const [endDate, setEndDate] = useState(() => dateKey(new Date()));
  const [days, setDays] = useState('30');
  const [cell, setCell] = useState('');
  const startDate = firstDay(endDate, Number(days));
  const allowedCells = authorizedPreviewCells(user, sector);
  const cells = cell ? allowedCells.filter(name => name === cell) : allowedCells;
  const enabled = Boolean(startDate && endDate && cells.length);
  const query = useQuery({
    queryKey: ['operational-preview', user.id, user.permission_version, sector?.id, sector?.generation, startDate, endDate, cells],
    queryFn: () => readOperationalPreview({ user, sectorId:sector.id, startDate, endDate, cells }),
    enabled, staleTime: 30_000, retry: false,
  });
  const requestParams = new URLSearchParams({ tab: 'request', source: 'operational-preview', sector: sector?.id || '', from: startDate, to: endDate });
  for (const name of cells) requestParams.append('cell', name);
  return <ReferencePage className="ai-operational-workspace">
    <header className="ai-operational-head">
      <span className="ai-operational-app-icon" aria-hidden="true"><LayoutGrid /></span>
      <div><p>Copilot Industrial — Solicitar relatório</p><h1>Prévia do relatório operacional</h1></div>
      <div className="ai-operational-filters">
        <div className="ai-operational-date workspace-civil-dates"><CalendarDays aria-hidden="true" /><RecordDateInput label="Data de referência do relatório" value={endDate} onChange={setEndDate} /></div>
        <label className="ai-operational-period"><span aria-hidden="true">Período:</span><select aria-label="Período do relatório operacional" value={days} onChange={e=>setDays(e.target.value)}>{[['1','Dia selecionado'],['7','Últimos 7 dias'],['30','Últimos 30 dias'],['90','Últimos 90 dias']].map(([value,label])=><option key={value} value={value}>{label}</option>)}</select></label>
        <select aria-label="Célula do relatório operacional" value={cell} onChange={e=>setCell(e.target.value)}><option value="">Todas as células</option>{allowedCells.map(name=><option key={name} value={name}>{name}</option>)}</select>
      </div>
    </header>
    {!enabled ? <section className="ai-preview-notice" role="status">{cells.length ? 'Informe uma data válida para consultar o período.' : 'Nenhuma célula autorizada disponível neste setor.'}</section> :
      query.isLoading ? <section className="ai-preview-notice" role="status"><Loader2 className="animate-spin" />Consultando produção e eficiência…</section> :
      query.isError ? <section className="ai-preview-notice" role="alert">Não foi possível consultar a prévia. <Button size="sm" variant="outline" onClick={()=>query.refetch()}>Tentar novamente</Button></section> :
      query.data && <AiReportPreview key={JSON.stringify([startDate, endDate, cells])} report={query.data} onExport={format=>exportOperationalReport(query.data, format)} />}
    <footer className="ai-operational-footer"><Link to="/ia-operacional"><ChevronLeft />Voltar ao Copilot</Link><div><Button size="sm" variant="outline" disabled={!enabled || query.isFetching} onClick={()=>query.refetch()}><RefreshCw />Atualizar prévia</Button>
      <Button size="sm" asChild variant="outline" disabled={!enabled}>{enabled ? <Link to={'/ia-operacional?' + requestParams}>Solicitar versão para envio</Link> : <span aria-disabled="true">Solicitar versão para envio</span>}</Button></div></footer>
  </ReferencePage>;
}
export default function OperationalReportPreviewPage() {
  const { user } = useAuth();
  const { context: sector } = useSectorWorkspace();
  if (!canUseAiOperations(user)) return <section role="alert" className="ai-preview-notice"><h1>Acesso restrito</h1>Solicite acesso ao Copilot Industrial para consultar relatórios.</section>;
  return <Preview key={JSON.stringify([user.id, sector?.id, sector?.generation])} user={user} sector={sector} />;
}
