import { useEffect, useRef, useState } from 'react';
import { Download, Send, FileText, ClipboardList, Lightbulb, ChartNoAxesCombined, Box, AlertCircle, AlertTriangle, Info, ChevronLeft, ChevronRight, Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { IndustrialEmptyState } from '@/components/industrial';
import AiInsightCards, { AiReportSupport } from './AiInsightCards';
import '@/styles/ai-operational-preview-v3.css';

const PAGE_SIZE = 10;
const FORMATS = { pdf: 'PDF', xlsx: 'Excel', csv: 'CSV', html: 'HTML' };
const CELL_COLORS = ['#00c77c','#168fff','#08bce9','#01b5dd','#b661ee','#ee32a3','#ff9d00'];
const LOT_STATUSES = {
  closed: ['Concluído','green'], finalized: ['Finalizado','green'],
  planned: ['Planejado','muted'], pending: ['Aguardando','amber'], released: ['Liberado','blue'],
  in_progress: ['Em produção','blue'], in_production: ['Em produção','blue'], partial: ['Parcial','amber'],
  blocked: ['Bloqueado','red'], delayed: ['Em atraso','amber'], completed: ['Concluído','green'],
  ready_to_pack: ['Pronto para embalar','green'], packed: ['Embalado','green'],
  waiting_shipping: ['Aguardando expedição','amber'], shipped: ['Expedido','green'], cancelled: ['Cancelado','muted'],
};
const STAGES = { imported:'Importado', released:'Liberado', cut:'Corte', edge:'Bordo', drilling:'Furação', cnc:'Usinagem', joinery:'Marcenaria', separation:'Separação', packaging:'Embalagem', waiting_shipping:'Aguardando expedição', shipping:'Expedição', completed:'Finalizado' };
const number = value => Number(value).toLocaleString('pt-BR', { maximumFractionDigits: 1 });
const validNumber = value => value != null && value !== '' && Number.isFinite(Number(value));
const date = value => { const parsed = new Date(value); return Number.isNaN(parsed.getTime()) ? 'Data não informada' : parsed.toLocaleString('pt-BR'); };

export default function AiReportPreview({ report, onExport, onEmail }) {
  const [page, setPage] = useState(0);
  const [showAllCells, setShowAllCells] = useState(false);
  const [showInsights, setShowInsights] = useState(false);
  const [showActions, setShowActions] = useState(false);
  const [format, setFormat] = useState(report?.format in FORMATS ? report.format : 'pdf');
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState('');
  const exportLock = useRef(false);
  const previewRoot = useRef(null);
  useEffect(() => {
    if (report?.id || report?.mode === 'preview') previewRoot.current?.closest('[data-app-scroll]')?.scrollTo?.({ top: 0, behavior: 'auto' });
  }, [report?.id, report?.mode]);
  useEffect(() => { setPage(0); setShowAllCells(false); setShowInsights(false); setShowActions(false); setFormat(report?.format in FORMATS ? report.format : 'pdf'); setExportError(''); }, [report?.id, report?.traceId, report?.format]);
  if (!report) return <IndustrialEmptyState title="Nenhum relatório gerado" description="Preencha os filtros e gere uma análise para visualizar os indicadores." icon={FileText} />;
  const consulting = report.mode === 'preview';
  const analysis = report.analysis || {};
  const insights = analysis.insights || [];
  const recommendations = analysis.recommendations || [];
  const cells = analysis.byCell || [];
  const lots = report.context?.lots || [];
  const pageCount = Math.max(1, Math.ceil(lots.length / PAGE_SIZE));
  const currentPage = Math.min(page, pageCount - 1);
  const pageLots = lots.slice(currentPage * PAGE_SIZE, (currentPage + 1) * PAGE_SIZE);
  const warnings = report.context?.warnings || [];
  const sources = report.context?.sources;
  const missingLots = Array.isArray(sources) && !sources.includes('production_lots');
  const missingOccurrences = Array.isArray(sources) && !sources.includes('occurrences');
  const units = [...new Set((report.context?.entries || []).map(entry => entry.metric_unit || ''))];
  const unit = units.length === 1 ? ({ pieces: 'peças', m2: 'm²', meters: 'm' })[units[0]] || '' : '';
  const showRecommendations = report.options?.includeRecommendations !== false;
  const panelCount = 1 + Number(showRecommendations) + Number(Boolean(report.options?.includeCharts));
  const exportReport = async () => {
    if (exportLock.current || !onExport) return;
    exportLock.current = true; setExporting(true); setExportError('');
    try { await onExport(format); }
    catch (error) { setExportError(error.message || 'Não foi possível baixar o relatório. Tente novamente.'); }
    finally { exportLock.current = false; setExporting(false); }
  };
  return <div ref={previewRoot} className="ai-operational-preview">
    <section className="ai-operational-document" aria-label={consulting ? 'Prévia do período' : 'Documento gerado'}>
      <span className="ai-operational-file-icon" aria-hidden="true"><FileText /></span>
      <div className="ai-operational-document-title"><h2>{report.title}</h2><p>{consulting ? 'Consultado em' : 'Gerado em'} {date(report.generatedAt)}<span aria-hidden="true"> | </span><span>{consulting ? 'Prévia · sem registro no histórico' : 'Rastreio: ' + (report.traceId || 'Não informado')}</span></p></div>
      <div className="ai-operational-document-actions">
        <select aria-label="Formato para baixar o relatório" value={format} disabled={exporting} onChange={event => setFormat(event.target.value)}>{Object.entries(FORMATS).map(([value,label]) => <option value={value} key={value}>{label}</option>)}</select>
        <Button variant="outline" onClick={onEmail} disabled={!report.jobId || !onEmail} title={report.jobId ? 'Escolher destinatários e conferir o envio' : 'O envio estará disponível quando o relatório for salvo no histórico.'}><Send />Enviar</Button>
        <Button onClick={exportReport} disabled={exporting || !onExport}>{exporting ? <Loader2 className="animate-spin" /> : <Download />}{exporting ? 'Preparando...' : 'Baixar'}</Button>
      </div>
    </section>
    {warnings.length > 0 && <p role="status" className="ai-operational-warning"><AlertTriangle />Cobertura parcial: {warnings.join(' ')}</p>}
    {exportError && <p role="alert" className="ai-operational-warning">{exportError}</p>}
    <AiInsightCards analysis={analysis} missingLots={missingLots} missingOccurrences={missingOccurrences} unit={unit} />
    <div className="ai-operational-panels" data-panel-count={panelCount}>
      <section className="ai-operational-panel"><h3><ClipboardList />Leitura operacional</h3><div className="ai-operational-observations">
        {(showInsights ? insights : insights.slice(0,3)).map((item,index) => { const tone = item.severity === 'critical' ? 'red' : item.severity === 'warning' ? 'amber' : 'blue'; const Icon = tone === 'red' ? AlertCircle : tone === 'amber' ? AlertTriangle : Info; return <article key={`${item.title}-${index}`}><span className="ai-operational-severity" data-tone={tone}><Icon />{tone === 'red' ? 'Crítico' : tone === 'amber' ? 'Atenção' : 'Informativo'}</span><div><h4>{item.title}</h4>{item.detail && <p>{item.detail}</p>}</div></article>; })}
        {insights.length > 3 && <Button type="button" variant="ghost" className="ai-operational-show-all" onClick={()=>setShowInsights(value=>!value)}>{showInsights ? 'Mostrar menos observações' : `Ver todas as ${insights.length} observações`}</Button>}
        {!insights.length && <p className="ai-operational-empty">Nenhuma observação disponível neste relatório.</p>}
      </div></section>
      {showRecommendations && <section className="ai-operational-panel"><h3><Lightbulb />Ações sugeridas</h3><ol className="ai-operational-recommendations">{(showActions ? recommendations : recommendations.slice(0,4)).map((item,index) => <li key={`${index}-${item}`}><span>{index+1}</span><p>{item}</p></li>)}</ol>{recommendations.length > 4 && <Button type="button" variant="ghost" className="ai-operational-show-all" onClick={()=>setShowActions(value=>!value)}>{showActions ? 'Mostrar menos ações' : `Ver todas as ${recommendations.length} ações`}</Button>}{!recommendations.length && <p className="ai-operational-empty">Nenhuma ação sugerida no recorte analisado.</p>}</section>}
      {report.options?.includeCharts && <section className="ai-operational-panel"><h3><ChartNoAxesCombined />Eficiência por célula</h3><div className="ai-operational-cell-bars">{(showAllCells ? cells : cells.slice(0,7)).map((cell,index) => <div key={`${cell.cell}-${index}`}><span title={cell.cell}>{cell.cell || 'Célula não informada'}</span><span className="ai-operational-track" aria-hidden="true"><i style={{ width: `${validNumber(cell.efficiency) && Number(cell.target) > 0 ? Math.min(100,Math.max(0,Number(cell.efficiency))) : 0}%`, background:CELL_COLORS[index % CELL_COLORS.length] }} /></span><strong>{validNumber(cell.efficiency) && Number(cell.target) > 0 ? `${number(cell.efficiency)}%` : '—'}</strong></div>)}</div>{!cells.length && <p className="ai-operational-empty">Sem dados por célula neste recorte.</p>}{cells.length > 7 && <Button variant="ghost" className="ai-operational-show-all" onClick={() => setShowAllCells(value => !value)}>{showAllCells ? 'Mostrar menos células' : `Ver todas as ${cells.length} células`}</Button>}</section>}
    </div>
    {report.options?.includeLots && <section className="ai-operational-panel ai-operational-lots"><h3><Box />Lotes no escopo do relatório <span>{missingLots ? '—' : lots.length.toLocaleString('pt-BR')}</span></h3><div className="ai-operational-table-scroll"><table><caption className="sr-only">Carga, lotes, pedidos, clientes, etapa atual, status e progresso do relatório gerado</caption><thead><tr>{['Carga','Lote','Pedido','Cliente','Etapa atual','Status','Progresso'].map(label => <th key={label}>{label}</th>)}</tr></thead><tbody>{pageLots.map((lot,index) => { const status = LOT_STATUSES[lot.status] || [lot.status || 'Não informado','muted']; const progress = validNumber(lot.progress_percent) ? Number(lot.progress_percent) : null; return <tr key={lot.id || `${lot.lot_code}-${index}`}><td>{lot.load_number || lot.production_orders?.load_number || 'Não informada'}</td><th scope="row">{lot.general_lot_code || lot.lot_code || 'Não informado'}</th><td>{lot.production_orders?.order_code || lot.order_number || '—'}</td><td>{lot.production_orders?.customer_name || lot.customer_name || '—'}</td><td>{STAGES[lot.current_stage] || lot.current_stage || '—'}</td><td><span className="ai-operational-lot-status" data-tone={status[1]}><i />{status[0]}</span></td><td><div className="ai-operational-lot-progress" data-tone={status[1]}><span className="ai-operational-track" aria-hidden="true"><i style={{ width:`${progress == null ? 0 : Math.min(100,Math.max(0,progress))}%` }} /></span><strong>{progress == null ? '—' : `${number(progress)}%`}</strong></div></td></tr>; })}{!lots.length && <tr><td colSpan={7} className="ai-operational-empty">{missingLots ? 'A fonte de lotes não respondeu para este relatório.' : 'Nenhum lote encontrado nos filtros deste relatório.'}</td></tr>}</tbody></table></div>
      {consulting && <p className="ai-operational-lot-scope">Lotes vinculados aos apontamentos, ocorrências ou não conformidades das células no período selecionado.</p>}
      {lots.length > PAGE_SIZE && <nav className="ai-operational-pagination" aria-label="Páginas dos lotes do relatório"><span>{currentPage * PAGE_SIZE + 1}–{Math.min((currentPage+1)*PAGE_SIZE,lots.length)} de {lots.length} lotes</span><div><Button variant="outline" size="sm" aria-label="Página anterior dos lotes" disabled={currentPage === 0} onClick={() => setPage(currentPage-1)}><ChevronLeft /></Button><span>Página {currentPage+1} de {pageCount}</span><Button variant="outline" size="sm" aria-label="Próxima página dos lotes" disabled={currentPage+1 >= pageCount} onClick={() => setPage(currentPage+1)}><ChevronRight /></Button></div></nav>}
    </section>}
    <AiReportSupport analysis={analysis} missingLots={missingLots} />
    {report.persistenceWarning && <p role="status" className="ai-operational-warning"><Info />O relatório está disponível nesta prévia, mas não foi salvo no histórico. Você pode baixá-lo e tentar gerar novamente para habilitar o envio.</p>}
  </div>;
}
