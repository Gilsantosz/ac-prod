import { useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { AlertTriangle, ArrowRight, CalendarDays, Factory, Gauge, Loader2, Settings2, UserRoundCheck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useAuth } from "@/lib/AuthContext";
import { getWorkspaceContext } from "@/lib/sectorWorkspaceRuntime.mjs";
import { Notice, PeoplePageShell, PeopleScope } from "@/components/people/PeopleShared";
import CapacitySetupWizard from "@/components/people/capacity/CapacitySetupWizard";
import AbsenceCalendar from "@/components/people/capacity/AbsenceCalendar";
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
} from "@/lib/capacityEngineService";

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
  const available = { painel: configured, ausencias: calendarReady && Boolean(setup.data), maquinas: true, configurar: Boolean(setup.data) };
  const requestedTab = capacityTabFromSearch(searchParams);
  const tab = requestedTab && available[requestedTab] ? requestedTab : !setup.data ? "maquinas" : configured ? "painel" : "configurar";
  const setTab = (value) => setSearchParams((current) => {
    const next = new URLSearchParams(current);
    if (value === "painel") next.delete("aba");
    else next.set("aba", value);
    return next;
  }, { replace: true });

  const board = useQuery({
    queryKey: ["capacity-engine", "board", ...scopeKey, date, shiftCode],
    queryFn: ({ signal }) => fetchCapacityBoard({ date, shiftCode, signal }),
    enabled: configured,
    staleTime: 30000,
    refetchInterval: tab === "painel" ? 60000 : false,
    retry: false,
  });

  const workspace = {
    data: setup.data ? { ...setup.data, updated_at: setup.dataUpdatedAt ? new Date(setup.dataUpdatedAt).toISOString() : null } : null,
    error: release.error || setup.error,
    isLoading: release.isLoading || (release.data?.ready && setup.isLoading),
    isFetching: release.isFetching || setup.isFetching || board.isFetching,
    isSaving: false,
    refetch: () => queryClient.invalidateQueries({ queryKey: ["capacity-engine"] }),
    user,
  };

  // O relatório só é montado no clique de exportar, com o painel e o calendário já carregados.
  const canExport = configured && setup.data?.permissions?.view === true && Boolean(board.data);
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
      description="Quantas peças e capas a linha faz no turno, onde está o gargalo, quanto cada ausência custa e o que cada máquina produziu."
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
      {(setup.data || engineMissing) && (
        <Tabs value={tab} onValueChange={setTab}>
          <TabsList className="h-auto max-w-full flex-wrap justify-start">
            <TabsTrigger value="painel" disabled={!configured}><Gauge className="mr-1 size-4" />Painel do turno</TabsTrigger>
            {available.ausencias && <TabsTrigger value="ausencias"><CalendarDays className="mr-1 size-4" />Calendário de ausências</TabsTrigger>}
            <TabsTrigger value="maquinas"><Factory className="mr-1 size-4" />Máquinas</TabsTrigger>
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
                onApplied={() => board.refetch()}
              />
            )}
          </TabsContent>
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

function ShiftBoard({ board, date, setDate, shiftCode, setShiftCode, shifts, canManage, workspace, onApplied }) {
  const data = board.data;
  const { machines, uncovered, missingRate, lineCapacity, loss, piecesPerCover } = summarizeBoard(data);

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
          <dl className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <Metric label="Linha do turno" value={formatNumber(lineCapacity)} unit="peças" caption={data.bottleneck ? `Gargalo: ${stageLabel(data.bottleneck)}` : "Sem gargalo calculado"} />
            <Metric label="Capas previstas" value={formatNumber(data.line_covers, 1)} unit="capas" caption={`${formatNumber(data.pieces_per_cover)} peças por capa`} />
            <Metric label="Perda por ausências" value={formatNumber(loss)} unit="peças" caption={loss ? `${formatNumber(loss / piecesPerCover, 1)} capa(s) a menos que com todos presentes` : "Turno completo"} tone={loss ? "warning" : "ok"} />
            <Metric label="Máquinas descobertas" value={uncovered.length} unit={`de ${machines.length}`} caption={uncovered.length ? uncovered.slice(0, 3).map((m) => m.machine_name).join(", ") : "Todas com operador"} tone={uncovered.length ? "warning" : "ok"} />
          </dl>

          {missingRate.length > 0 && (
            <Notice warning title="Máquinas sem taxa" text={`${missingRate.map((m) => m.machine_name).join(", ")}: sem meta do turno nem taxa no tipo. Elas contam como zero; informe a taxa no assistente ou cadastre a meta do turno.`} />
          )}

          <section aria-label="Etapas do roteiro" className="grid gap-3 md:grid-cols-2 xl:grid-cols-4">
            {data.stages.map((stage) => {
              const isBottleneck = stage.stage_code === data.bottleneck;
              return (
                <div key={stage.stage_code} className={`rounded-lg border p-3 ${isBottleneck ? "border-destructive/70 bg-destructive/5" : "border-border bg-card"}`}>
                  <p className="flex items-center justify-between text-sm font-semibold">
                    {stageLabel(stage.stage_code)}
                    {isBottleneck && <span className="rounded bg-destructive px-1.5 py-0.5 text-xs text-destructive-foreground">gargalo</span>}
                  </p>
                  <p className="mt-1 text-2xl font-semibold tabular-nums">{formatNumber(stage.available)}</p>
                  <p className="text-xs text-muted-foreground">
                    de {formatNumber(stage.nominal)} possíveis · {stage.machines} máquina(s){Number(stage.fraction) < 1 ? ` · ${formatNumber(Number(stage.fraction) * 100)}% das peças` : ""}
                    {stage.target != null ? ` · meta ${formatNumber(stage.target)}` : ""}
                  </p>
                </div>
              );
            })}
          </section>

          {data.suggestions?.length > 0 && (
            <Suggestions suggestions={data.suggestions} canManage={canManage} workspace={workspace} onApplied={onApplied} date={date} shiftCode={shiftCode} />
          )}

          <div className="overflow-x-auto rounded-lg border border-border">
            <table className="w-full text-sm">
              <caption className="sr-only">Máquinas do turno</caption>
              <thead className="bg-muted/40 text-left text-muted-foreground">
                <tr><th className="p-2">Máquina</th><th className="p-2">Etapa</th><th className="p-2">Cobertura</th><th className="p-2">Taxa (/h)</th><th className="p-2">Disponível</th><th className="p-2">Possível</th></tr>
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
            Eficiência {formatNumber(Number(machines[0]?.efficiency ?? 0.85) * 100)}% estimada (o histórico de coletas passa a ser usado na etapa 4). A linha é a etapa mais fraca: melhorar uma etapa que não é gargalo não aumenta a produção.
          </p>
        </>
      )}
    </div>
  );
}

function Metric({ label, value, unit, caption, tone = "neutral" }) {
  const toneClass = tone === "warning" ? "border-amber-500/60" : tone === "ok" ? "border-emerald-500/50" : "border-border";
  return (
    <div className={`rounded-lg border bg-card p-3 ${toneClass}`}>
      <dt className="text-sm text-muted-foreground">{label}</dt>
      <dd className="mt-1">
        <span className="text-2xl font-semibold tabular-nums">{value}</span> <span className="text-sm text-muted-foreground">{unit}</span>
        <p className="text-xs text-muted-foreground">{caption}</p>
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
