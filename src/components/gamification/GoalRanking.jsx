import { unitTotalLabel } from '@/lib/flowTotals';
import { useEffect, useMemo, useState } from 'react';
import {
  Target,
  RefreshCw,
  BarChart3,
  Percent,
  Info,
  BookOpen,
} from 'lucide-react';
import { CellIcon, ShiftLabel } from '@/components/daily/DailyTableElements';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { useGoalProgressData } from '@/hooks/useGoalProgressData';
import { analyzeGoalProgress, goalProgressRanking } from '@/lib/goalProgress';

const fmt = (value) =>
  value == null
    ? '—'
    : Number(value).toLocaleString('pt-BR', { maximumFractionDigits: 3 });
export default function GoalRanking({ month }) {
  const period = useMemo(
    () => ({
      from: `${month}-01`,
      to: new Date(
        Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0, 12),
      )
        .toISOString()
        .slice(0, 10),
    }),
    [month],
  );
  const data = useGoalProgressData(period.from, period.to);
  const analysis = useMemo(
    () =>
      analyzeGoalProgress(data.entries, data.context, {
        period,
        status: data.status,
      }),
    [data.entries, data.context, period, data.status],
  );
  const [unit, setUnit] = useState('pieces');
  const [cell, setCell] = useState('all');
  const units = analysis.units;
  const cells = [...new Set(analysis.goalBuckets.map((b) => b.cell))].sort();
  useEffect(() => {
    if (units.length && !units.some((u) => u.key === unit))
      setUnit(units.find((u) => u.count > 0)?.key || units[0].key);
  }, [units, unit]);
  useEffect(() => {
    if (cell !== 'all' && !cells.includes(cell)) setCell('all');
  }, [cells, cell]);
  const rows = useMemo(
    () =>
      goalProgressRanking(analysis).filter(
        (r) => r.metric_unit === unit && (cell === 'all' || r.cell === cell),
      ),
    [analysis, cell, unit],
  );
  // Todas as células: em peças o total é o da última etapa; a mesma peça passa por todas.
  const total = cell === 'all' ? units.find((u) => u.key === unit) : null;
  const totalStage = total?.totalStage;
  const counted = totalStage
    ? rows.filter((r) => analysis.goalBuckets.some((b) => b.cell === r.cell && b.metric_unit === unit && b.inTotal !== false))
    : rows;
  const known = counted.length > 0 && counted.every((r) => r.comparable);
  const target = counted.reduce((sum, row) => sum + (row.target || 0), 0);
  const realized = counted.reduce((sum, row) => sum + row.realized, 0);
  const unitCaption = unitTotalLabel({ totalStage, unitLabel: units.find((u) => u.key === unit)?.unitLabel || 'peças' });
  const refresh = () => data.refresh().catch(() => {});
  return (
    <section
      aria-label="Metas e conquistas sincronizadas"
      className="gamification-panel space-y-4"
      data-testid="goal-ranking"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="gamification-section-heading">
          <span className="gamification-section-icon">
            <Target size={23} />
          </span>
          <div>
            <h2 className="flex flex-wrap items-center gap-2 text-lg font-bold text-foreground">
              Metas e conquistas{' '}
              <span className="gamification-current-badge">
                Cadastro vigente
              </span>
            </h2>
            <p className="mt-1 text-xs text-muted-foreground">
              Meta integral do mês por célula, turno e unidade. Mesma base de
              cálculo do Painel e do Resumo Diário.
            </p>
          </div>
        </div>
        <Button
          variant="outline"
          size="sm"
          onClick={refresh}
          disabled={data.isFetching}
          className="gap-2"
        >
          <RefreshCw
            className={`h-4 w-4 ${data.isFetching ? 'animate-spin' : ''}`}
          />
          Atualizar metas
        </Button>
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="text-xs font-semibold text-foreground">
          Célula das metas
          <select
            aria-label="Célula das metas"
            value={cell}
            onChange={(e) => setCell(e.target.value)}
            className="mt-1 block h-10 w-full rounded-xl border border-input bg-background px-3 text-sm"
          >
            <option value="all">Todas as células autorizadas</option>
            {cells.map((c) => (
              <option key={c}>{c}</option>
            ))}
          </select>
        </label>
        <label className="text-xs font-semibold text-foreground">
          Unidade das metas
          <select
            aria-label="Unidade das metas"
            value={unit}
            onChange={(e) => setUnit(e.target.value)}
            className="mt-1 block h-10 w-full rounded-xl border border-input bg-background px-3 text-sm"
          >
            {units.length ? (
              units.map((u) => (
                <option key={u.key} value={u.key}>
                  {u.unitLabel}
                </option>
              ))
            ) : (
              <option value="pieces">peças</option>
            )}
          </select>
        </label>
      </div>
      {data.status !== 'ready' ? (
        <div
          role={data.error ? 'alert' : 'status'}
          className="rounded-xl border border-border bg-card p-4 text-sm text-muted-foreground"
        >
          {data.error
            ? 'Não foi possível confirmar produção, metas e calendário. Os percentuais estão suspensos.'
            : 'Carregando produção e metas vigentes...'}{' '}
          {data.error && (
            <Button size="sm" variant="outline" onClick={refresh}>
              Tentar novamente
            </Button>
          )}
        </div>
      ) : (
        <>
          <div className="grid gap-3 sm:grid-cols-3">
            {[
              [
                'Meta vigente do mês',
                counted.some((r) => r.hasGoal) ? fmt(target) : '—',
                Target,
                unitCaption,
              ],
              [
                'Produção registrada',
                fmt(realized),
                BarChart3,
                unitCaption,
              ],
              [
                'Atingimento da meta',
                known && target > 0 && counted.some((r) => r.entries > 0)
                  ? `${fmt((realized / target) * 100)}%`
                  : '—',
                Percent,
                known && counted.some((r) => r.entries > 0)
                  ? 'Meta × produzido'
                  : 'Sem base comparável',
              ],
            ].map(([label, value, Icon, caption]) => (
              <Card key={label} className="gamification-metric bg-card p-4">
                <Icon className="gamification-metric-icon" />
                <div>
                  <p className="text-xs text-muted-foreground">{label}</p>
                  <p className="mt-1 text-2xl font-extrabold tabular-nums text-foreground">
                    {value}
                  </p>
                  <p className="text-xs text-muted-foreground">{caption}</p>
                </div>
              </Card>
            ))}
          </div>
          <Card className="gamification-table overflow-hidden bg-card">
            <Table aria-label="Ranking de metas vigentes">
              <TableHeader>
                <TableRow>
                  {[
                    '#',
                    'Célula / turno',
                    'Unidade',
                    'Meta vigente',
                    'Realizado',
                    'Falta para a meta',
                    'Atingimento',
                    'Pontos',
                    'Conquistas',
                  ].map((label) => (
                    <TableHead key={label}>{label}</TableHead>
                  ))}
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.length ? (
                  rows.map((row, i) => (
                    <TableRow key={row.key}>
                      <TableCell>{i + 1}</TableCell>
                      <TableCell className="min-w-[160px]">
                        <div className="flex items-center gap-2">
                          <CellIcon
                            cell={row.cell}
                            className="h-8 w-8 shrink-0"
                            iconClassName="h-4 w-4"
                          />
                          <div>
                            <p className="font-semibold">{row.cell}</p>
                            <ShiftLabel shift={row.shift} />
                          </div>
                        </div>
                      </TableCell>
                      <TableCell>{row.unitLabel}</TableCell>
                      <TableCell className="gamification-target">
                        {fmt(row.target)}
                      </TableCell>
                      <TableCell>{fmt(row.realized)}</TableCell>
                      <TableCell>
                        {row.comparable
                          ? fmt(Math.max(0, row.target - row.realized))
                          : '—'}
                      </TableCell>
                      <TableCell>
                        {row.attainment == null ? (
                          <span className="text-muted-foreground">
                            {row.measurementPending
                              ? 'Medição pendente'
                              : row.target === 0
                                ? 'Meta zerada'
                                : 'Sem base comparável'}
                          </span>
                        ) : (
                          `${fmt(row.attainment)}%`
                        )}
                      </TableCell>
                      <TableCell>{fmt(row.points)}</TableCell>
                      <TableCell>{row.badges.join(' · ') || '—'}</TableCell>
                    </TableRow>
                  ))
                ) : (
                  <TableRow>
                    <TableCell
                      colSpan={9}
                      className="py-8 text-center text-muted-foreground"
                    >
                      Nenhum apontamento ou meta aplicável aos filtros.
                    </TableCell>
                  </TableRow>
                )}
              </TableBody>
            </Table>
          </Card>
          {rows.some((row) => !row.qualityAvailable) && (
            <div className="gamification-info flex items-center gap-2 rounded-xl p-3 text-xs">
              <Info size={17} className="shrink-0" />
              Bônus de qualidade indisponível: falta base em peças.
            </div>
          )}
          <details className="gamification-rules rounded-xl border border-border p-3 text-xs leading-relaxed text-muted-foreground">
            <summary className="flex cursor-pointer items-center gap-2 font-medium text-foreground">
              <BookOpen size={17} />
              Como as metas e os pontos são calculados
            </summary>
            <p className="mt-3">
              Uma meta conta uma vez por dia/célula/turno/unidade, e permanece
              vigente até a próxima data cadastrada. Alterá-la recalcula
              atingimento, saldo, pontos e conquistas — não regrava produção. O
              calendário cadastrado prevalece sobre o padrão de segunda a sexta.
              Metas zeradas, ausentes ou unidades sem medição não geram um
              percentual fictício. Pontos: 100 por dia na meta, bônus de 30/15
              por refugo de até 1%/2% somente com produção e refugo em peças;
              abaixo da meta, 80 pontos proporcionais. Dias planejados sem
              produção interrompem a sequência. As metas são da célula, não de
              cada pessoa: os rankings de operador, dupla e equipe acima
              continuam medindo volume, sem multiplicar a meta pelo número de
              integrantes.
            </p>
          </details>
          <p className="text-[11px] text-muted-foreground">
            Metas e produção confirmadas às{' '}
            {data.updatedAt
              ? new Date(data.updatedAt).toLocaleTimeString('pt-BR')
              : '—'}
            {data.isFetching ? ' · atualizando...' : ''}. Mês completo, sem
            limite de 2.000 apontamentos.
          </p>
        </>
      )}
    </section>
  );
}
