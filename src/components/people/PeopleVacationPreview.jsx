import { useState } from "react";
import { CalendarDays, CheckCircle2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { buildVacationPeriod } from "@/lib/peopleCapacityDomain";
import { Notice } from "./PeopleShared";
import { civilDate, fmtNumber } from "./peoplePresentation";
import {
  buildVacationPreview,
  findVacationSuggestions,
} from "./peopleVacationPlanning";

export default function PeopleVacationPreview({
  data,
  form,
  record,
  filters,
  disabled,
  onUseDates,
}) {
  const [suggested, setSuggested] = useState(null);
  const context = buildVacationPreview({ data, form, record });
  const { validation, period } = context;
  const key = JSON.stringify([
    form,
    filters?.from,
    filters?.to,
    data.updated_at,
    period?.revision,
    context.calendar?.revision,
  ]);
  const suggestions = suggested?.key === key ? suggested.items : null;
  const unique = (items) => [
    ...new Map(
      items.map((item) => [`${item.code}:${item.message}`, item]),
    ).values(),
  ];
  return (
    <div className="space-y-3">
      <Notice
        warning={!validation.valid}
        title={
          validation.valid
            ? "Prévia legal compatível"
            : "Pendências da prévia legal"
        }
        text="A prévia considera o calendário e as parcelas cadastradas. Salvar um rascunho não aprova férias; a aprovação revalida a base no servidor."
      >
        <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs">
          <span>
            Gozo proposto:{" "}
            <strong>{fmtNumber(context.currentDays)} dias</strong>
          </span>
          <span>
            Saldo atual:{" "}
            <strong>{fmtNumber(period?.available_days)} dias</strong>
          </span>
          <span>
            Reservado: <strong>{fmtNumber(period?.reserved_days)} dias</strong>
          </span>
        </div>
        {validation.blockers.length > 0 && (
          <ul className="mt-2 space-y-1 list-disc pl-4 text-xs">
            {unique(validation.blockers).map((item) => (
              <li key={`${item.code}:${item.message}`}>
                {item.message}{" "}
                <span className="opacity-75">{item.article}</span>
              </li>
            ))}
          </ul>
        )}
        {validation.warnings.length > 0 && (
          <ul className="mt-2 space-y-1 list-disc pl-4 text-xs">
            {unique(validation.warnings).map((item) => (
              <li key={`${item.code}:${item.message}`}>
                {item.message}{" "}
                <span className="opacity-75">{item.article}</span>
              </li>
            ))}
          </ul>
        )}
        {validation.valid && (
          <p className="mt-2 flex items-center gap-1 text-xs">
            <CheckCircle2 className="size-4" />
            As verificações disponíveis passaram para este rascunho.
          </p>
        )}
      </Notice>
      <div className="rounded-xl border border-slate-200 p-3 dark:border-slate-700">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <p className="text-sm font-semibold">Datas alternativas</p>
            <p className="mt-1 text-xs text-muted-foreground">
              Até cinco opções no período {civilDate(filters?.from)} a{" "}
              {civilDate(filters?.to)}, em ordem de data.
            </p>
          </div>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={
              disabled || !context.canSuggest || !filters?.from || !filters?.to
            }
            onClick={() =>
              setSuggested({
                key,
                items: findVacationSuggestions(context, filters),
              })
            }
          >
            <CalendarDays className="size-4" />
            Sugerir datas
          </Button>
        </div>
        <p className="mt-2 text-xs text-muted-foreground">
          {context.canSuggest
            ? "As opções verificam saldo, parcelamento, aviso e calendário. Não há classificação por impacto operacional; consulte a cobertura antes da decisão."
            : "Informe a duração e valide o vínculo, o direito, o saldo e o calendário completo para habilitar as sugestões."}
        </p>
        {suggestions &&
          (suggestions.length ? (
            <div className="mt-3 space-y-2">
              {suggestions.map((item) => (
                <div
                  key={item.startDate}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-blue-50 p-2 text-xs dark:bg-blue-950/30"
                >
                  <span>
                    <strong>
                      {civilDate(item.startDate)} a {civilDate(item.endDate)}
                    </strong>{" "}
                    · {item.days} dias
                    {item.warnings.length > 0 ? " · documentos pendentes" : ""}
                  </span>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={disabled}
                    onClick={() => onUseDates(item)}
                  >
                    {record?.status && record.status !== "draft"
                      ? "Usar estas datas"
                      : "Usar no rascunho"}
                  </Button>
                </div>
              ))}
            </div>
          ) : (
            <p role="status" className="mt-3 text-xs text-muted-foreground">
              Nenhuma opção passou nas verificações deste recorte. Amplie as
              datas ou confira as pendências.
            </p>
          ))}
      </div>
      <Notice
        title="Impacto operacional"
        text={
          data.capacity?.incomplete
            ? "A escala ou os modelos de capacidade ainda estão incompletos. A prévia legal não comprova a cobertura produtiva."
            : "Consulte Capacidade e cobertura para analisar a disponibilidade. Férias não alteram metas ou o planejamento do PCP automaticamente."
        }
      />
    </div>
  );
}

export function VacationPeriodProposal({ employment, disabled, onApply }) {
  const [policy, setPolicy] = useState("");
  const [message, setMessage] = useState("");
  if (!employment?.admission_date)
    return (
      <Notice
        title="Proposta de período indisponível"
        text="Cadastre e confira a admissão no vínculo laboral para derivar uma proposta de período aquisitivo."
      />
    );
  const leapDay = employment.admission_date.endsWith("02-29");
  function apply() {
    try {
      const proposed = buildVacationPeriod(employment.admission_date, {
        anniversaryPolicy: policy || undefined,
      });
      onApply({
        acquisition_start: proposed.acquisitionStart,
        acquisition_end: proposed.acquisitionEnd,
        concession_end: proposed.concessionEnd,
        validation_status: "pending",
        source: `Proposta derivada da admissão${leapDay ? `; política 29/02: ${policy}` : ""}, pendente de conferência`,
        rules_version: "",
      });
      setMessage(
        "Datas propostas preenchidas. Confira a história laboral e informe o direito validado antes da homologação.",
      );
    } catch (error) {
      setMessage(error.message);
    }
  }
  return (
    <div className="col-span-full rounded-xl border border-blue-100 bg-blue-50/50 p-3 dark:border-blue-900 dark:bg-blue-950/20">
      <p className="text-sm font-semibold">Proposta a partir da admissão</p>
      <p className="mt-1 text-xs text-muted-foreground">
        Admissão: {civilDate(employment.admission_date)}. O primeiro período é
        uma proposta; interrupções e regras da folha precisam ser conferidas. O
        direito em dias permanece como você informou.
      </p>
      {leapDay && (
        <div className="mt-3 space-y-1.5">
          <Label htmlFor="people-anniversary-policy">
            Política de aniversário de 29/02
          </Label>
          <select
            id="people-anniversary-policy"
            className="people-field"
            value={policy}
            onChange={(event) => setPolicy(event.target.value)}
            disabled={disabled}
          >
            <option value="">Escolha a política confirmada pela folha</option>
            <option value="feb28">28/02 em anos não bissextos</option>
            <option value="march1">01/03 em anos não bissextos</option>
          </select>
        </div>
      )}
      <Button
        type="button"
        className="mt-3"
        variant="outline"
        size="sm"
        disabled={disabled || (leapDay && !policy)}
        onClick={apply}
      >
        Preencher proposta do primeiro período
      </Button>
      {message && (
        <p role="status" className="mt-2 text-xs">
          {message}
        </p>
      )}
    </div>
  );
}
