import { useEffect, useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  RefreshCw,
  Trophy,
  Users,
  Info,
  AlertTriangle,
  BarChart3,
  UserRound,
} from 'lucide-react';
import { CellIcon } from '@/components/daily/DailyTableElements';
import { useAuth } from '@/lib/AuthContext';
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
import {
  buildProductionRankings,
  fetchGamificationProduction,
  GAMIFICATION_MODES,
  GAMIFICATION_UNITS,
} from '@/lib/gamificationProduction';

const fmt = (value) =>
  Number(value || 0).toLocaleString('pt-BR', { maximumFractionDigits: 3 });
export default function ProductionLeaderboard({ month }) {
  const { user } = useAuth();
  const [mode, setMode] = useState('cell');
  const [operatorOrder, setOperatorOrder] = useState('solo');
  const [cell, setCell] = useState('all');
  const [unit, setUnit] = useState('pieces');
  const query = useQuery({
    queryKey: [
      'gamification-production-teams',
      user?.id,
      user?.permission_version,
      month,
    ],
    queryFn: ({ signal }) => fetchGamificationProduction(month, signal),
    enabled: Boolean(user?.id),
    staleTime: 15_000,
    refetchInterval: 30_000,
    refetchIntervalInBackground: false,
    retry: 1,
  });
  // Failed authorization/refresh must not leave an earlier authorized ranking visible.
  const groups = !query.isError && user?.id ? query.data?.groups || [] : [];
  const cells = useMemo(
    () =>
      [...new Map(groups.map((g) => [g.cell_key, g.cell])).entries()].sort(
        (a, b) => a[1].localeCompare(b[1], 'pt-BR'),
      ),
    [groups],
  );
  const units = useMemo(
    () =>
      [
        ...new Set(
          groups
            .filter((g) => cell === 'all' || g.cell_key === cell)
            .map((g) => g.unit),
        ),
      ].filter((u) => GAMIFICATION_UNITS[u]),
    [groups, cell],
  );
  useEffect(() => {
    if (cell !== 'all' && !cells.some(([key]) => key === cell)) setCell('all');
  }, [cells, cell]);
  useEffect(() => {
    if (units.length && !units.includes(unit))
      setUnit(units.includes('pieces') ? 'pieces' : units[0]);
  }, [units, unit]);
  const ranking = useMemo(() => {
    const result = buildProductionRankings(groups, { mode, cell, unit });
    if (mode === 'operator' && operatorOrder === 'solo')
      result.rows.sort(
        (a, b) =>
          b.solo - a.solo ||
          b.quantity - a.quantity ||
          a.label.localeCompare(b.label, 'pt-BR'),
      );
    return result;
  }, [groups, mode, cell, unit, operatorOrder]);
  const activeTeams =
    !query.isError && user?.id
      ? (query.data?.active_teams || []).filter(
          (t) => cell === 'all' || t.cell?.trim().toLowerCase() === cell,
        )
      : [];
  const unitLabel = GAMIFICATION_UNITS[unit];
  const available = !query.isError && !query.isPending && Boolean(user?.id);

  return (
    <section
      className="gamification-panel space-y-4 text-foreground"
      aria-label="Ranking por produção e participantes"
      data-testid="production-people-ranking"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="gamification-section-heading">
          <span className="gamification-section-icon trophy">
            <Trophy size={23} />
          </span>
          <div>
            <h2 className="text-lg font-bold">Quem mais produziu</h2>
            <p className="text-xs text-muted-foreground">
              Comparação de volume no mês selecionado, dentro da mesma célula e
              unidade.
            </p>
          </div>
        </div>
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={query.isFetching || !user?.id}
          onClick={() => query.refetch()}
          className="gap-2"
        >
          <RefreshCw
            className={`h-4 w-4 ${query.isFetching ? 'animate-spin' : ''}`}
          />
          Atualizar ranking
        </Button>
      </div>
      <div
        role="group"
        aria-label="Comparar produção por"
        className="gamification-mode-buttons flex flex-wrap gap-2"
      >
        {Object.entries(GAMIFICATION_MODES).map(([key, label]) => (
          <Button
            key={key}
            type="button"
            variant={mode === key ? 'default' : 'outline'}
            aria-pressed={mode === key}
            onClick={() => setMode(key)}
            className="rounded-xl"
          >
            {label}
          </Button>
        ))}
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="space-y-1 text-xs font-semibold">
          Célula do ranking
          <select
            aria-label="Célula do ranking"
            className="mt-1 block h-10 w-full rounded-xl border border-input bg-background px-3 text-sm"
            value={cell}
            onChange={(e) => setCell(e.target.value)}
          >
            <option value="all">Todas as células autorizadas</option>
            {cells.map(([key, label]) => (
              <option key={key} value={key}>
                {label}
              </option>
            ))}
          </select>
        </label>
        <label className="space-y-1 text-xs font-semibold">
          Unidade de produção
          <select
            aria-label="Unidade de produção"
            className="mt-1 block h-10 w-full rounded-xl border border-input bg-background px-3 text-sm"
            value={unit}
            onChange={(e) => setUnit(e.target.value)}
          >
            {(units.length ? units : ['pieces']).map((key) => (
              <option key={key} value={key}>
                {GAMIFICATION_UNITS[key]}
              </option>
            ))}
          </select>
        </label>
      </div>
      {mode === 'operator' && (
        <label className="block text-xs font-semibold">
          Ordenar operadores por
          <select
            aria-label="Ordenar operadores por"
            value={operatorOrder}
            onChange={(e) => setOperatorOrder(e.target.value)}
            className="mt-1 h-10 max-w-full rounded-xl border border-input bg-background px-3 text-sm"
          >
            <option value="solo">Produção solo (sem equipe)</option>
            <option value="total">Produção atribuída (inclui rateio)</option>
          </select>
        </label>
      )}
      {query.isError ? (
        <div role="alert" className="gamification-error">
          <AlertTriangle className="shrink-0" />
          <div className="min-w-0 flex-1">
            <strong>Não foi possível carregar o ranking</strong>
            <p>Tente novamente para consultar os resultados deste mês.</p>
            <details>
              <summary>Ver detalhes</summary>
              <p className="break-words">{query.error.message}</p>
            </details>
          </div>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={query.isFetching}
            onClick={() => query.refetch()}
            className="gap-2"
          >
            <RefreshCw size={16} />
            Tentar novamente
          </Button>
        </div>
      ) : !available ? (
        <p role="status" className="text-sm text-muted-foreground">
          Consultando produção e participantes...
        </p>
      ) : (
        <>
          <div className="grid gap-3 sm:grid-cols-3">
            <Card className="gamification-metric bg-card p-4">
              <BarChart3 className="gamification-metric-icon" />
              <div>
                <p className="text-xs text-muted-foreground">
                  Produção registrada · {unitLabel}
                </p>
                <p className="mt-1 text-2xl font-extrabold tabular-nums">
                  {fmt(ranking.total)}
                </p>
                <p className="text-[11px] text-muted-foreground">
                  Cada apontamento conta uma vez.
                </p>
              </div>
            </Card>
            <Card className="gamification-metric bg-card p-4">
              <Users className="gamification-metric-icon" />
              <div>
                <p className="text-xs text-muted-foreground">
                  Produção com dupla/equipe · {unitLabel}
                </p>
                <p className="mt-1 text-2xl font-extrabold tabular-nums">
                  {fmt(ranking.sharedTotal)}
                </p>
                <p className="text-[11px] text-muted-foreground">
                  Composição confirmada no login.
                </p>
              </div>
            </Card>
            <Card className="gamification-metric bg-card p-4">
              <UserRound className="gamification-metric-icon" />
              <div>
                <p className="text-xs text-muted-foreground">
                  Sem operador identificado · {unitLabel}
                </p>
                <p className="mt-1 text-2xl font-extrabold tabular-nums">
                  {fmt(ranking.unattributed)}
                </p>
                <p className="text-[11px] text-muted-foreground">
                  Entra na célula, não no ranking de pessoas.
                </p>
              </div>
            </Card>
          </div>
          <div className="gamification-info flex items-start gap-2 rounded-xl p-3 text-xs leading-relaxed">
            <Info className="mt-0.5 h-4 w-4 shrink-0" />
            <p>
              {mode === 'operator'
                ? 'Produção atribuída = produção solo + parcela da equipe, dividida igualmente entre os integrantes. Essa parcela é uma regra de participação, não uma medição física individual. Exemplo: 100 peças em dupla = 50 de participação para cada um. O ranking pode ser ordenado somente pela produção solo ou incluir o rateio, exibido com até 3 casas decimais.'
                : 'Duplas e equipes são identificadas pelos integrantes, não pela ordem de login. A produção coletiva conta uma única vez. Os dados antigos não recebem parceiros retroativamente.'}{' '}
              {cell === 'all' && mode !== 'cell'
                ? 'As posições são calculadas dentro de cada célula; processos diferentes não disputam entre si.'
                : ''}
            </p>
          </div>
          <Card className="gamification-table overflow-hidden bg-card">
            <div className="p-4">
              <h3 className="font-bold">
                {GAMIFICATION_MODES[mode]} · ranking de {unitLabel}
              </h3>
            </div>
            <Table aria-label="Ranking de produção">
              <TableHeader>
                <TableRow>
                  <TableHead># na célula</TableHead>
                  <TableHead>
                    {mode === 'cell' ? 'Célula' : 'Participantes'}
                  </TableHead>
                  {mode !== 'cell' && <TableHead>Célula</TableHead>}
                  <TableHead className="text-right">
                    {mode === 'operator' ? 'Produção atribuída' : 'Produção'}
                  </TableHead>
                  {mode === 'operator' && (
                    <>
                      <TableHead className="text-right">Solo</TableHead>
                      <TableHead className="text-right">
                        Parcela em equipe
                      </TableHead>
                    </>
                  )}
                </TableRow>
              </TableHeader>
              <TableBody>
                {ranking.rows.length === 0 ? (
                  <TableRow>
                    <TableCell
                      colSpan={
                        mode === 'operator' ? 6 : mode === 'cell' ? 3 : 4
                      }
                      className="py-8 text-center text-muted-foreground"
                    >
                      Nenhum registro para este tipo de participante no período.
                    </TableCell>
                  </TableRow>
                ) : (
                  ranking.rows.map((row, index, allRows) => {
                    const place =
                      mode === 'cell'
                        ? index + 1
                        : allRows
                            .slice(0, index + 1)
                            .filter((r) => r.cell_key === row.cell_key).length;
                    return (
                      <TableRow key={row.key}>
                        <TableCell className="font-bold">{place}</TableCell>
                        <TableCell className="min-w-[150px] max-w-[400px] break-words font-semibold">
                          <span className="flex items-center gap-2">
                            {mode === 'cell' && (
                              <CellIcon
                                cell={row.cell}
                                className="h-8 w-8 shrink-0"
                                iconClassName="h-4 w-4"
                              />
                            )}
                            {row.label}
                          </span>
                        </TableCell>
                        {mode !== 'cell' && <TableCell>{row.cell}</TableCell>}
                        <TableCell className="text-right font-bold tabular-nums">
                          {fmt(row.quantity)}
                        </TableCell>
                        {mode === 'operator' && (
                          <>
                            <TableCell className="text-right tabular-nums">
                              {fmt(row.solo)}
                            </TableCell>
                            <TableCell className="text-right tabular-nums">
                              {fmt(row.shared)}
                            </TableCell>
                          </>
                        )}
                      </TableRow>
                    );
                  })
                )}
              </TableBody>
            </Table>
          </Card>
          {activeTeams.length > 0 && (
            <details className="rounded-xl border border-border bg-card p-4">
              <summary className="cursor-pointer text-sm font-bold">
                Equipes com sessão ativa agora · {activeTeams.length}
              </summary>
              <div className="mt-3 grid gap-3 md:grid-cols-2">
                {activeTeams.map((team) => (
                  <div
                    key={team.id}
                    className="rounded-xl border border-border/60 p-3 text-xs"
                  >
                    <p className="flex items-center gap-1 font-bold">
                      <Users className="h-4 w-4" />
                      {team.cell} · {team.machine}
                    </p>
                    <p className="mt-1 break-words">
                      {team.members.map((m) => m.name).join(' + ')}
                    </p>
                    <p className="mt-1 text-muted-foreground">
                      {team.shift} · Início{' '}
                      {new Date(team.started_at).toLocaleString('pt-BR')}
                    </p>
                  </div>
                ))}
              </div>
            </details>
          )}
          <p className="text-[11px] text-muted-foreground">
            Atualizado{' '}
            {query.data?.generated_at
              ? new Date(query.data.generated_at).toLocaleTimeString('pt-BR')
              : ''}
            . Apenas apontamentos válidos; duplicadas e rejeitadas não
            acrescentam volume. A projeção da coleta pode aparecer alguns
            segundos depois.
          </p>
        </>
      )}
    </section>
  );
}
