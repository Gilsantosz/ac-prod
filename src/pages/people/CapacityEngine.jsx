import { Suspense, lazy, useMemo, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { AlertTriangle, ArrowRight, Boxes, CalendarDays, Factory, Gauge, LayoutGrid, Loader2, Settings2, UserRoundCheck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useAuth } from "@/lib/AuthContext";
import { canUserViewRoute } from "@/config/appRoutes";
import { useScrollStrip } from "@/hooks/useScrollStrip";
import { refreshCapacityConsumers } from "@/lib/capacityLinkRefresh";
import { getWorkspaceContext } from "@/lib/sectorWorkspaceRuntime.mjs";
import { Notice, PeoplePageShell, PeopleScope } from "@/components/people/PeopleShared";
import CapacitySetupWizard from "@/components/people/capacity/CapacitySetupWizard";
import AbsenceCalendar from "@/components/people/capacity/AbsenceCalendar";
import "@/components/people/capacity/capacityEngine.css";
import LotScopePicker from "@/components/people/capacity/LotScopePicker";
import ShiftHero from "@/components/people/capacity/ShiftHero";
import ShiftLine from "@/components/people/capacity/ShiftLine";
import ShiftMachines from "@/components/people/capacity/ShiftMachines";
import { AutomaticPlan, LineHolders } from "@/components/people/capacity/ShiftActions";
import { lineFlow } from "@/lib/capacityImpact";
import PeopleSimulation from "@/components/people/capacity/PeopleSimulation";
import ShiftAssemblyDialog from "@/components/people/capacity/ShiftAssembly";
import LotCutPlan from "@/components/people/capacity/LotCutPlan";
import { useLotPreparation } from "@/hooks/useLotPreparation";
import { fetchBoardSuggestions, fetchLotForecast } from "@/lib/capacityLots";
import MachineCapacityPanel from "@/components/people/MachineCapacityPanel";
import ExportReportMenu from "@/components/reports/ExportReportMenu";
import { createCapacityEngineReport } from "@/lib/capacityEngineReport";
import { capacityDateFromSearch, capacityShiftFromSearch, capacityTabFromSearch } from "@/lib/capacityEngineNavigation";
import {
  currentShiftCode,
  executeCapacityCommand,
  fetchCapacityBoard,
  fetchCapacityRelease,
  fetchCapacitySetupState,
  formatNumber,
  newId,
  todayIso,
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
  const strip = useScrollStrip('[data-state="active"]', tab, Boolean(setup.data), engineMissing, calendarReady);
  const setTab = (value) => setSearchParams((current) => {
    const next = new URLSearchParams(current);
    if (value === "painel") next.delete("aba");
    else next.set("aba", value);
    next.delete("passo");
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
          <TabsList {...strip} className="capacity-tabs">
            <TabsTrigger value="painel" disabled={!configured}><Gauge className="size-4" aria-hidden="true" />Painel do turno</TabsTrigger>
            {canViewCells && <TabsTrigger value="celulas"><Boxes className="size-4" aria-hidden="true" />Células, máquinas e metas</TabsTrigger>}
            {available.ausencias && <TabsTrigger value="ausencias"><CalendarDays className="size-4" aria-hidden="true" />Calendário de ausências</TabsTrigger>}
            <TabsTrigger value="maquinas"><Factory className="size-4" aria-hidden="true" />Produção por máquina</TabsTrigger>
            {available.configurar && <TabsTrigger value="configurar"><Settings2 className="size-4" aria-hidden="true" />Configurar</TabsTrigger>}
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
                setup={setup.data}
                sector={{ id: scope.id, name: scope.name || "Setor aberto" }}
                onApplied={() => queryClient.invalidateQueries({ queryKey: ["capacity-engine"] })}
                scopeKey={scopeKey}
                lots={lotsReady ? { batches, setBatches, lotKey } : null}
                planReady={release.data?.planReady === true}
                generatedBy={user?.name || ""}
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
                initialStep={searchParams.get("passo") ?? undefined}
                initialShift={capacityShiftFromSearch(searchParams)}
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
function useBoardByLot({ board, lots, scopeKey, date, shiftCode, planReady }) {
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
    enabled: Boolean(lots) && !planReady && Boolean(board.data?.bottleneck),
    staleTime: 60000,
  });
  return { progress, forecast, suggestions: (lots ? suggestions.data : board.data?.suggestions) ?? [] };
}

function ShiftBoard({ board, date, setDate, shiftCode, setShiftCode, shifts, canManage, workspace, setup, sector, onApplied, scopeKey, lots, planReady, generatedBy }) {
  const data = board.data;
  const machines = data?.machines ?? [];
  const { progress, forecast, suggestions } = useBoardByLot({ board, lots, scopeKey, date, shiftCode, planReady });
  const flow = useMemo(() => (data ? lineFlow(data) : null), [data]);
  // Montagem do turno aberta: as mudanças com que ela começa (vazia = a escala do dia).
  const [assembly, setAssembly] = useState(null);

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
        {machines.length > 0 && <Button type="button" variant="outline" className="h-9" disabled={board.isPlaceholderData} aria-haspopup="dialog" onClick={() => setAssembly([])}><LayoutGrid className="size-4" aria-hidden="true" />Montar o turno</Button>}
        {machines.length > 0 && <PeopleSimulation board={data} setup={setup} sector={sector} scopeKey={scopeKey} lotsReady={Boolean(lots)} disabled={board.isPlaceholderData} />}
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
          <ShiftHero board={data} flow={flow} forecast={forecast} />
          <div className="shift-columns" data-single={!planReady && !suggestions.length}>
            <LineHolders flow={flow} setup={setup} date={date} shiftCode={shiftCode} canManage={canManage} />
            {planReady ? <AutomaticPlan key={`${date}|${shiftCode}`} board={data} setup={setup} sector={sector} scopeKey={scopeKey} canManage={canManage} workspace={workspace} onApplied={onApplied} onOpenAssembly={setAssembly} />
              : suggestions.length > 0 && <Suggestions suggestions={suggestions} canManage={canManage} workspace={workspace} onApplied={onApplied} date={date} shiftCode={shiftCode} />}
          </div>
          <ShiftLine board={data} flow={flow} preparing={Boolean(progress)} />
          {lots && <LotCutPlan board={data} scopeKey={scopeKey} batches={lots.batches} />}
          <ShiftMachines machines={machines} setup={setup} date={date} shiftCode={shiftCode} />
          {assembly && <ShiftAssemblyDialog key={`${date}|${shiftCode}`} board={data} setup={setup} sector={sector} scopeKey={scopeKey} planReady={planReady} start={assembly} generatedBy={generatedBy} onClose={() => setAssembly(null)} />}
          <p className="text-xs text-muted-foreground">
            Capacidade é o que a máquina faz por hora (a capacidade real do cadastro, ou a nominal com {formatNumber(Number(machines.find((m) => Number(m.efficiency) < 0.999)?.efficiency ?? 0.85) * 100)}% de eficiência) × horas produtivas × pessoas presentes. A meta é o alvo e não entra nessa conta. A linha é a etapa mais fraca: melhorar uma etapa que não é gargalo não aumenta a produção.
          </p>
        </>
      )}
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
    <section aria-label="Sugestões de remanejamento" className="shift-card">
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
