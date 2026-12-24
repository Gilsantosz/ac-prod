import { Suspense, lazy, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Activity, AlertTriangle, ArrowRight, Boxes, CalendarDays, Factory, Gauge, Loader2, Settings2, UserRoundCheck } from "lucide-react";
import VisualIcon from "@/components/ui/VisualIcon";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useAuth } from "@/lib/AuthContext";
import { canUserViewRoute } from "@/config/appRoutes";
import { refreshCapacityConsumers } from "@/lib/capacityLinkRefresh";
import { getWorkspaceContext } from "@/lib/sectorWorkspaceRuntime.mjs";
import { Notice, PeoplePageShell, PeopleScope } from "@/components/people/PeopleShared";
import CapacitySetupWizard from "@/components/people/capacity/CapacitySetupWizard";
import AbsenceCalendar from "@/components/people/capacity/AbsenceCalendar";
import "@/components/people/capacity/capacityEngine.css";
import LotScopePicker from "@/components/people/capacity/LotScopePicker";
import StageNeedCards from "@/components/people/capacity/StageNeedCards";
import LotCutPlan from "@/components/people/capacity/LotCutPlan";
import { useLotPreparation } from "@/hooks/useLotPreparation";
import { chosenLots, fetchBoardSuggestions, fetchLotForecast, lineSummary, simulateFinish, unstaffedStages } from "@/lib/capacityLots";
import MachineCapacityPanel from "@/components/people/MachineCapacityPanel";
import ExportReportMenu from "@/components/reports/ExportReportMenu";
import { createCapacityEngineReport } from "@/lib/capacityEngineReport";
import { capacityDateFromSearch, capacityShiftFromSearch, capacityTabFromSearch } from "@/lib/capacityEngineNavigation";
import {
  RATE_SOURCES,
  currentShiftCode,
  executeCapacityCommand,
  fetchCapacityBoard,
  fetchCapacityRelease,
  fetchCapacitySetupState,
  formatNumber,
  newId,
  stageLabel,
  summarizeBoard,
  todayIso,
  unitLabel,
} from "@/lib/capacityEngineService";

const CellsAndGoals = lazy(() => import("@/pages/CellsAndGoals"));
// Recorte que a aba Células, máquinas e metas guarda no endereço; não vale nas outras abas.
const CELLS_TAB_PARAMS = ["tab", "cell", "unit", "shift", "date"];

const ACCESS_DENIED = /CAP_ACCESS_DENIED|HR_ACCESS_DENIED|WORKSPACE_ACCESS_DENIED|permissão|acesso/i;

// Calendário que a tela abriu por último (o que está na tela, se a aba estiver aberta).
function loadedCalendar(queryClient, scopeKey) {
  const queries = queryClient.getQueryCache()
    .findAll({ queryKey: ["capacity-engine", "calendar", ...scopeKey] })
    .filter((query) => query.state.data);
  queries.sort((a, b) => b.getObserversCount() - a.getObserversCount() || b.state.dataUpdatedAt - a.state.dataUpdatedAt);
  return queries[0]?.state.data ?? null;
}

export default function CapacityEngine() {
  return <PeopleScope component={CapacityEnginePage} />;
}

function CapacityEnginePage() {
  const { user } = useAuth();
  const scope = getWorkspaceContext();
  const queryClient = useQueryClient();
  const scopeKey = [scope?.id ?? "sem-setor", scope?.generation ?? 0, scope?.accountId ?? null];
  const [searchParams, setSearchParams] = useSearchParams();
  // Outras telas abrem o painel no dia e no turno do recorte (?date= ou ?from=&to= de um dia, ?shift=).
  const [date, setDate] = useState(() => capacityDateFromSearch(searchParams) ?? todayIso());
  const [shiftOverride, setShiftOverride] = useState(() => capacityShiftFromSearch(searchParams));

  const release = useQuery({
    queryKey: ["capacity-engine", "release", ...scopeKey],
    queryFn: ({ signal }) => fetchCapacityRelease({ signal }),
    enabled: Boolean(scope?.id),
    staleTime: 300000,
    retry: false,
  });
  const setup = useQuery({
    queryKey: ["capacity-engine", "setup", ...scopeKey],
    queryFn: ({ signal }) => fetchCapacitySetupState({ signal }),
    enabled: Boolean(scope?.id) && release.data?.ready === true,
    staleTime: 60000,
    retry: (count, error) => count < 1 && !ACCESS_DENIED.test(error?.message ?? ""),
  });
  const engineMissing = Boolean(release.data) && release.data.ready !== true;
  const shifts = setup.data?.shift_templates ?? [];
  const activeShift = (code) => code && (!shifts.length || shifts.some((s) => s.code === code && s.active !== false));
  const shiftCode = activeShift(shiftOverride) ? shiftOverride : currentShiftCode(shifts);
  const configured = setup.data?.configured === true;
  const calendarReady = release.data?.calendarReady === true;

  // A aba fica no endereço (?aba=) para links de outras telas e para o voltar do navegador.
  // Células, máquinas e metas tem permissão própria e abre mesmo sem o motor configurado.
  const canViewCells = canUserViewRoute(user, "/celulas-metas");
  const available = { painel: configured, celulas: canViewCells, ausencias: calendarReady && Boolean(setup.data), maquinas: true, configurar: Boolean(setup.data) };
  const requestedTab = capacityTabFromSearch(searchParams);
  const tab = requestedTab && available[requestedTab] ? requestedTab : !setup.data ? "maquinas" : configured ? "painel" : "configurar";
  const setTab = (value) => setSearchParams((current) => {
    const next = new URLSearchParams(current);
    if (value === "painel") next.delete("aba");
    else next.set("aba", value);
    if (value === "celulas" || tab === "celulas") CELLS_TAB_PARAMS.forEach((key) => next.delete(key));
    return next;
  }, { replace: true });

  // Lotes simulados nesta tela; null usa a escolha salva do setor.
  const [batches, setBatches] = useState(null);
  const lotsReady = release.data?.lotsReady === true;
  const lotKey = batches ? [...batches].sort().join() : "setor";
  const board = useQuery({
    queryKey: ["capacity-engine", "board", ...scopeKey, date, shiftCode, lotKey],
    queryFn: ({ signal }) => fetchCapacityBoard({ date, shiftCode, batches, lotsReady, signal }),
    enabled: configured,
    // Ausência, férias, escala ou meta gravada em outra tela aparece ao voltar para cá.
    staleTime: 5000,
    refetchInterval: tab === "painel" ? 60000 : false,
    retry: false,
    // Só os lotes mudaram: o painel fica na tela até a conta nova chegar. Outro dia, turno ou setor começa do zero.
    placeholderData: (previous, query) => (query?.queryKey.slice(0, -1).join("|") === ["capacity-engine", "board", ...scopeKey, date, shiftCode].join("|") ? previous : undefined),
  });

  const onCells = tab === "celulas";
  const workspace = {
    data: setup.data ? { ...setup.data, updated_at: setup.dataUpdatedAt ? new Date(setup.dataUpdatedAt).toISOString() : null } : null,
    error: onCells ? null : release.error || setup.error,
    isLoading: !onCells && (release.isLoading || (release.data?.ready && setup.isLoading)),
    isFetching: release.isFetching || setup.isFetching || board.isFetching,
    isSaving: false,
    refetch: () => Promise.all([queryClient.invalidateQueries({ queryKey: ["capacity-engine"] }), refreshCapacityConsumers(queryClient)]),
    user,
  };

  // O relatório só é montado no clique de exportar, com o painel e o calendário já carregados.
  const canExport = configured && setup.data?.permissions?.view === true && Boolean(board.data) && !board.isPlaceholderData;
  const getReport = () => createCapacityEngineReport({
    board: board.data,
    setup: setup.data,
    calendar: loadedCalendar(queryClient, scopeKey),
    date,
    shiftCode,
    generatedBy: user?.name || "",
  });

  return (
    <PeoplePageShell
      title="Capacidade"
      description="Turnos, células, máquinas e metas num cadastro só, e o que a linha faz com eles: peças do turno, gargalo e ausências."
      icon={Gauge}
      workspace={workspace}
      actions={
        <ExportReportMenu
          getReport={canExport ? getReport : undefined}
          formats={["pdf", "xlsx", "csv"]}
          disabled={!canExport || board.isFetching}
        />
      }
    >
      {engineMissing && (
        <Notice warning title="Em preparação" text="O motor de capacidade ainda não está pronto neste banco. A produção por máquina já pode ser consultada na aba Máquinas." />
      )}
      {(setup.data || engineMissing || onCells) && (
        <Tabs value={tab} onValueChange={setTab}>
          <TabsList className="h-auto max-w-full flex-wrap justify-start">
            <TabsTrigger value="painel" disabled={!configured}><Gauge className="mr-1 size-4" />Painel do turno</TabsTrigger>
            {canViewCells && <TabsTrigger value="celulas"><Boxes className="mr-1 size-4" />Células, máquinas e metas</TabsTrigger>}
            {available.ausencias && <TabsTrigger value="ausencias"><CalendarDays className="mr-1 size-4" />Calendário de ausências</TabsTrigger>}
            <TabsTrigger value="maquinas"><Factory className="mr-1 size-4" />Produção por máquina</TabsTrigger>
            {available.configurar && <TabsTrigger value="configurar"><Settings2 className="mr-1 size-4" />Configurar</TabsTrigger>}
          </TabsList>
          {setup.data && !configured && tab === "configurar" && (
            <Notice
              title="Configure a capacidade"
              text="Ainda não há máquinas ligadas ao motor neste setor. O assistente já vem preenchido com os turnos, as células e quem trabalha em cada máquina; confira os cinco passos e salve."
            />
          )}
          <TabsContent value="painel">
            {configured && (
              <ShiftBoard
                board={board}
                date={date}
                setDate={setDate}
                shiftCode={shiftCode}
                setShiftCode={setShiftOverride}
                shifts={shifts}
                canManage={setup.data.permissions?.manage === true}
                workspace={setup.data.workspace}
                onApplied={() => queryClient.invalidateQueries({ queryKey: ["capacity-engine"] })}
                scopeKey={scopeKey}
                lots={lotsReady ? { batches, setBatches, lotKey } : null}
              />
            )}
          </TabsContent>
          {canViewCells && (
            <TabsContent value="celulas">
              <Suspense fallback={<p role="status" className="p-4 text-sm text-muted-foreground">Carregando células, máquinas e metas…</p>}>
                <CellsAndGoals embedded />
              </Suspense>
            </TabsContent>
          )}
          {available.ausencias && (
            <TabsContent value="ausencias">
              <AbsenceCalendar state={setup.data} scopeKey={scopeKey} />
            </TabsContent>
          )}
          <TabsContent value="maquinas">
            <MachineCapacityPanel scopeKey={scope?.id} />
          </TabsContent>
          {available.configurar && (
            <TabsContent value="configurar">
              <CapacitySetupWizard
                key={setup.dataUpdatedAt}
                state={setup.data}
                onSaved={async () => {
                  await setup.refetch();
                  void refreshCapacityConsumers(queryClient);
                  setTab("painel");
                }}
              />
            </TabsContent>
          )}
        </Tabs>
      )}
    </PeoplePageShell>
  );
}

// Prazo, remanejamentos e preparo dos lotes vêm depois dos números do turno, em consultas próprias.
function useBoardByLot({ board, lots, scopeKey, date, shiftCode }) {
  const queryClient = useQueryClient();
  const progress = useLotPreparation({
    board: board.data,
    scopeId: scopeKey.join("|"),
    enabled: Boolean(lots),
    onPrepared: () => queryClient.invalidateQueries({ queryKey: ["capacity-engine"] }),
  });
  const forecast = useQuery({
    queryKey: ["capacity-engine", "forecast", ...scopeKey, date, lots?.lotKey],
    queryFn: ({ signal }) => fetchLotForecast({ from: date, batches: lots.batches, signal }),
    enabled: Boolean(lots) && board.data?.by_lot === true,
    staleTime: 60000,
  });
  const suggestions = useQuery({
    queryKey: ["capacity-engine", "suggestions", ...scopeKey, date, shiftCode, lots?.lotKey],
    queryFn: ({ signal }) => fetchBoardSuggestions({ date, shiftCode, batches: lots.batches, signal }),
    enabled: Boolean(lots) && Boolean(board.data?.bottleneck),
    staleTime: 60000,
  });
  return { progress, forecast, suggestions: (lots ? suggestions.data : board.data?.suggestions) ?? [] };
}

const dayMonth = (iso) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}`;
const finishText = (finish) => (finish === "done" ? "concluído" : `${dayMonth(finish.date)}, ${finish.shift_code[1]}º turno`);

// Prazo com a escala cadastrada e, quando ele não fecha, o que aconteceria com a equipe completa.
function forecastMetric(query) {
  if (!query.data) return { value: "…", unit: "", caption: query.error ? "Não foi possível calcular o prazo." : "Calculando", tone: "neutral" };
  const real = simulateFinish(query.data), full = simulateFinish(query.data, "full");
  const missing = unstaffedStages(query.data).map(stageLabel);
  const complete = full.done ? `Com a equipe completa: ${finishText(full.finish)}.` : `Com a equipe completa: mais de ${query.data.days} dias.`;
  if (real.done) return { value: real.finish === "done" ? "Pronto" : dayMonth(real.finish.date), unit: real.finish === "done" ? "" : `${real.finish.shift_code[1]}º turno`,
    caption: full.done && finishText(full.finish) === finishText(real.finish) ? "Com a escala cadastrada." : complete, tone: "ok" };
  return { value: "Sem prazo", unit: "", caption: `${missing.length ? `Sem ninguém na escala: ${missing.join(", ")}.` : `Não termina em ${query.data.days} dias com a escala cadastrada.`} ${complete}`, tone: "warning" };
}

function ShiftBoard({ board, date, setDate, shiftCode, setShiftCode, shifts, canManage, workspace, onApplied, scopeKey, lots }) {
  const data = board.data;
  const { machines, uncovered, missingRate, lineCapacity, loss, piecesPerCover } = summarizeBoard(data);
  const { progress, forecast, suggestions } = useBoardByLot({ board, lots, scopeKey, date, shiftCode });
  const byLot = data?.by_lot === true;
  const line = byLot ? lineSummary(data) : null;
  const goal = line?.goal;
  const codes = chosenLots(data).map((lot) => lot.code);
  const deadline = byLot ? forecastMetric(forecast) : null;

  return (
    <div className="space-y-4 pb-24">
      <div className="flex flex-wrap items-end gap-3">
        <label className="text-sm">
          <span className="block text-muted-foreground">Dia</span>
          <input type="date" aria-label="Dia do painel" className="h-9 rounded-md border border-border bg-background px-2 text-sm" value={date} onChange={(e) => e.target.value && setDate(e.target.value)} />
        </label>
        <div role="group" aria-label="Turno do painel" className="flex gap-1">
          {(shifts.length ? shifts.filter((s) => s.active !== false).map((s) => s.code) : ["T1", "T2"]).map((code) => (
            <Button key={code} size="sm" variant={code === shiftCode ? "default" : "outline"} onClick={() => setShiftCode(code)}>{code}</Button>
          ))}
        </div>
        {lots && data?.lots && <LotScopePicker board={data} preview={lots.batches} onPreview={lots.setBatches} canManage={canManage} onSaved={onApplied} progress={progress} />}
        {board.isFetching && <Loader2 className="size-4 animate-spin text-muted-foreground" aria-label="Atualizando" />}
      </div>

      {board.error ? (
        <Notice warning title="Não foi possível calcular o turno" text={board.error.message} />
      ) : !data ? (
        <p role="status" className="text-sm text-muted-foreground">Calculando a capacidade do turno…</p>
      ) : !machines.length ? (
        <Notice title="Sem turno neste dia" text={`Não há ${shiftCode} programado em ${new Date(`${date}T12:00:00`).toLocaleDateString("pt-BR")} (fim de semana, feriado ou turno fora dos dias configurados).`} />
      ) : (
        <>
          {byLot && goal != null && (
            <p className="capacity-goal-line">Para passar <strong>{formatNumber(goal)} peças</strong> na Embalagem neste turno com {codes.length === 1 ? `o lote ${codes[0]}` : codes.length <= 6 ? `os lotes ${codes.slice(0, -1).join(", ")} e ${codes.at(-1)}` : `${codes.length} lotes`}. <span>As metas são as cadastradas.</span></p>
          )}
          <dl className="capacity-metrics" data-count={deadline ? 5 : 4}>
            {byLot ? <LineMetrics line={line} lineCapacity={lineCapacity} bottleneck={data.bottleneck} />
              : <Metric label="Linha do turno" visual={{ category: "management", kind: "pieces" }} value={formatNumber(lineCapacity)} unit="peças" caption={data.bottleneck ? `Gargalo: ${stageLabel(data.bottleneck)}` : "Sem gargalo calculado"} />}
            {deadline && <Metric label="Prazo dos lotes" visual={{ kind: "calendar" }} {...deadline} />}
            <Metric label="Capas previstas" visual={{ category: "cell", name: "capas" }} value={formatNumber(data.line_covers, 1)} unit="capas" caption={`${formatNumber(data.pieces_per_cover)} peças por capa`} />
            {!byLot && <Metric label="Perda por ausências" visual={{ kind: "absence" }} value={formatNumber(loss)} unit="peças" caption={loss ? `${formatNumber(loss / piecesPerCover, 1)} capa(s) a menos que com todos presentes` : "Turno completo"} tone={loss ? "warning" : "ok"} />}
            <Metric label="Máquinas descobertas" visual={{ category: "management", kind: "coverage" }} value={uncovered.length} unit={`de ${machines.length}`} caption={uncovered.length ? uncovered.slice(0, 3).map((m) => m.machine_name).join(", ") : "Todas com operador"} tone={uncovered.length ? "warning" : "ok"} />
          </dl>

          {missingRate.length > 0 && (
            <Notice warning title="Máquinas sem taxa" text={`${missingRate.map((m) => m.machine_name).join(", ")}: sem meta vigente nem taxa no tipo. Contam como zero; informe a meta na aba Células, máquinas e metas.`} />
          )}

          {byLot ? <StageNeedCards board={data} preparing={Boolean(progress)} /> : <StageCards data={data} />}
          {lots && <LotCutPlan board={data} scopeKey={scopeKey} batches={lots.batches} />}

          {suggestions.length > 0 && (
            <Suggestions suggestions={suggestions} canManage={canManage} workspace={workspace} onApplied={onApplied} date={date} shiftCode={shiftCode} />
          )}

          <div className="overflow-x-auto rounded-lg border border-border">
            <table className="w-full text-sm">
              <caption className="sr-only">Máquinas do turno</caption>
              <thead className="bg-muted/40 text-left text-muted-foreground">
                <tr><th className="p-2">Máquina/Posto</th><th className="p-2">Etapa</th><th className="p-2">Cobertura</th><th className="p-2">Taxa (/h)</th><th className="p-2">Disponível</th><th className="p-2">Possível</th></tr>
              </thead>
              <tbody>
                {machines.map((m) => (
                  <tr key={m.machine_id} className="border-t border-border">
                    <td className="p-2 font-medium">{m.machine_name}</td>
                    <td className="p-2 text-muted-foreground">{stageLabel(m.stage_code)}</td>
                    <td className={`p-2 tabular-nums ${Number(m.coverage) < 1 ? "text-destructive font-semibold" : ""}`}>{formatNumber(Number(m.coverage) * 100)}%</td>
                    <td className="p-2 tabular-nums">{formatNumber(m.rate_per_hour, 1)} <span className="text-xs text-muted-foreground">{RATE_SOURCES[m.rate_source] ?? m.rate_source}</span></td>
                    <td className="p-2 tabular-nums">{formatNumber(m.available_capacity)}</td>
                    <td className="p-2 tabular-nums text-muted-foreground">{formatNumber(m.nominal_capacity)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="text-xs text-muted-foreground">
            {lots ? "Com a equipe completa, cada posto entrega a meta cadastrada." : `Eficiência ${formatNumber(Number(machines[0]?.efficiency ?? 0.85) * 100)}% estimada.`} A linha é a etapa mais fraca: melhorar uma etapa que não é gargalo não aumenta a produção.
          </p>
        </>
      )}
    </div>
  );
}

// Sem lotes no cálculo: a etapa mais fraca em peças, como antes.
function StageCards({ data }) {
  return (
    <section aria-label="Etapas do roteiro" className="capacity-stages">
      {data.stages.map((stage) => {
        const isBottleneck = stage.stage_code === data.bottleneck;
        const label = stageLabel(stage.stage_code);
        const nominal = Number(stage.nominal);
        const share = nominal > 0 && stage.available != null ? Math.max(0, Math.min(1, Number(stage.available) / nominal)) : 0;
        const bar = isBottleneck ? "#ef4156" : share < 0.9 ? "#f19100" : "#00ab71";
        return (
          <article key={stage.stage_code} data-bottleneck={isBottleneck} className="capacity-stage" aria-label={`${label}${isBottleneck ? ", gargalo da linha" : ""}`}>
            <div className="capacity-stage-head">
              <VisualIcon category="cell" name={label} className="size-10 rounded-xl" />
              <h3>{label}</h3>
              {isBottleneck && <span className="capacity-stage-badge"><Activity aria-hidden="true" />gargalo</span>}
            </div>
            <p className="capacity-stage-value"><strong>{formatNumber(stage.available)}</strong><span>{stage.unit && stage.unit !== "pecas" ? `${unitLabel(stage.unit)} no turno` : "disponíveis no turno"}</span></p>
            <div className="capacity-stage-bar" title={`${formatNumber(share * 100)}% do possível com todos presentes`}>
              <span style={{ width: `${share * 100}%`, "--bar": bar }} />
            </div>
            <p className="capacity-stage-meta">
              de {formatNumber(stage.nominal)} possíveis · {stage.machines} máquina(s){Number(stage.fraction) < 1 ? ` · ${formatNumber(Number(stage.fraction) * 100)}% das peças` : ""}
              {stage.target != null ? ` · meta ${formatNumber(stage.target)}` : ""}
              {stage.comparable === false && ` · em ${unitLabel(stage.unit)}, fora da conta da linha`}
            </p>
          </article>
        );
      })}
    </section>
  );
}

const stageNames = (codes) => codes.map(stageLabel).join(", ").replace(/, ([^,]*)$/, " e $1");

// Duas perguntas diferentes: a meta cadastrada passa estes lotes? E a equipe de hoje?
function LineMetrics({ line, lineCapacity, bottleneck }) {
  const { goal, byGoals, tight, short, unstaffed } = line;
  const covered = byGoals != null && goal != null && byGoals >= goal * 0.995;
  return (
    <>
      <Metric label="Linha pelas metas" visual={{ category: "management", kind: "pieces" }} value={formatNumber(byGoals)} unit="peças" tone={covered ? "ok" : "warning"}
        caption={covered ? (tight ? `Mais apertada: ${stageLabel(tight.stage_code)}, ${formatNumber(tight.load * 100)}% da meta.` : "As metas cobrem os lotes.") : short.length ? `Meta menor que o necessário: ${stageNames(short)}.` : "Aguardando os dados dos lotes."} />
      <Metric label="Linha com a escala" visual={{ category: "management", kind: "pieces" }} value={formatNumber(lineCapacity)} unit="peças" tone={lineCapacity != null && goal != null && lineCapacity >= goal * 0.995 ? "ok" : "warning"}
        caption={unstaffed.length ? `Ninguém na escala: ${stageNames(unstaffed)}.` : bottleneck ? `Gargalo: ${stageLabel(bottleneck)}.` : "Sem gargalo calculado."} />
    </>
  );
}

function Metric({ label, value, unit, caption, tone = "neutral", visual }) {
  return (
    <div className="capacity-metric" data-tone={tone}>
      <dt><VisualIcon {...visual} name={visual?.name ?? label} className="capacity-metric-icon" />{label}</dt>
      <dd>
        <span className="capacity-metric-value">{value}</span>{" "}<span className="capacity-metric-unit">{unit}</span>
        <span className="capacity-metric-caption">{caption}</span>
      </dd>
    </div>
  );
}

function Suggestions({ suggestions, canManage, workspace, onApplied, date, shiftCode }) {
  const [busy, setBusy] = useState(null);
  const requests = useRef(new Map());
  async function apply(suggestion) {
    const key = `${date}|${shiftCode}|${suggestion.operator_id}|${suggestion.to_machine_id}`;
    if (!requests.current.has(key)) requests.current.set(key, newId());
    setBusy(key);
    try {
      await executeCapacityCommand({
        entity: "reallocation",
        payload: {
          work_date: date,
          shift_code: shiftCode,
          operator_id: suggestion.operator_id,
          from_machine_id: suggestion.from_machine_id,
          to_machine_id: suggestion.to_machine_id,
          minutes: Math.max(1, Math.round(Number(suggestion.event?.minutes ?? 1))),
        },
        requestId: requests.current.get(key),
        workspace,
      });
      requests.current.delete(key);
      toast.success(`${suggestion.operator_name} remanejado para ${suggestion.to_machine_name}.`);
      onApplied?.();
    } catch (error) {
      toast.error(error.message);
    } finally {
      setBusy(null);
    }
  }
  return (
    <section aria-label="Sugestões de remanejamento" className="rounded-lg border border-border bg-card p-3">
      <h3 className="mb-2 flex items-center gap-2 text-sm font-semibold"><UserRoundCheck className="size-4" />Sugestões de remanejamento</h3>
      <ul className="space-y-2">
        {suggestions.slice(0, 6).map((s) => {
          const key = `${date}|${shiftCode}|${s.operator_id}|${s.to_machine_id}`;
          return (
            <li key={key} className="flex flex-wrap items-center justify-between gap-2 text-sm">
              <span>
                <strong>{s.operator_name}</strong> ({s.from_machine_name}) <ArrowRight className="inline size-3" /> <strong>{s.to_machine_name}</strong>
                {s.with_support && <span className="ml-1 inline-flex items-center gap-1 text-xs text-amber-700 dark:text-amber-400"><AlertTriangle className="size-3" />com apoio</span>}
                <span className="ml-2 text-muted-foreground">+{formatNumber(s.gain_pieces)} peças na linha</span>
              </span>
              {canManage && (
                <Button size="sm" variant="outline" disabled={busy !== null} onClick={() => apply(s)}>
                  {busy === key && <Loader2 className="size-4 animate-spin" />}Aplicar
                </Button>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
