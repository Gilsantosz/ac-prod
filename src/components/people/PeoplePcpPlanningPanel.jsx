import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { CalendarClock, ArrowRight, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from "@/components/ui/dialog";
import { usePeopleWorkspace } from "@/hooks/usePeopleWorkspace";
import { addCivilDays } from "@/lib/peopleCapacityDomain";
import {
  assessPcpPeopleCapacity,
  proposePcpPeopleRevision,
} from "@/lib/peoplePcpCapacity";
import { getUnitLabel } from "@/lib/productionUnitRules";

const fmt = (n) =>
  n == null ? "—" : n.toLocaleString("pt-BR", { maximumFractionDigits: 3 });
export default function PeoplePcpPlanningPanel({
  tasks,
  stations,
  canEdit,
  busy,
  revisionStatus,
  onApply,
}) {
  const dates = tasks
    .map((t) => t.date)
    .filter(Boolean)
    .sort();
  const from =
    dates[0] ||
    new Intl.DateTimeFormat("sv-SE", { timeZone: "America/Sao_Paulo" }).format(
      new Date(),
    );
  const to = addCivilDays(dates.at(-1) || from, 14);
  const workspace = usePeopleWorkspace({ from, to });
  const data = workspace.data;
  const [proposal, setProposal] = useState(null);
  const [failure, setFailure] = useState("");
  const [applying, setApplying] = useState(false);
  const identity = JSON.stringify([
    workspace.scope?.id,
    workspace.scope?.generation,
    workspace.scope?.accountId,
    data?.revision,
    data?.updated_at,
    data?.capacity?.projection_horizon,
    data?.permissions,
    tasks,
    stations,
  ]);
  const [assessment, assessmentFailure] = useMemo(() => {
    if (!data?.capacity) return [null, null];
    try {
      return [
        assessPcpPeopleCapacity({
          tasks,
          stations: stations || [],
          capacity: data.capacity,
          from,
          to,
        }),
        null,
      ];
    } catch (error) {
      return [null, error.message || "Base de cobertura não confirmada."];
    }
  }, [data, tasks, stations, from, to]);
  if (data?.config?.pilot_enabled === false || !tasks.length) return null;
  const allowed =
    canEdit &&
    (data?.permissions?.manage_schedules ||
      data?.permissions?.manage_hr_records);
  const simulate = () => {
    setFailure("");
    setProposal({
      ...proposePcpPeopleRevision({
        tasks,
        stations: stations || [],
        capacity: data.capacity,
        from,
        to,
        makeTaskId: () => crypto.randomUUID(),
      }),
      identity,
    });
  };
  const apply = async () => {
    setApplying(true);
    setFailure("");
    try {
      if (
        !allowed ||
        workspace.error ||
        workspace.isLoading ||
        !assessment ||
        assessmentFailure
      )
        throw new Error(
          "A cobertura ou sua autorização precisa ser confirmada novamente. Atualize e simule antes de aplicar.",
        );
      if (proposal.identity !== identity)
        throw new Error(
          "A programação ou a cobertura mudou. Simule novamente antes de aplicar.",
        );
      await onApply(proposal);
      setProposal(null);
    } catch (error) {
      setFailure(error.message || "Não foi possível preparar a revisão.");
    } finally {
      setApplying(false);
    }
  };
  return (
    <section
      className="space-y-3 rounded-2xl border border-blue-200 bg-blue-50/40 p-4 dark:border-blue-900 dark:bg-blue-950/20"
      aria-label="Capacidade de pessoas no PCP"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="flex items-center gap-2 text-sm font-bold">
            <CalendarClock className="size-4 text-blue-600" />
            Programação com a equipe disponível
          </h3>
          <p className="mt-1 text-xs text-muted-foreground">
            Previsão por célula, turno, posto e unidade. A carga nominal e a
            revisão publicada permanecem preservadas.
          </p>
        </div>
        <div className="flex gap-2">
          <Button asChild variant="outline" size="sm">
            <Link to={`/capacidade-pessoas?from=${from}&to=${to}`}>
              Conferir cobertura
            </Link>
          </Button>
          {allowed && (
            <Button
              size="sm"
              disabled={
                busy || !assessment || workspace.isLoading || !!workspace.error
              }
              onClick={simulate}
            >
              Simular redistribuição <ArrowRight className="ml-2 size-4" />
            </Button>
          )}
        </div>
      </div>
      {workspace.error || assessmentFailure ? (
        <p role="alert" className="text-xs text-amber-700">
          Não foi possível confirmar a disponibilidade de pessoas.
          {assessmentFailure && (
            <span className="mt-1 block">
              A cobertura precisa ser atualizada para o período da programação.
              Confira a base e simule novamente.
            </span>
          )}
        </p>
      ) : !assessment ? (
        <p role="status" className="text-xs text-muted-foreground">
          Consultando jornadas e modelos...
        </p>
      ) : (
        <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
          {assessment.groups.map((group, index) => (
            <article
              key={index}
              className="rounded-xl border bg-card p-3 text-xs"
            >
              <b>
                {group.cell} · {group.date} · {group.shift}º Turno
              </b>
              <p className="mt-2">
                Carga: {fmt(group.quantity)} / previsão: {fmt(group.capacity)}{" "}
                {getUnitLabel(group.unit)}
              </p>
              <p
                className={`mt-1 ${group.excess > 0 ? "text-amber-700 dark:text-amber-300" : "text-muted-foreground"}`}
              >
                {!group.complete
                  ? "Base incompleta: confira jornada, modelo e unidade."
                  : group.excess > 0
                    ? `Excesso previsto: ${fmt(group.excess)} ${getUnitLabel(group.unit)}`
                    : "Carga dentro da previsão."}
              </p>
            </article>
          ))}
        </div>
      )}
      <Dialog
        open={!!proposal}
        onOpenChange={(open) => {
          if (!open && !applying) setProposal(null);
        }}
      >
        <DialogContent className="max-h-[88dvh] max-w-2xl overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Prévia de revisão da programação</DialogTitle>
            <DialogDescription>
              Redistribuição conservadora nos próximos 14 dias, usando jornadas
              e capacidade conhecidas. A origem, a unidade e o volume de cada
              pedido são preservados.
            </DialogDescription>
          </DialogHeader>
          {proposal?.pending?.length > 0 && (
            <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
              <b>A proposta ainda tem pendências</b>
              <ul className="mt-2 list-disc pl-5">
                {proposal.pending.map((item, index) => (
                  <li key={index}>
                    {item.message || item.reason || String(item)}
                  </li>
                ))}
              </ul>
            </div>
          )}
          <div className="space-y-2">
            {proposal?.changes.map((change, index) => (
              <div key={index} className="rounded-lg border p-3 text-xs">
                <b>
                  Pedido{" "}
                  {tasks.find((t) => t.id === change.taskId)?.orderLabel ||
                    change.orderId}
                </b>
                <p className="mt-1">
                  Antes: {change.before.date} · {fmt(change.before.quantity)}{" "}
                  {getUnitLabel(change.unit)}
                </p>
                <p className="mt-1">
                  Proposta:{" "}
                  {change.after
                    .map(
                      (row) =>
                        `${row.date} · ${fmt(row.quantity)} ${getUnitLabel(change.unit)}`,
                    )
                    .join(" / ")}
                </p>
              </div>
            ))}
            {proposal?.complete && !proposal.changes.length && (
              <p className="text-sm text-muted-foreground">
                A carga já cabe na previsão conhecida. Nenhuma redistribuição
                necessária.
              </p>
            )}
          </div>
          <p className="text-xs text-muted-foreground">
            O servidor confere versão, origem e saldos ao salvar. A publicação
            continua sendo uma decisão separada do PCP.
          </p>
          {failure && (
            <p role="alert" className="text-sm text-destructive">
              {failure}
            </p>
          )}
          <DialogFooter>
            <Button
              variant="outline"
              disabled={applying}
              onClick={() => setProposal(null)}
            >
              Fechar prévia
            </Button>
            <Button
              disabled={
                busy ||
                applying ||
                !allowed ||
                !!workspace.error ||
                workspace.isLoading ||
                !assessment ||
                !!assessmentFailure ||
                !proposal?.complete ||
                !proposal?.changes.length ||
                proposal?.identity !== identity
              }
              onClick={apply}
            >
              {applying ? (
                <Loader2 className="mr-2 size-4 animate-spin" />
              ) : null}
              {revisionStatus === "draft"
                ? "Aplicar ao rascunho"
                : "Criar revisão de rascunho"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </section>
  );
}
