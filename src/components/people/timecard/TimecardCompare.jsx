import { useEffect, useMemo, useState } from "react";
import { AlertTriangle, CheckCircle2, ClipboardCheck, FileText, Loader2, Pencil, Plus } from "lucide-react";
import { Link } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { PeoplePanel, PeopleTable } from "@/components/people/PeopleShared";
import { localInstantInput } from "@/components/people/peoplePresentation";
import { isManualReportAbsence, manualAbsenceReportLink } from "@/lib/manualReportAbsenceProjection";
import { COMPARE_PENDING, COMPARE_STATUS, buildTimecardComparison } from "@/lib/timecard/timecardCompare";
import { fold, formatMinutes } from "@/lib/timecard/timecardParser";

const shortDate = (iso) => (iso ? `${iso.slice(8, 10)}/${iso.slice(5, 7)}` : "—");
const ORIGIN = { manual_daily_report: "relatório manual", cartao_ponto: "folha de ponto" };
const originOf = (row) => [...new Set(row.entries.map((entry) => ORIGIN[entry.source] || "Ausências"))].join(" e ");

function Side({ label, minutes, detail }) {
  if (!label) return <span className="text-muted-foreground">Nada lançado</span>;
  return <span className="timecard-compare-side"><strong>{label}{minutes ? ` · ${formatMinutes(minutes)} h` : ""}</strong>{detail && <small>{detail}</small>}</span>;
}

/** Comparativo entre os lançamentos do período (Ausências e relatório manual) e a folha de ponto carregada. */
export default function TimecardCompare({ period, source, links = {}, query = "", canLaunch = false, canEdit = false, onLaunch, onOpenRecord, renderPerson, titleName = (name) => name }) {
  const data = source.data;
  const result = useMemo(() => (data ? buildTimecardComparison(period.summary, data, { period: { from: period.from, to: period.to }, links }) : null), [period, data, links]);
  const [filter, setFilter] = useState("pending");
  useEffect(() => setFilter("pending"), [period.id]);
  const title = "Lançamentos × folha de ponto";
  if (!result) return (
    <PeoplePanel title={title} className="timecard-compare">
      <p className="timecard-compare-state" role="status">
        {source.error ? <><AlertTriangle aria-hidden="true" />Não foi possível consultar os lançamentos deste período. <button type="button" onClick={() => source.refetch?.()}>Tentar de novo</button></> : <><Loader2 className="animate-spin motion-reduce:animate-none" aria-hidden="true" />Comparando com os lançamentos…</>}
      </p>
    </PeoplePanel>
  );
  const { counts, pending } = result;
  const rows = result.rows.filter((row) => (filter === "all" || (filter === "pending" ? COMPARE_PENDING.includes(row.status) : row.status === filter))
    && (!query || fold(`${row.person_name} ${row.person_code || ""}`).includes(query)));
  const tabs = [["pending", "A conferir", pending], ...Object.entries(COMPARE_STATUS).filter(([key]) => counts[key]).map(([key, item]) => [key, item.label, counts[key]]), ["all", "Tudo", result.rows.length]];
  const canFix = (row) => canEdit && row.entries.length === 1 && !isManualReportAbsence(row.entries[0]) && ["different", "only_system", "no_card"].includes(row.status);
  const open = (row) => onOpenRecord(row.entries[0], row.suggestion && {
    type: row.suggestion.type, label: row.suggestion.label, starts_at: localInstantInput(row.suggestion.starts_at), ends_at: localInstantInput(row.suggestion.ends_at),
  });
  // Uma só: abre o cadastro já com a pessoa, o tipo e o horário da folha. Todas de uma vez: botão do topo.
  const add = (row) => {
    const person = (data.employees || []).find((item) => item.id === row.employee_id);
    onOpenRecord(null, null, { type: row.suggestion.type, starts_at: row.suggestion.starts_at, ends_at: row.suggestion.ends_at,
      person: person ? { employee_id: person.id, name: person.name, corporate_id: person.corporate_id } : { unlisted: true, name: titleName(row.person_name), corporate_id: String(row.person_code || "").replace(/\D/g, ""), cell_id: "", shift: "" } });
  };
  return (
    <PeoplePanel title={title} className="people-absence-records timecard-compare"
      description={`${counts.match} ${counts.match === 1 ? "confere" : "conferem"} · ${pending ? `${pending} para conferir: o que foi lançado aqui não bate com a folha.` : "nenhuma diferença entre o que foi lançado e a folha."}`}
      actions={<div className="timecard-occurrence-filters">
        <div className="people-absence-type-filter" role="group" aria-label="Filtrar o comparativo">
          {tabs.map(([key, label, count]) => <button key={key} type="button" aria-pressed={filter === key} title={COMPARE_STATUS[key]?.hint} onClick={() => setFilter(key)}>{label}<span>{count}</span></button>)}
        </div>
        {canLaunch && counts.only_card > 0 && <Button variant="outline" className="people-button-outline" onClick={onLaunch}><ClipboardCheck className="size-4" />{counts.only_card === 1 ? "Lançar pela folha" : `Lançar as ${counts.only_card} da folha`}</Button>}
      </div>}
    >
      {!rows.length && filter === "pending" && !query ? <p className="timecard-compare-state is-ok"><CheckCircle2 aria-hidden="true" />{result.rows.length ? "Tudo o que foi lançado confere com a folha." : "Nenhuma ausência lançada nem na folha neste período."}</p> : (
        <PeopleTable key={`${filter}-${query}-${period.id}`} rows={rows} pageSize={12} empty="Nada com esse filtro." columns={[
          { key: "person", label: "Colaborador", render: (row) => (row.card_id ? renderPerson(row) : <span className="timecard-compare-side"><strong>{row.person_name}</strong>{row.person_code && <small>Mat. {row.person_code}</small>}</span>) },
          { key: "date", label: "Dia", render: (row) => <span className="timecard-date">{shortDate(row.date_from)}{row.date_to !== row.date_from ? ` a ${shortDate(row.date_to)}` : ""}{row.days > 1 && <small> · {row.days} dias</small>}</span> },
          { key: "system", label: "Lançado", render: (row) => <Side label={row.system_label} minutes={row.system_minutes} detail={row.entries.length ? originOf(row) : ""} /> },
          { key: "card", label: "Folha de ponto", render: (row) => (row.card_label ? <Side label={row.card_label} minutes={row.card_label === "Trabalhou" ? 0 : row.card_minutes} detail={row.punches?.join(" ")} /> : <span className="text-muted-foreground">Não carregada</span>) },
          { key: "result", label: "Resultado", render: (row) => <span className="timecard-compare-result"><span className="timecard-compare-badge" data-status={row.status}>{COMPARE_STATUS[row.status].label}</span>{row.reason && row.status !== "no_card" && <small>{row.reason}</small>}</span> },
          { key: "action", label: "Ação", render: (row) => (canFix(row) ? <button type="button" className="timecard-compare-action" onClick={() => open(row)}><Pencil aria-hidden="true" />Corrigir</button>
            : row.status === "only_card" && canEdit && row.suggestion ? <button type="button" className="timecard-compare-action" onClick={() => add(row)}><Plus aria-hidden="true" />Lançar</button>
            : row.status !== "match" && row.entries[0] && isManualReportAbsence(row.entries[0]) ? <Link className="timecard-compare-action" to={manualAbsenceReportLink(row.entries[0])}><FileText aria-hidden="true" />Abrir relatório</Link> : <span className="text-muted-foreground">—</span>) },
        ]} />
      )}
    </PeoplePanel>
  );
}
