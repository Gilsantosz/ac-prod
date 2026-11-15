import { useCallback, useMemo } from 'react';
import { ChevronDown, FileCheck2 } from 'lucide-react';
import { formatMetric } from '@/lib/operationalAnalysis';
import { isTransientDashboardCompletionError } from '@/lib/dashboardExternalCompletionQuery';
import { DEFAULT_SHEET_MM, cuttingSheetEquivalents, splitSheetLeftover } from '@/lib/dashboardExternalCompletion';

const cellName = (value) => String(value || '').trim().replace(/\s+/g, ' ');
const number = (value) => value !== null && value !== undefined && value !== '' && Number.isFinite(Number(value)) ? Number(value) : null;
const displayed = (value, unit) => number(value) === null ? 'A medir' : `${Number(value).toLocaleString('pt-BR', { maximumFractionDigits: 3 })} ${unit}`;

export default function DashboardExternalCompletionNotice({ metrics, period, filters = {}, error, loading }) {
  const inPeriod = useCallback((row) => row.date >= period.from && row.date <= period.to
    && (!filters.cell || filters.cell === 'all' || cellName(row.cell || row.cell_name) === cellName(filters.cell)), [period.from, period.to, filters.cell]);
  const allShifts = !filters.shift || filters.shift === 'all';
  const rows = (metrics?.entries || []).filter(inPeriod);
  const cutting = useMemo(() => {
    const groups = new Map();
    for (const row of (metrics?.cutting || []).filter(inPeriod)) {
      const key = JSON.stringify([row.material, row.thickness_mm, row.sheet_width_mm, row.sheet_height_mm]);
      const total = groups.get(key) || { ...row, pieces_quantity: 0, area_m2: 0, sheet_equivalents: 0, area_known_pieces: 0, sheet_known_pieces: 0 };
      for (const field of ['pieces_quantity', 'area_m2', 'sheet_equivalents', 'area_known_pieces', 'sheet_known_pieces']) total[field] += number(row[field]) || 0;
      groups.set(key, total);
    }
    return [...groups.values()];
  }, [metrics, inPeriod]);
  if (error) return <div role="alert" className="rounded-xl border border-amber-500/40 bg-amber-500/5 px-3 py-2 text-sm">
    {metrics ? 'As baixas exibidas são da última consulta concluída.' : 'Baixas por CSV e encerramento administrativo pendentes.'}{' '}
    Os percentuais consolidados estão suspensos até a confirmação.{' '}
    {isTransientDashboardCompletionError(error) ? 'O Painel vai tentar novamente.' : 'Use Atualizar para tentar novamente.'}
  </div>;
  if (!rows.length && !metrics?.warnings?.length) return loading ? <p role="status" className="text-xs text-muted-foreground">Conferindo baixas confirmadas…</p> : null;
  const meters = rows.filter((row) => row.metric_unit === 'meters');
  // A fully unmeasured drawing group has no meter row. Its pieces must still
  // participate in coverage, otherwise a known subset looks complete.
  const edgePieces = rows.filter((row) => row.metric_unit === 'pieces' && row.process_step === 'edge');
  const expectedB1 = (edgePieces.length ? edgePieces : meters).reduce((sum, row) => sum + Number(row.pieces_quantity || 0), 0);
  const measuredB1 = edgePieces.length ? edgePieces.reduce((sum, row) => sum + Number(row.edge_known_pieces || 0), 0)
    : expectedB1 - meters.reduce((sum, row) => sum + Number(row.unmeasured_pieces || 0), 0);
  const unmeasuredB1 = Math.max(0, expectedB1 - measuredB1);
  return <section aria-label="Origem das baixas confirmadas" className="rounded-xl border border-border/60 bg-card/40 text-xs text-muted-foreground">
    <details className="group/csv">
      <summary className="flex cursor-pointer list-none items-center gap-2 rounded-xl px-3 py-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring [&::-webkit-details-marker]:hidden"><FileCheck2 className="h-3.5 w-3.5 shrink-0" /><span>Informações das baixas confirmadas</span><ChevronDown aria-hidden="true" className="ml-auto h-3.5 w-3.5 shrink-0 transition-transform group-open/csv:rotate-180" /></summary>
      <div className="space-y-2 border-t border-border/60 p-3">
    <p>Os cards e gráficos somam os apontamentos às conclusões auditadas por CSV ou encerramento administrativo, sem repetir a mesma peça e etapa. Uma peça pode aparecer em várias células; o total entre células representa operações concluídas.</p>
    <p className="text-muted-foreground">Nessas baixas, data e hora indicam a confirmação, no fuso de São Paulo. Essa confirmação não informa quando a fabricação ocorreu, operador, turno, paradas ou refugo. OEE, qualidade e alertas de produtividade usam apenas os apontamentos.</p>
    {!allShifts && <p className="font-medium">O turno selecionado exclui as baixas confirmadas, pois essas confirmações não informam o turno.</p>}
    {allShifts && rows.length > 0 && <p>Baixas por CSV e encerramento administrativo aparecem com o turno não informado no gráfico de turnos. No atingimento, o total do dia da célula é comparado com a soma das metas de todos os turnos da mesma unidade.</p>}
    {allShifts && expectedB1 > 0 && <p className={unmeasuredB1 > 0 ? 'text-amber-800 dark:text-amber-200' : ''}><strong>Bordo B1: {formatMetric(measuredB1)} de {formatMetric(expectedB1)} peças com desenho medido.</strong> {unmeasuredB1 > 0 ? `${formatMetric(unmeasuredB1)} peças sem desenho ou sem B1 contam 0 m até o desenho com B1 ser conferido.` : 'Somente os lados B1 detectados ou conferidos são somados.'}</p>}
    {allShifts && cutting.length > 0 && <details className="border-t border-sky-500/20 pt-2">
      <summary className="cursor-pointer font-medium">Corte: área das peças, chapas equivalentes e sobra por material e formato</summary>
      <p className="my-2 text-xs text-muted-foreground">Área = medidas reais das peças. Chapas equivalentes = área das peças ÷ área da chapa do PCP ({formatMetric(DEFAULT_SHEET_MM.width)} × {formatMetric(DEFAULT_SHEET_MM.height)} mm quando o PCP não informa). Uma chapa inteira conta quando a área soma uma chapa; o restante é a sobra. Entra nas metas em chapas do Corte; não é o consumo real nem a otimização do plano de corte.</p>
      <div className="max-h-72 overflow-auto"><table className="w-full text-left text-xs"><thead><tr>{['Material e formato', 'Peças', 'Área', 'Chapas equivalentes', 'Chapas inteiras e sobra'].map((label) => <th key={label} className="p-2 border-b border-border">{label}</th>)}</tr></thead><tbody>{cutting.map((row, index) => <tr key={index}>
        <td className="p-2 border-b border-border/40"><strong>{row.material || 'Material não informado'}</strong><p className="text-muted-foreground">{number(row.sheet_width_mm) > 0 && number(row.sheet_height_mm) > 0 ? `${formatMetric(row.sheet_width_mm)} × ${formatMetric(row.sheet_height_mm)}${number(row.thickness_mm) > 0 ? ` × ${formatMetric(row.thickness_mm)}` : ''} mm` : 'Formato da chapa não identificado'}</p></td>
        <td className="p-2 tabular-nums">{formatMetric(row.pieces_quantity)}</td>
        <td className="p-2 tabular-nums">{row.area_known_pieces > 0 ? displayed(row.area_m2, 'm²') : 'A medir'}<p className="text-muted-foreground">{formatMetric(row.area_known_pieces)} peças medidas</p></td>
        <td className="p-2 tabular-nums">{row.area_known_pieces > 0 ? displayed(cuttingSheetEquivalents(row), 'eq.') : 'A medir'}<p className="text-muted-foreground">{row.sheet_known_pieces < row.area_known_pieces ? `${formatMetric(row.area_known_pieces - row.sheet_known_pieces)} peças pela chapa padrão` : `${formatMetric(row.sheet_known_pieces)} peças pelo formato do PCP`}</p></td>
        <td className="p-2 tabular-nums">{row.area_known_pieces > 0 ? (() => { const { whole, leftover } = splitSheetLeftover(cuttingSheetEquivalents(row)); return <>{formatMetric(whole)} inteira(s)<p className="text-muted-foreground">Sobra: {leftover.toLocaleString('pt-BR', { maximumFractionDigits: 2 })} chapa</p></>; })() : 'A medir'}</td>
      </tr>)}</tbody></table></div>
    </details>}
    {metrics?.warnings?.length > 0 && <details className="border-t border-sky-500/20 pt-2"><summary className="cursor-pointer font-medium">Ressalvas da base auditada</summary><ul className="list-disc pl-5 mt-2 space-y-1">{metrics.warnings.map((warning, index) => <li key={index}>{typeof warning === 'string' ? warning : warning.message || warning.code || 'Parcela não somada por falta de associação inequívoca.'}</li>)}</ul></details>}
      </div>
    </details>
  </section>;
}
