import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { AlertTriangle, ArrowRight, Hourglass, Info, Loader2 } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { shiftWindows, subscribeShiftWindows } from "@/lib/shiftClock";
import { timeBankBalance } from "@/lib/timecard/timeBank";
import { formatMinutes } from "@/lib/timecard/timecardParser";
import { civilDate } from "./peoplePresentation";
import { formTimeBank, timeBankPerson } from "./peopleTimeBank";

const SOURCES = {
  jornada: "Pela jornada cadastrada do dia, sem a pausa da refeição",
  turno: "Pelo horário do turno, sem a pausa da refeição",
  horario: "Pelo horário informado (sem jornada nem turno no cadastro)",
};
const hours = (minutes) => `${formatMinutes(minutes, { sign: true })} h`;
const tone = (minutes) => (minutes < 0 ? "negative" : minutes > 0 ? "positive" : "zero");

/** Saldo do banco de horas e horas a abater, no cadastro de ausência. O saldo só avisa; nunca impede o lançamento. */
export default function PeopleTimeBankFields({ form, field, busy, data, record = null }) {
  const [bank, setBank] = useState({ status: "loading", value: null, message: "" });
  useEffect(() => {
    let active = true;
    import("@/lib/timecard/timecardStore").then(({ fetchTimeBank }) => fetchTimeBank())
      .then((value) => { if (active) setBank({ status: "ready", value, message: "" }); },
        (error) => { if (active) setBank({ status: error?.code === "TIME_BANK_UNAVAILABLE" ? "unavailable" : "error", value: null, message: error?.message || "" }); });
    return () => { active = false; };
  }, []);
  // O horário do turno chega da Capacidade depois da tela: a sugestão acompanha.
  useSyncExternalStore(subscribeShiftWindows, shiftWindows, shiftWindows);
  const person = useMemo(() => timeBankPerson(form, data), [form, data]);
  const balance = useMemo(() => (bank.value && person ? timeBankBalance(bank.value, person, data.employees || [], { excludeId: record?.id }) : null), [bank.value, person, data.employees, record?.id]);
  const amount = formTimeBank(form, data);
  const day = form.starts_at ? form.starts_at.slice(0, 10) : "";
  const inSheet = !!balance && !!day && day <= balance.as_of;
  const counts = ["confirmed", "closed"].includes(form.status);
  const minutes = amount.minutes && !inSheet && counts ? amount.minutes : 0;
  const after = balance ? balance.available - minutes : null;
  const dated = !!(form.starts_at && form.ends_at);

  return (
    <section className="people-time-bank" aria-label="Banco de horas">
      <header><Hourglass aria-hidden="true" /><h3>Banco de horas</h3>{balance && <span>Folha até {civilDate(balance.as_of)}</span>}</header>
      <div className="people-time-bank-body">
        <div className="space-y-1.5">
          <Label htmlFor="person-time-bank-hours">Horas a abater *</Label>
          <Input id="person-time-bank-hours" autoComplete="off" placeholder={amount.suggested ? formatMinutes(amount.suggested.minutes) : "8:00"} value={form.time_bank_hours ?? ""}
            aria-invalid={dated && !!amount.error || undefined} aria-describedby="person-time-bank-help" onChange={(event) => field("time_bank_hours", event.target.value)} disabled={busy} />
          <p id="person-time-bank-help" className={`text-xs ${dated && amount.error ? "text-destructive" : "text-muted-foreground"}`}>
            {!dated ? "Informe o início e o fim: as horas são calculadas sozinhas." : amount.error || (amount.typed ? `Sugestão do sistema: ${formatMinutes(amount.suggested.minutes)} h.` : `${SOURCES[amount.suggested.source]}. Digite para mudar.`)}
          </p>
        </div>
        {bank.status === "loading" && <p className="people-time-bank-note" role="status"><Loader2 className="animate-spin motion-reduce:animate-none" aria-hidden="true" />Lendo o saldo do banco de horas…</p>}
        {["error", "unavailable"].includes(bank.status) && <p className="people-time-bank-note is-warning" role="status"><AlertTriangle aria-hidden="true" /><span>{bank.message}{bank.status === "error" ? " A ausência pode ser registrada assim mesmo." : " Registre como falta por enquanto."}</span></p>}
        {bank.status === "ready" && !person && <p className="people-time-bank-note"><Info aria-hidden="true" />Escolha o colaborador para ver o saldo.</p>}
        {bank.status === "ready" && person && !balance && (
          <p className="people-time-bank-note is-warning"><AlertTriangle aria-hidden="true" /><span>{bank.value?.import ? "A folha de ponto carregada não traz saldo para esta pessoa (a ligação é pela matrícula ou pelo nome completo)." : "Nenhuma folha de ponto carregada neste setor."} A ausência é registrada como banco de horas e o saldo aparece quando a folha for carregada em Cartão de ponto.</span></p>
        )}
        {balance && (
          <dl className="people-time-bank-balance">
            <div><dt>Saldo disponível</dt><dd data-tone={tone(balance.available)}>{hours(balance.available)}</dd>
              <dd className="is-detail">{balance.launches ? `Folha ${hours(balance.loaded)} · ${balance.launches} abatimento(s) depois: ${formatMinutes(-balance.deducted)} h` : "Como veio na folha de ponto"}</dd></div>
            <ArrowRight aria-hidden="true" />
            <div><dt>Este lançamento</dt><dd>{minutes ? `${formatMinutes(-minutes)} h` : "—"}</dd></div>
            <ArrowRight aria-hidden="true" />
            <div data-result={tone(after) || "neutral"}><dt>Saldo depois</dt><dd data-tone={tone(after)} aria-live="polite">{hours(after)}</dd></div>
          </dl>
        )}
      </div>
      {inSheet && <p className="people-time-bank-note"><Info aria-hidden="true" /><span>Este dia já está na folha carregada (até {civilDate(balance.as_of)}): o saldo dela já considera o dia e nada é abatido de novo.</span></p>}
      {!counts && <p className="people-time-bank-note"><Info aria-hidden="true" />O abatimento vale quando a situação for Confirmada ou Encerrada.</p>}
      {after != null && after < 0 && minutes > 0 && <p className="people-time-bank-note is-warning" role="status"><AlertTriangle aria-hidden="true" /><span>O saldo fica negativo em {formatMinutes(-after)} h. O lançamento é permitido; confira com o RH.</span></p>}
    </section>
  );
}
