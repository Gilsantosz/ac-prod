import { useMemo } from 'react';
import LeoLogo from '@/components/ui/LeoLogo';
import { createManualDailyReportExport } from '@/lib/manualDailyReportExport';
const valueText = value => value == null || value === '' ? '—' : typeof value === 'number' ? value.toLocaleString('pt-BR', { maximumFractionDigits: 3 }) : String(value);

// The on-screen document uses the same definition as the existing export,
// keeping selected shifts, totals, absences and goals aligned with its files.
export default function ManualReportDocument({ report, options }) {
  const definition = useMemo(() => createManualDailyReportExport(report, options), [report, options]);
  return <article className="manual-document-sheet"><header><LeoLogo size="sm" /><div><h3>{definition.title}</h3><p>{definition.subtitle}</p></div><div><strong>{report.date.split('-').reverse().join('/')}</strong><p>{options.messageMode === 'day' ? 'Dia consolidado' : options.messageMode === 'lots' ? options.position ? `Posição de ${options.position}` : 'Por etapa produtiva' : report.shift}</p></div></header>
    {definition.tables.map(table => <section key={table.id}><h4>{table.title}</h4><div className="manual-report-table-wrap"><table><thead><tr>{table.columns.map(column => <th key={column.key}>{column.label}</th>)}</tr></thead><tbody>{table.rows.map((row, index) => <tr key={index}>{table.columns.map(column => <td key={column.key}>{valueText(row[column.key])}</td>)}</tr>)}{!table.rows.length && <tr><td colSpan={table.columns.length}>Nenhum registro informado.</td></tr>}</tbody></table></div></section>)}
  </article>;
}
