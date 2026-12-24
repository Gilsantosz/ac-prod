import { useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { CalendarDays, Check, CheckCircle2, Clock3, Download, FileSpreadsheet, Info, LayoutGrid, Package, Target, TrendingUp } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { createGoalSummaryReport } from '@/lib/goalSummaryReport';
import { flowTotalNote, unitTotalLabel } from '@/lib/flowTotals';
import TelegramReportPart from '@/components/users/TelegramReportPart';
import SummaryTable from './SummaryTable';
import './reportBlock2.css';

const SAVED_PDF_COLUMNS = new Set(['cell', 'shift', 'unitLabel', 'target', 'realized', 'attainment', 'downtime']);
const fmt = value => value == null ? '—' : Number(value).toLocaleString('pt-BR', { maximumFractionDigits: 3 });
const fmtPercent = value => value == null ? '—' : Number(value).toLocaleString('pt-BR', { maximumFractionDigits: 1 });
function dateText(value) { return /^\d{4}-\d{2}-\d{2}$/.test(value || '') ? value.split('-').reverse().join('/') : '—'; }
function timestamp(value, timezone) { return value ? new Date(value).toLocaleString('pt-BR', { timeZone: timezone || 'America/Sao_Paulo' }) : null; }
function Progress({ value }) { return <span className="saved-report-progress"><i><b style={{ width: Math.min(100, Math.max(0, value || 0)) + '%' }} /></i><span>{value == null ? '—' : fmtPercent(value) + '%'}</span></span>; }

export default function SavedDailyReportView({ snapshot, deliveries = [], onOpenCurrent }) {
  const summary = snapshot.summary;
  const [selectedUnit, setSelectedUnit] = useState('');
  const [exporting, setExporting] = useState(null);
  const exportLock = useRef(false);
  const unit = summary?.totalsByUnit?.find(row => row.metric_unit === selectedUnit) || summary?.totalsByUnit?.[0];
  const matrix = (summary?.matrixByCell || []).filter(row => !unit || row.metric_unit === unit.metric_unit);
  const shifts = summary?.shifts || snapshot.filters.shifts;
  const totalForShift = shift => {
    // Relatório salvo antes da regra da última etapa não tem a marca: o rodapé continua como foi enviado.
    const quantities = matrix.filter(row => row.inTotal !== false).map(row => row.shifts?.[shift]?.realized);
    if (!quantities.length || quantities.some(value => value == null || value === '' || !Number.isFinite(Number(value)))) return null;
    return quantities.reduce((sum, value) => sum + Number(value), 0);
  };
  const liveParams = new URLSearchParams({ date: snapshot.productiveDate, sector: snapshot.sector.id });
  snapshot.filters.shifts.forEach(value => liveParams.append('shift', value));
  snapshot.filters.cells.forEach(value => liveParams.append('cell', value));
  const report = useMemo(() => {
    if (!summary) return null;
    const definition = createGoalSummaryReport({ date: snapshot.productiveDate,
      period: { from: snapshot.period.from, to: snapshot.period.to, title: 'Resumo Diário salvo', label: `Revisão ${snapshot.revision}`, filename: `resumo-salvo-${snapshot.reportId}` },
      shift: snapshot.filters.shifts, cell: snapshot.filters.cells, summary, generatedBy: snapshot.confirmedBy?.name || '' });
    // A saved report keeps the generation instant and values of its snapshot.
    // PDF selection is explicit; every column remains available to Excel.
    return { ...definition, generatedAt: snapshot.generatedAt,
      tables: definition.tables.map(table => table.id === 'daily-detail' ? { ...table,
        columns: table.columns.map(column => ({ ...column, pdf: SAVED_PDF_COLUMNS.has(column.key) })),
      } : table),
    };
  }, [snapshot, summary]);
  const download = async format => {
    if (!report || exportLock.current) return;
    exportLock.current = true; setExporting(format);
    try { const { exportReport } = await import('@/lib/reports/reportEngine'); await exportReport(report, format); toast.success(format === 'pdf' ? 'Relatório PDF gerado.' : 'Relatório Excel gerado.'); }
    catch (error) { toast.error(error?.message || 'Não foi possível gerar o relatório.'); }
    finally { exportLock.current = false; setExporting(null); }
  };
  const parts = deliveries.flatMap((delivery, deliveryIndex) => (delivery.telegram_parts || []).map(part => ({ ...part, deliveryIndex })));
  const messages = parts.filter(part => part.kind !== 'photo');
  const charts = parts.filter(part => part.kind === 'photo');
  const accepted = parts.filter(part => part.state === 'sent' && part.messageId != null);
  const complete = deliveries.length > 0 && deliveries.every(delivery => delivery.status === 'sent') && parts.length > 0 && accepted.length === parts.length;
  const totalDowntime = summary?.total?.downtime;
  // The saved snapshot contains cell totals, without a reason taxonomy. Preserve
  // those totals and explicitly identify the missing reason instead of guessing.
  const downtimeRows = (summary?.byCell || []).filter(row => row.downtime > 0).reduce((rows, row) => {
    const existing = rows.find(item => item.cell === row.cell);
    if (existing) existing.time += row.downtime;
    else rows.push({ cell: row.cell, time: row.downtime });
    return rows;
  }, []);
  const kpis = [
    { label: 'Produção total', value: fmt(unit?.realized), note: unitTotalLabel(unit) || 'Unidade não informada', Icon: Package, tone: 'green' },
    { label: 'Meta do dia', value: fmt(unit?.target), note: unitTotalLabel(unit) || 'Sem base comparável', Icon: Target, tone: 'blue', progress: true },
    { label: 'Eficiência global', value: unit?.efficiencyTarget == null ? '—' : fmtPercent(unit.efficiencyTarget) + '%', note: unit?.efficiencyTarget == null ? 'Sem base comparável' : 'Atingimento da meta na unidade selecionada', Icon: TrendingUp, tone: 'violet' },
    { label: 'Paradas totais', value: fmt(totalDowntime), suffix: 'min', note: totalDowntime == null ? 'Paradas não informadas' : 'Registradas no período', Icon: Clock3, tone: 'amber' },
  ];
  return <div className="lf-reference-page report-daily-page saved-block2">
    <header className="saved-block2-header"><span className="manual-page-icon"><LayoutGrid aria-hidden="true" /></span><div><p className="manual-eyebrow">Relatório salvo</p><h1 aria-label="Resumo Diário · relatório salvo">Resumo Diário</h1></div><div className="saved-snapshot-notice"><Info aria-hidden="true" /><span>Este relatório preserva os dados usados no envio.</span><Link to={`/resumo-diario?${liveParams}`} onClick={onOpenCurrent}>Ver dados atualizados deste período</Link></div></header>
    <div className="saved-block2-filters" aria-label="Contexto do relatório salvo">
      <label>Setor<span>{snapshot.sector.name}</span></label><label>Data produtiva<span><CalendarDays aria-hidden="true" />{dateText(snapshot.productiveDate)}</span></label><label>Revisão<span>v{snapshot.revision}</span></label><label>Turnos<span>{snapshot.filters.shifts.length === 3 ? 'Todos os turnos' : snapshot.filters.shifts.join(', ')}</span></label><label>Confirmado em<span><CalendarDays aria-hidden="true" />{timestamp(snapshot.generatedAt, snapshot.timezone) || 'Não informado'}</span></label>{snapshot.confirmedBy?.name && <label>por<span>{snapshot.confirmedBy.name}</span></label>}
    </div>
    {summary && <><section className="saved-block2-kpis" aria-label="Resumo de produção e metas">{kpis.map(({ label, value, note, suffix, Icon, tone, progress }) => <article key={label} data-tone={tone}><div><h2>{label}</h2><span><Icon aria-hidden="true" /></span></div><strong data-kpi={label}>{value}{suffix && <small>{suffix}</small>}</strong><p>{note}</p>{progress && <Progress value={unit?.efficiencyTarget} />}</article>)}</section>
    {(summary.totalsByUnit || []).length > 1 && <label className="saved-unit-select">Unidade dos indicadores<select aria-label="Unidade do relatório salvo" value={unit?.metric_unit || ''} onChange={event => setSelectedUnit(event.target.value)}>{summary.totalsByUnit.map(row => <option key={row.metric_unit} value={row.metric_unit}>{row.unitLabel}</option>)}</select><span>As unidades permanecem separadas.</span></label>}
    <div className="saved-block2-analysis"><section className="saved-block2-card saved-production-matrix"><h2>Produção por célula e turno</h2><div className="manual-report-table-wrap"><table aria-label="Produção salva por célula e turno"><thead><tr><th>Célula</th>{shifts.map(shift => <th key={shift}>{shift}</th>)}<th>Total</th><th>Meta</th><th>Ating. %</th></tr></thead><tbody>{matrix.map(row => <tr key={row.cell + row.metric_unit}><th scope="row">{row.cell}</th>{shifts.map(shift => <td key={shift}>{fmt(row.shifts?.[shift]?.realized)}</td>)}<td>{fmt(row.total?.realized)}</td><td>{fmt(row.total?.target)}</td><td><Progress value={row.total?.efficiencyTarget} /></td></tr>)}</tbody><tfoot><tr><th>Total · {unitTotalLabel(unit) || 'unidade'}</th>{shifts.map(shift => <td key={shift}>{fmt(totalForShift(shift))}</td>)}<td>{fmt(unit?.realized)}</td><td>{fmt(unit?.target)}</td><td><Progress value={unit?.efficiencyTarget} /></td></tr></tfoot></table>{!matrix.length && <p className="saved-empty-state">Nenhuma produção nesta unidade no relatório salvo.</p>}</div></section>
    <aside><section className="saved-block2-card saved-downtime"><h2>Resumo de paradas</h2><div className="manual-report-table-wrap"><table aria-label="Paradas do relatório salvo"><thead><tr><th>Célula</th><th>Tempo</th><th>%</th><th aria-label="Participação" /></tr></thead><tbody>{downtimeRows.map((row, index) => <tr key={row.cell}><th scope="row">{row.cell}</th><td>{fmt(row.time)} min</td><td>{totalDowntime > 0 ? fmtPercent(row.time / totalDowntime * 100) + '%' : '—'}</td><td><i className="saved-downtime-bar" data-tone={index % 5}><b style={{ width: Math.min(100, totalDowntime > 0 ? row.time / totalDowntime * 100 : 0) + '%' }} /></i></td></tr>)}</tbody><tfoot><tr><th>Total</th><td>{fmt(totalDowntime)} min</td><td>{totalDowntime > 0 ? '100%' : '—'}</td><td /></tr></tfoot></table></div><p>Motivos das paradas não constam neste relatório salvo.</p></section><div className="saved-block2-exports"><Button variant="outline" disabled={Boolean(exporting) || !report} onClick={() => download('pdf')}><Download aria-hidden="true" />{exporting === 'pdf' ? 'Gerando PDF…' : 'Exportar relatório (PDF)'}</Button><Button variant="outline" disabled={Boolean(exporting) || !report} onClick={() => download('xlsx')}><FileSpreadsheet aria-hidden="true" />{exporting === 'xlsx' ? 'Gerando XLSX…' : 'Exportar dados (XLSX)'}</Button></div></aside></div></>}
    {summary && <details className="saved-support-details" open={!matrix.length && Boolean(summary.byCell?.length)}><summary>Produção nas demais unidades e detalhes do relatório</summary><div className="saved-unit-details">{(summary.totalsByUnit || []).map(row => <article key={row.metric_unit}><h3>Realizado em {unitTotalLabel(row)}</h3><strong data-kpi={'Realizado em ' + row.unitLabel}>{fmt(row.realized)}</strong><p>Meta: {fmt(row.target)} {row.unitLabel} · {row.efficiencyTarget == null ? 'Sem base comparável' : fmtPercent(row.efficiencyTarget) + '%'}</p></article>)}</div><div className="saved-extra-tables"><SummaryTable title="Resumo por célula" rows={summary.byCell} keyField="cell" keyLabel="Célula" /><SummaryTable title="Resumo por turno" rows={summary.byShift} keyField="shift" keyLabel="Turno" note={flowTotalNote(summary.totalsByUnit?.find(row => row.totalStage)?.totalStage)} /></div></details>}
    <section className="saved-block2-card saved-telegram"><h2>Entrega ao Telegram</h2><div className="saved-telegram-grid"><article className="saved-telegram-status"><CheckCircle2 aria-hidden="true" data-confirmed={complete} /><div><h3>{complete ? 'Relatório enviado com sucesso' : 'Registro de entrega preservado'}</h3>{deliveries.map((delivery, index) => <p key={delivery.id || index}>{delivery.status === 'sent' ? 'Entrega confirmada' : delivery.status ? `Situação: ${delivery.status}` : 'Situação de entrega não informada'}{delivery.sent_at ? ` em ${timestamp(delivery.sent_at, snapshot.timezone)}` : ''}{delivery.destination_snapshot?.name ? ` · ${delivery.destination_snapshot.name}` : ''}</p>)}{!deliveries.length && <p>Nenhum comprovante de entrega disponível.</p>}</div></article><article><h3>Mensagem enviada</h3>{messages.length ? messages.map(part => <TelegramReportPart key={`${part.deliveryIndex}-${part.index}`} part={part} snapshot={snapshot} />) : <p className="saved-empty-state">Mensagem não disponível no registro.</p>}</article><article><h3>Gráfico enviado</h3>{charts.length ? charts.map(part => <TelegramReportPart key={`${part.deliveryIndex}-${part.index}`} part={part} snapshot={snapshot} />) : <p className="saved-empty-state">Nenhum gráfico preservado neste envio.</p>}</article><article className="saved-telegram-receipt"><h3>Comprovante de entrega</h3><div><Check aria-hidden="true" data-confirmed={accepted.length > 0} /><div><strong>{accepted.length ? `${accepted.length} parte(s) aceita(s)` : 'Aceite não confirmado'}</strong><p>{accepted.length ? 'Pelo Telegram' : 'Sem identificador de aceite no registro'}</p>{accepted.map(part => <p key={`${part.deliveryIndex}-${part.index}`}>{part.kind === 'photo' ? 'Gráfico' : 'Mensagem'} · {part.messageId}</p>)}</div></div></article></div></section>
  </div>;
}
