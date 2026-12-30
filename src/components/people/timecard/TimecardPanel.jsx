import "./timecard.css";
import { lazy, Suspense, useEffect, useMemo, useState } from "react";
import { Bar, BarChart, CartesianGrid, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { AlertTriangle, CalendarClock, CalendarX2, CheckCircle2, ClipboardCheck, Eye, History, Scale, FileUp, FileWarning, FolderUp, Loader2, Receipt, Search, ShieldCheck, Timer, Trash2, TrendingDown, TrendingUp, Users, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import ExportReportMenu from "@/components/reports/ExportReportMenu";
import { PeoplePanel, PeopleTable } from "@/components/people/PeopleShared";
import { BANK_STATUS, IMPACT_LABELS, MINOR_MINUTES, buildTimecardPeriods } from "@/lib/timecard/timecardAnalysis";
import { fold, formatMinutes } from "@/lib/timecard/timecardParser";
import { createTimecardReport } from "@/lib/timecard/timecardReport";
import { WORKDAY_SOURCES, bankDays, buildWorkdays, formatDays, formatDecimalDays, parseWorkday } from "@/lib/timecard/timecardDays";
import { usePeopleWorkspace } from "@/hooks/usePeopleWorkspace";
import TimecardLaunchDialog from "./TimecardLaunchDialog";
import TimecardReplaceDialog from "./TimecardReplaceDialog";
const TimecardScheduleDialog = lazy(() => import("./TimecardScheduleDialog"));
const TimecardCompare = lazy(() => import("./TimecardCompare"));
import { TIMECARD_KIND_LABELS, fetchTimeBank } from "@/lib/timecard/timecardStore";
import { timeBankDeductions } from "@/lib/timecard/timeBank";

// Polaridade do saldo: azul = crédito, vermelho = negativo (par divergente validado do guia de gráficos).
const NEGATIVE_FILL = "#ec4647";
const POSITIVE_FILL = "#257de0";
const PARTICLES = new Set(["de", "da", "do", "das", "dos", "e"]);
const ROMAN = /^(i|ii|iii|iv|v|vi|vii|viii|ix|x)$/;

export const titleName = (name) => String(name || "").toLocaleLowerCase("pt-BR").split(/\s+/).filter(Boolean)
  .map((word, index) => (ROMAN.test(word) && index ? word.toLocaleUpperCase("pt-BR") : index && PARTICLES.has(word) ? word : word.charAt(0).toLocaleUpperCase("pt-BR") + word.slice(1))).join(" ");
/** Marcas redondas do eixo (1, 2, 5, 10, 20, 25, 50... horas) que cobrem o intervalo. */
const axisTicks = (min, max) => {
  const raw = Math.max(1, (max - min) / 5);
  const step = [1, 2, 5, 10, 20, 25, 50, 100, 200, 250, 500].find((value) => value >= raw) || Math.ceil(raw / 500) * 500;
  const ticks = [];
  for (let value = Math.ceil(min / step) * step; value <= max; value += step) ticks.push(value);
  return ticks;
};
const shortName = (name) => {
  const parts = titleName(name).split(" ").filter((word) => !PARTICLES.has(word));
  return parts.length > 2 ? `${parts[0]} ${parts[parts.length - 1]}` : parts.join(" ");
};
const compactName = (name) => {
  const parts = shortName(name).split(" ");
  return parts.length > 1 ? `${parts[0]} ${parts[parts.length - 1][0]}.` : parts[0];
};
/** Telas estreitas: o gráfico encurta os nomes e abre mais espaço para os saldos escritos ao lado das barras. */
function useNarrow(query = "(max-width: 640px)") {
  const [narrow, setNarrow] = useState(() => typeof window !== "undefined" && !!window.matchMedia?.(query)?.matches);
  useEffect(() => {
    const list = window.matchMedia?.(query);
    if (!list) return undefined;
    const update = () => setNarrow(!!list.matches);
    update();
    list.addEventListener?.("change", update);
    return () => list.removeEventListener?.("change", update);
  }, [query]);
  return narrow;
}
const initials = (name) => titleName(name).split(" ").filter((word) => !PARTICLES.has(word)).slice(0, 2).map((word) => word[0]).join("").toLocaleUpperCase("pt-BR") || "?";
const fullDate = (iso) => (iso ? `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}` : "—");
const shortDate = (iso) => (iso ? `${iso.slice(8, 10)}/${iso.slice(5, 7)}` : "—");
const signed = (minutes) => formatMinutes(minutes, { sign: true });
const debitLabel = (minutes) => (minutes == null ? "—" : formatMinutes(-minutes));
/** Período do relatório: o cartão traz início e fim; o relatório de banco de horas às vezes só a data do saldo. */
export const periodLabel = (period) => (period?.from && period?.to ? `${fullDate(period.from)} a ${fullDate(period.to)}`
  : period?.to ? `até ${fullDate(period.to)}` : "sem data no relatório");
const clock = (iso) => (iso ? new Intl.DateTimeFormat("pt-BR", { hour: "2-digit", minute: "2-digit", day: "2-digit", month: "2-digit" }).format(new Date(iso)) : "");
const STATUS_ICONS = { negative: TrendingDown, positive: TrendingUp };
const DAY_STATUS = { folga: "Folga", trabalho_folga: "Trabalho em folga", ferias: "Férias", abonado: "Abonado", sem_jornada: "Sem jornada", trabalho: "Normal" };

/** Card do resumo; com onClick vira atalho: filtra a lista e rola até a informação que ele mostra. */
function Kpi({ tone, icon: Icon, label, value, unit, hint, onClick, active = false, target }) {
  const content = <>
    <span className="people-absence-kpi-icon" aria-hidden="true"><Icon /></span>
    {/* div, não span: as regras antigas do módulo pintam todo span filho direto do card como o ícone. */}
    <div className="min-w-0 flex-1 timecard-kpi-body">
      <div className="people-absence-kpi-head"><span className="people-kpi-label">{label}</span></div>
      <strong>{value}{unit && <span>{unit}</span>}</strong>
      <small>{hint}</small>
    </div>
  </>;
  if (!onClick) return <div className="people-kpi people-absence-kpi timecard-kpi" data-tone={tone}>{content}</div>;
  return (
    <button type="button" className="people-kpi people-absence-kpi timecard-kpi timecard-kpi-link" data-tone={tone} aria-pressed={active} title={`Ver ${target}`} onClick={onClick}>
      {content}
    </button>
  );
}

function BankBadge({ status }) {
  const Icon = STATUS_ICONS[status];
  return <span className="timecard-bank-badge" data-status={status}>{Icon && <Icon aria-hidden="true" />}{BANK_STATUS[status]?.label}</span>;
}

function ImpactBadge({ impact }) {
  return <span className="timecard-impact" data-impact={impact}>{IMPACT_LABELS[impact] || impact}</span>;
}

function PersonCell({ person, onOpen }) {
  return (
    <span className="people-absence-person">
      <i aria-hidden="true">{initials(person.name)}</i>
      <span className="min-w-0">
        <button type="button" className="timecard-person-link" onClick={() => onOpen(person.id)}>{titleName(person.name)}</button>
        <span className="people-absence-person-meta">{[person.code && `Mat. ${person.code}`, titleName(person.role), person.kind === "bank" && "relatório de banco de horas"].filter(Boolean).join(" · ")}</span>
      </span>
    </span>
  );
}

/** Barra com a ponta arredondada no lado do valor e o saldo escrito logo depois dela. */
function BankBar({ x, y, width, height, payload }) {
  const negative = payload.balance < 0;
  const left = Math.min(x, x + width);
  const size = Math.abs(width);
  const radius = Math.min(4, size, height / 2);
  const right = left + size;
  const path = !size ? null : negative
    ? `M${right},${y} H${left + radius} A${radius},${radius} 0 0 0 ${left},${y + radius} V${y + height - radius} A${radius},${radius} 0 0 0 ${left + radius},${y + height} H${right} Z`
    : `M${left},${y} H${right - radius} A${radius},${radius} 0 0 1 ${right},${y + radius} V${y + height - radius} A${radius},${radius} 0 0 1 ${right - radius},${y + height} H${left} Z`;
  return (
    <g className="timecard-bank-bar">
      {path && <path d={path} fill={negative ? NEGATIVE_FILL : POSITIVE_FILL} />}
      <text x={negative ? left - 6 : right + 6} y={y + height / 2} textAnchor={negative ? "end" : "start"} dominantBaseline="central" className="timecard-bank-bar-label">
        {signed(payload.balance)}
      </text>
    </g>
  );
}

function BankTooltip({ active, payload }) {
  const row = active && payload?.[0]?.payload;
  if (!row) return null;
  return (
    <div className="timecard-tooltip">
      <strong>{titleName(row.name)}</strong>
      {row.code && <span>Matrícula {row.code}</span>}
      <dl>
        <dt>Saldo anterior</dt><dd>{signed(row.previous)}</dd>
        <dt>Crédito no mês</dt><dd>{signed(row.credit)}</dd>
        <dt>Débito no mês</dt><dd>{debitLabel(row.debit)}</dd>
        <dt>Saldo atual</dt><dd><b>{signed(row.balance)}</b></dd>
        <dt>Em dias</dt><dd>{formatDays(row.days)}</dd>
      </dl>
      {row.workday && <span>Jornada de {formatMinutes(row.workday.minutes)} h · {WORKDAY_SOURCES[row.workday.source]}</span>}
    </div>
  );
}

function BankChart({ people, onOpen, workdays }) {
  const narrow = useNarrow();
  const known = people.filter((person) => person.bank.balance != null).sort((a, b) => a.bank.balance - b.bank.balance);
  const trimmed = known.length > 30;
  const rows = (trimmed ? [...known.slice(0, 15), ...known.slice(-15)] : known).map((person) => ({
    id: person.id, name: person.name, code: person.code, label: narrow ? compactName(person.name) : shortName(person.name), hours: person.bank.balance / 60,
    balance: person.bank.balance, previous: person.bank.previous, credit: person.bank.credit, debit: person.bank.debit,
    workday: workdays?.get(person.id), days: bankDays(person.bank.balance, workdays?.get(person.id)?.minutes),
  }));
  if (!rows.length) return <p className="people-absence-footnote">Os cartões não trazem o saldo do banco de horas.</p>;
  const min = Math.min(0, ...rows.map((row) => row.hours));
  const max = Math.max(0, ...rows.map((row) => row.hours));
  const pad = Math.max(1, (max - min) * (narrow ? 0.34 : 0.16));
  const dense = rows.length > 16;
  const domain = [min < 0 ? min - pad : 0, max > 0 ? max + pad : 0];
  return (
    <div className="timecard-chart">
      <ul className="timecard-legend" aria-label="Legenda">
        <li><i style={{ background: NEGATIVE_FILL }} />Negativo · cobrar</li>
        <li><i style={{ background: POSITIVE_FILL }} />Positivo · crédito</li>
      </ul>
      <div role="img" aria-label={`Saldo do banco de horas de ${rows.length} colaboradores, do mais negativo ao mais positivo. A tabela Banco de horas traz os mesmos valores.`}>
        <ResponsiveContainer width="100%" height={rows.length * (dense ? 22 : 30) + 44}>
          <BarChart data={rows} layout="vertical" margin={{ top: 4, right: 12, bottom: 4, left: 4 }} barCategoryGap={dense ? 4 : 8}>
            <CartesianGrid horizontal={false} stroke="hsl(var(--border))" />
            <XAxis type="number" domain={domain} ticks={axisTicks(domain[0], domain[1])} tickFormatter={(value) => `${value}h`} tick={{ fontSize: 11, fill: "hsl(var(--muted-foreground))" }} axisLine={false} tickLine={false} allowDecimals={false} />
            <YAxis type="category" dataKey="label" width={narrow ? 86 : 156} interval={0} tick={{ fontSize: 11, fill: "hsl(var(--foreground))" }} axisLine={false} tickLine={false} />
            <ReferenceLine x={0} stroke="hsl(var(--muted-foreground))" strokeWidth={1} />
            <Tooltip content={<BankTooltip />} cursor={{ fill: "hsl(var(--muted) / .45)" }} isAnimationActive={false} />
            <Bar dataKey="hours" barSize={dense ? 12 : 16} shape={(props) => <BankBar {...props} />} onClick={(row) => onOpen(row.id)} isAnimationActive={false} className="cursor-pointer" />
          </BarChart>
        </ResponsiveContainer>
      </div>
      {trimmed && <p className="people-absence-footnote">Mostrando os 15 menores e os 15 maiores saldos. A tabela abaixo traz todos os {known.length} colaboradores.</p>}
    </div>
  );
}

function TypeBreakdown({ rows, active, onSelect }) {
  const max = Math.max(1, ...rows.map((row) => row.count));
  if (!rows.length) return <p className="people-absence-footnote">Nenhuma ausência, atraso ou saída antecipada acima de {MINOR_MINUTES} minutos.</p>;
  return (
    <ul className="timecard-types">
      {rows.map((row) => (
        <li key={row.type}>
          <button type="button" aria-pressed={active === row.type} onClick={() => onSelect(active === row.type ? "" : row.type)}>
            <span className="timecard-types-label"><span>{row.label}</span><small>{row.people} pessoa(s) · {formatMinutes(row.minutes)} h · <ImpactBadge impact={row.impact} /></small></span>
            <span className="timecard-types-track" aria-hidden="true"><span data-impact={row.impact} style={{ width: `${(row.count / max) * 100}%` }} /></span>
            <strong>{row.count}</strong>
          </button>
        </li>
      ))}
    </ul>
  );
}

function PersonDialog({ person, workday, onClose }) {
  if (!person) return null;
  const dayStatus = (day) => {
    if (day.occurrences.length) return "";
    if (day.values?.excused) return `Abonado ${formatMinutes(day.values.excused)}`;
    return day.label || DAY_STATUS[day.status] || "";
  };
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="leoflow-design-dialog people-dialog timecard-dialog">
        <DialogHeader>
          <DialogTitle>{titleName(person.name)}</DialogTitle>
          <DialogDescription>
            {[person.code && `Matrícula ${person.code}`, titleName(person.role), person.team].filter(Boolean).join(" · ")} · {periodLabel(person.period)}
          </DialogDescription>
        </DialogHeader>
        <div className="timecard-person-stats">
          <div><span>Saldo anterior</span><strong>{signed(person.bank.previous)}</strong></div>
          <div><span>Crédito no mês</span><strong>{signed(person.bank.credit)}</strong></div>
          <div><span>Débito no mês</span><strong>{debitLabel(person.bank.debit)}</strong></div>
          <div data-status={person.bank.status}><span>Saldo atual</span><strong>{signed(person.bank.balance)}</strong><BankBadge status={person.bank.status} /></div>
          <div className="timecard-person-days"><span>Saldo em dias</span><strong>{formatDays(bankDays(person.bank.balance, workday?.minutes))}</strong>
            {workday && <small>Jornada de {formatMinutes(workday.minutes)} h · {WORKDAY_SOURCES[workday.source]}</small>}</div>
          {person.kind !== "bank" && <>
          <div><span>Trabalhadas · noturnas</span><strong>{formatMinutes(person.worked_minutes)} <small>+ {formatMinutes(person.night_minutes)}</small></strong></div>
          <div><span>Descontos em folha</span><strong>{formatMinutes(person.discount_minutes)}</strong></div>
          <div><span>Horas extras</span><strong>{formatMinutes(person.overtime_minutes)}</strong></div>
          <div><span>Abonadas</span><strong>{formatMinutes(person.excused_minutes)}</strong></div>
          </>}
        </div>
        {person.warnings.length > 0 && <p className="timecard-warning"><AlertTriangle aria-hidden="true" />{person.warnings.join(" ")}</p>}
        {person.kind === "bank" ? (
          <p className="timecard-bank-note">Veio de um relatório só de banco de horas ({person.source}): não há marcações por dia, ausências ou descontos para mostrar.</p>
        ) : <>{person.compact && <p className="timecard-bank-note">Carga do histórico: ficaram guardados só os dias com ocorrência; as marcações dos outros dias foram apagadas quando uma carga mais nova chegou.</p>}<div className="timecard-days">
          <table className="people-table">
            <thead><tr><th scope="col">Data</th><th scope="col">Marcações</th><th scope="col" className="text-right">Trabalhadas</th><th scope="col" className="text-right">Noturnas</th><th scope="col" className="text-right">Crédito BH</th><th scope="col" className="text-right">Débito BH</th><th scope="col" className="text-right">Falta/atraso</th><th scope="col" className="text-right">Extras</th><th scope="col">Situação</th></tr></thead>
            <tbody>
              {person.days.map((day) => {
                const values = day.values || {};
                const extras = (values.overtime_50 || 0) + (values.overtime_60 || 0) + (values.overtime_80 || 0) + (values.overtime_100 || 0);
                const show = (value) => (value ? formatMinutes(value) : "");
                return (
                  <tr key={day.date || day.day} data-occurrence={day.occurrences.length ? day.occurrences[0].impact : undefined} data-off={["folga", "ferias"].includes(day.status) || undefined}>
                    <th scope="row">{shortDate(day.date)} <small>{day.weekday}</small></th>
                    <td>{day.punches.length ? day.punches.join(" ") : <span className="text-muted-foreground">{day.note || "—"}</span>}</td>
                    <td className="people-number">{show(values.worked)}</td>
                    <td className="people-number">{show(values.night)}</td>
                    <td className="people-number">{show(values.bank_credit)}</td>
                    <td className="people-number">{show(values.bank_debit)}</td>
                    <td className="people-number">{show(values.absence_late)}</td>
                    <td className="people-number">{show(extras)}</td>
                    <td>
                      {day.occurrences.map((item) => <span key={item.type} className="timecard-type" data-impact={item.impact} title={item.detail}>{item.label}</span>)}
                      {dayStatus(day) && <span className="text-muted-foreground">{dayStatus(day)}</span>}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div></>}
      </DialogContent>
    </Dialog>
  );
}

function ReadingState({ progress, onCancel }) {
  const percent = progress.total ? Math.round((progress.done / progress.total) * 100) : 0;
  return (
    <section className="timecard-reading" role="status" aria-live="polite">
      <Loader2 className="animate-spin motion-reduce:animate-none" aria-hidden="true" />
      <div>
        <strong>Lendo os cartões de ponto… {progress.done} de {progress.total} arquivo(s)</strong>
        <span className="timecard-progress" aria-hidden="true"><span style={{ width: `${percent}%` }} /></span>
        {progress.current && <small>{progress.current}</small>}
      </div>
      <Button variant="outline" onClick={onCancel}>Cancelar</Button>
    </section>
  );
}

function FileIssues({ files, duplicates }) {
  const issues = files.filter((file) => file.status !== "ok" || file.check === "mismatch" || file.unread?.length)
    .map((file) => (file.unread?.length ? { ...file, message: `a tabela de dias não foi reconhecida e ficaram fora da carga: ${file.unread.map((item) => titleName(item.name) || item.code).join(", ")}` }
      : file.check === "mismatch" ? { ...file, message: "a soma das linhas não bate com o Total Geral do relatório; confira se todas as linhas foram lidas" } : file));
  if (!issues.length && !duplicates.length) return null;
  return (
    <details className="timecard-files">
      <summary><FileWarning aria-hidden="true" />{issues.length ? `${issues.length} arquivo(s) não lido(s) ou para conferir` : ""}{issues.length && duplicates.length ? " · " : ""}{duplicates.length ? `${duplicates.length} cartão(ões) repetido(s) ignorado(s)` : ""}</summary>
      <ul>
        {issues.map((file) => <li key={file.name}><strong>{file.name}</strong> · {file.message}</li>)}
        {duplicates.map((item, index) => <li key={`${item.code}-${index}`}><strong>{titleName(item.name) || item.code}</strong> · cartão repetido em {item.source}</li>)}
      </ul>
    </details>
  );
}

/** Cartões lidos com ressalva: o aviso aparece na tela principal, sem precisar abrir cada cartão. */
function ReadingWarnings({ people, onOpen }) {
  const flagged = people.filter((person) => person.warnings.length);
  if (!flagged.length) return null;
  return (
    <details className="timecard-files timecard-reading-warnings" open={flagged.length <= 5}>
      <summary><AlertTriangle aria-hidden="true" />{flagged.length} cartão(ões) com aviso de leitura: confira antes de usar os números</summary>
      <ul>
        {flagged.map((person) => <li key={person.id}><button type="button" className="timecard-person-link" onClick={() => onOpen(person.id)}>{titleName(person.name)}</button> · {person.warnings.join(" ")}</li>)}
      </ul>
    </details>
  );
}

/** Filtro do histórico: tipo de carga e qual carga consultar (a atual ou uma anterior guardada no sistema). */
function HistoryFilter({ timecard }) {
  const [kind, setKind] = useState("");
  const imports = timecard.history || [];
  if (!timecard.persisted || !imports.length) return null;
  const shown = imports.filter((item) => !kind || item.kind === kind || item.id === timecard.result?.importId);
  const label = (item) => `${item.status === "current" ? "Atual" : "Histórico"} · ${TIMECARD_KIND_LABELS[item.kind] || item.kind} · ${periodLabel({ from: item.period_from, to: item.period_to })} · ${item.employees} pessoa(s) · carregado em ${clock(item.created_at)}${item.created_by_name ? ` por ${item.created_by_name}` : ""}`;
  return (
    <div className="timecard-history" role="group" aria-label="Consultar cargas salvas">
      <select aria-label="Tipo de carga" className="people-field" value={kind} onChange={(event) => setKind(event.target.value)}>
        <option value="">Todos os tipos</option>
        {Object.entries(TIMECARD_KIND_LABELS).map(([value, text]) => <option key={value} value={value}>{text}</option>)}
      </select>
      <select aria-label="Carga salva para consultar" className="people-field" value={timecard.result?.importId || ""} disabled={timecard.loadingSaved}
        onChange={(event) => event.target.value && timecard.open(event.target.value)}>
        {!timecard.result?.importId && <option value="">Escolha uma carga salva…</option>}
        {shown.map((item) => <option key={item.id} value={item.id}>{label(item)}</option>)}
      </select>
      {timecard.loadingSaved && <Loader2 className="size-4 animate-spin motion-reduce:animate-none" aria-label="Abrindo a carga" />}
    </div>
  );
}

export function TimecardEmpty({ onPickFolder, onPickFiles, onDrop, failure, onDismissFailure }) {
  const [over, setOver] = useState(false);
  return (
    <>
      {failure && (
        <div role="alert" className="people-notice people-notice-warning timecard-failure">
          <AlertTriangle className="mt-0.5 size-5 shrink-0" aria-hidden="true" />
          <div className="min-w-0 flex-1">
            <p className="font-semibold">{failure.message}</p>
            {failure.files?.filter((file) => file.status !== "ok").length > 0 && (
              <ul>{failure.files.filter((file) => file.status !== "ok").slice(0, 8).map((file) => <li key={file.name}>{file.name} · {file.message}</li>)}</ul>
            )}
          </div>
          <button type="button" className="timecard-icon-button" aria-label="Fechar aviso" onClick={onDismissFailure}><X aria-hidden="true" /></button>
        </div>
      )}
      <section
        className={`timecard-dropzone${over ? " is-over" : ""}`}
        aria-label="Carregar cartões de ponto"
        onDragOver={(event) => { event.preventDefault(); setOver(true); }}
        onDragLeave={() => setOver(false)}
        onDrop={(event) => { event.preventDefault(); setOver(false); onDrop(event.dataTransfer); }}
      >
        <span className="timecard-dropzone-icon" aria-hidden="true"><FolderUp /></span>
        <h2>Carregue a pasta com o ponto dos colaboradores</h2>
        <p>O sistema lê os PDFs do cartão de ponto e separa sozinho as faltas, os atrasos, as saídas antecipadas, os descontos em folha e o saldo do banco de horas de cada pessoa. Também aceita o relatório só de banco de horas.</p>
        <div className="timecard-dropzone-actions">
          <Button className="people-button" onClick={onPickFolder}><FolderUp className="size-4" />Carregar pasta</Button>
          <Button variant="outline" onClick={onPickFiles}><FileUp className="size-4" />Selecionar PDFs</Button>
        </div>
        <small>Ou arraste a pasta para cá · cartão de ponto ou banco de horas · um PDF por colaborador ou um PDF com todos</small>
      </section>
      <p className="timecard-privacy"><ShieldCheck aria-hidden="true" />Os arquivos são lidos neste navegador e não são enviados ao servidor. A análise fica nesta aba até você limpar ou fechar.</p>
    </>
  );
}

export default function TimecardPanel(props) {
  const { timecard } = props;
  return (
    <>
      <TimecardReplaceDialog loss={timecard.replacement} periodLabel={periodLabel} personLabel={(person) => titleName(person.name) || person.code}
        onConfirm={timecard.confirmReplacement} onCancel={timecard.cancelReplacement} />
      <TimecardAnalysis {...props} />
    </>
  );
}

function TimecardAnalysis({ timecard, onPickFolder, onPickFiles, onDrop, userName = "", workspace = null, onShowRecords = () => {}, onOpenRecord = null, openSchedules = false, onSchedulesOpened = () => {} }) {
  const result = timecard.result;
  const periods = useMemo(() => (result?.cards?.length ? buildTimecardPeriods(result.cards) : []), [result]);
  const [periodId, setPeriodId] = useState("");
  const [search, setSearch] = useState("");
  const [bankFilter, setBankFilter] = useState("");
  const [typeFilter, setTypeFilter] = useState("");
  // Grupos de ocorrência dos atalhos dos cards: dia inteiro e desconto em folha.
  const typeMatches = (item) => !typeFilter || (typeFilter === "__full" ? item.full_day && item.type !== "sem_marcacao"
    : typeFilter === "__discount" ? item.impact === "desconto" : item.type === typeFilter);
  const [showMinor, setShowMinor] = useState(false);
  const [openId, setOpenId] = useState("");
  const [shortcut, setShortcut] = useState("");
  const [launching, setLaunching] = useState(false);
  const [scheduling, setScheduling] = useState(false);
  const period = periods.find((item) => item.id === periodId) || periods[0];
  const [workdayText, setWorkdayText] = useState("");
  // Lançamentos do período da folha, que pode ser outro que não o do filtro da página.
  const canCompare = !!period?.from && !!period?.to && !period.summary.bank_only && !!workspace?.data
    && (workspace.data.permissions?.manage_hr_records === true || workspace.data.permissions?.manage_schedules === true);
  const base = usePeopleWorkspace({ from: period?.from || "", to: period?.to || "", capacity: false, goals: false, detail: true, enabled: canCompare });
  // Jornada de cada pessoa para converter o saldo em dias (cadastro de Jornadas > horário do cartão > padrão).
  const workdays = useMemo(() => buildWorkdays(period?.summary.people || [], workspace?.data || {}, { defaultMinutes: result?.settings?.workday, links: result?.links || {} }),
    [period, workspace?.data, result?.settings?.workday, result?.links]);

  // Ausências por banco de horas lançadas depois da folha atual: o saldo da tabela já mostra o que resta.
  const [bankLedger, setBankLedger] = useState(null);
  const currentSheet = !!result?.importId && result.status !== "archived";
  useEffect(() => {
    if (!currentSheet || !workspace?.data) { setBankLedger(null); return undefined; }
    let active = true;
    fetchTimeBank().then((value) => { if (active) setBankLedger(value); }, () => { if (active) setBankLedger(null); });
    return () => { active = false; };
  }, [currentSheet, result?.importId, workspace?.data]);
  const deductions = useMemo(() => (bankLedger?.import?.id === result?.importId ? timeBankDeductions({ ...bankLedger, links: result?.links || {} }, workspace?.data?.employees || []) : new Map()), [bankLedger, result?.importId, result?.links, workspace?.data?.employees]);

  // Atalho do aviso "Taxa de absenteísmo indisponível": abre direto o cadastro de jornadas do cartão.
  const scheduleReady = !!period && !period.summary.bank_only && result?.status !== "archived" && workspace?.data?.permissions?.manage_schedules === true;
  useEffect(() => {
    // Espera a análise e o cadastro do setor carregarem antes de decidir.
    if (!openSchedules || !period || !workspace?.data) return;
    if (scheduleReady) setScheduling(true);
    onSchedulesOpened();
  }, [openSchedules, scheduleReady, !!period, !!workspace?.data]);
  if (timecard.progress) return <ReadingState progress={timecard.progress} onCancel={timecard.cancel} />;
  const notice = timecard.notice ? (
    <div role="alert" className="people-notice people-notice-warning timecard-failure">
      <AlertTriangle className="mt-0.5 size-5 shrink-0" aria-hidden="true" />
      <p className="min-w-0 flex-1">{timecard.notice}</p>
      <button type="button" className="timecard-icon-button" aria-label="Fechar aviso" onClick={timecard.dismissNotice}><X aria-hidden="true" /></button>
    </div>
  ) : null;
  if (!period) return <>{notice}<HistoryFilter timecard={timecard} /><TimecardEmpty onPickFolder={onPickFolder} onPickFiles={onPickFiles} onDrop={onDrop} failure={timecard.failure} onDismissFailure={timecard.dismissFailure} /></>;

  const { summary } = period;
  const query = fold(search);
  const matches = (name, code) => !query || fold(`${name} ${code || ""}`).includes(query);
  const people = summary.people.filter((person) => matches(person.name, person.code));
  const bankRows = people.filter((person) => !bankFilter || (bankFilter === "overtime" ? person.overtime_minutes > 0 : person.bank.status === bankFilter))
    .sort((a, b) => (a.bank.balance ?? 0) - (b.bank.balance ?? 0) || a.name.localeCompare(b.name, "pt-BR"));
  const occurrenceRows = summary.occurrences
    .filter((item) => (showMinor || !item.minor) && typeMatches(item) && matches(item.person_name, item.person_code))
    .sort((a, b) => String(a.date).localeCompare(String(b.date)) || a.person_name.localeCompare(b.person_name, "pt-BR"));
  const personById = new Map(summary.people.map((person) => [person.id, person]));
  const open = personById.get(openId);
  const files = result.files || [];
  const readFiles = files.filter((file) => file.status === "ok").length;
  const bankCounts = { negative: summary.negative.count, positive: summary.positive.count, zero: summary.zero };
  const getReport = () => createTimecardReport(period, { generatedBy: userName, includeMinor: showMinor, files: readFiles, workdays: workdays.byPerson });
  const daysOf = (person) => bankDays(person.bank.balance, workdays.byPerson.get(person.id)?.minutes);
  const scrollTo = (id) => window.requestAnimationFrame(() => document.getElementById(id)?.scrollIntoView({ behavior: "smooth", block: "start" }));
  const goBank = (filter) => { setSearch(""); setBankFilter(filter); setShortcut(filter || "all"); scrollTo("timecard-bank"); };
  const goOccurrences = (filter) => { setSearch(""); setTypeFilter(filter); setShortcut(filter); scrollTo("timecard-occurrences"); };
  const sumDays = (list) => list.reduce((total, person) => total + (daysOf(person)?.value || 0), 0);
  const negativeDays = sumDays(summary.people.filter((person) => person.bank.status === "negative"));
  const positiveDays = sumDays(summary.people.filter((person) => person.bank.status === "positive"));
  const dayCount = (value) => `${value.toLocaleString("pt-BR", { maximumFractionDigits: 1, signDisplay: "exceptZero" }).replace("-", "−")} dia(s)`;
  const onDefault = [...workdays.byPerson.values()].filter((row) => row.source === "padrao").length;
  const defaultWorkday = result.settings?.workday || workdays.suggested;
  const saveWorkday = () => {
    const minutes = parseWorkday(workdayText);
    if (minutes) timecard.setSettings({ workday: minutes });
    setWorkdayText("");
  };
  const permissions = workspace?.data?.permissions || {};
  // Mesma permissão do "Registrar ausência": o servidor confere de novo em cada lançamento.
  const canLaunch = !!workspace?.data && (permissions.manage_hr_records === true || permissions.manage_schedules === true);
  const canSchedule = !!workspace?.data && permissions.manage_schedules === true;
  const launched = result.launched || {};
  const archived = result.status === "archived";
  const bankOnly = summary.bank_only;

  return (
    <div className="timecard">
      {notice}
      {timecard.failure && (
        <div role="alert" className="people-notice people-notice-warning timecard-failure">
          <AlertTriangle className="mt-0.5 size-5 shrink-0" aria-hidden="true" />
          <p className="min-w-0 flex-1"><span className="font-semibold">{timecard.failure.message}</span> A análise anterior continua abaixo.</p>
          <button type="button" className="timecard-icon-button" aria-label="Fechar aviso" onClick={timecard.dismissFailure}><X aria-hidden="true" /></button>
        </div>
      )}
      <header className="timecard-toolbar">
        <div className="min-w-0">
          <h2>{bankOnly ? "Banco de horas" : "Cartão de ponto"} · {periodLabel(period)}</h2>
          <p>{summary.employees} colaborador(es) · {readFiles} arquivo(s) lido(s){files.some((file) => file.check === "ok") ? " · soma conferida com o Total Geral do relatório" : ""} · {result.stored ? <span className="timecard-saved"><CheckCircle2 aria-hidden="true" />salvo no sistema em {clock(result.savedAt)}</span> : `carregado em ${clock(result.loadedAt)} só neste navegador`}</p>
        </div>
        <div className="timecard-toolbar-actions">
          {periods.length > 1 && (
            <select aria-label="Período do cartão de ponto" className="people-field" value={period.id} onChange={(event) => { setPeriodId(event.target.value); setOpenId(""); }}>
              {periods.map((item) => <option key={item.id} value={item.id}>{item.summary.bank_only ? "Banco de horas " : ""}{periodLabel(item)} · {item.summary.employees}</option>)}
            </select>
          )}
          {canSchedule && !bankOnly && !archived && <Button variant="outline" className="people-button-outline" onClick={() => setScheduling(true)} title="Cria a jornada prevista de cada dia de trabalho do cartão: base dos indicadores e da taxa de absenteísmo"><CalendarClock className="size-4" />Cadastrar jornadas</Button>}
          {canLaunch && !bankOnly && !archived && <Button className="people-button" onClick={() => setLaunching(true)}><ClipboardCheck className="size-4" />Lançar em Ausências</Button>}
          <ExportReportMenu getReport={getReport} formats={["xlsx", "pdf", "csv"]} />
          <Button variant="outline" className="people-button-outline" onClick={onPickFolder}><FolderUp className="size-4" />Carregar outra pasta</Button>
          {!result.stored && <Button variant="ghost" onClick={timecard.clear} title="Remove a análise desta aba"><Trash2 className="size-4" />Limpar</Button>}
        </div>
      </header>
      <HistoryFilter timecard={timecard} />
      {archived && (
        <div className="timecard-archived" role="status">
          <History aria-hidden="true" />
          <p className="min-w-0 flex-1"><strong>Consulta do histórico.</strong> Carga substituída em {clock(result.archivedAt)} por uma mais nova. Ficaram guardados os totais, o banco de horas e os dias com ocorrência; as marcações dos outros dias foram apagadas.</p>
          <Button variant="outline" onClick={() => timecard.open()}>Voltar para a carga atual</Button>
        </div>
      )}
      <FileIssues files={files} duplicates={result.duplicates || []} />
      <ReadingWarnings key={`${result.importId || result.loadedAt}-${period.id}`} people={summary.people} onOpen={setOpenId} />

      <section className="timecard-kpis" data-compact={bankOnly || undefined} aria-label="Resumo do cartão de ponto">
        <Kpi tone="slate" icon={Users} label="Colaboradores" value={summary.employees} hint={periodLabel(period)} target="todos no banco de horas" active={shortcut === "all"} onClick={() => goBank("")} />
        <Kpi tone="red" icon={TrendingDown} label="Banco negativo · cobrar" target="quem tem banco negativo" active={shortcut === "negative"} onClick={() => goBank("negative")} value={summary.negative.count} hint={summary.negative.count ? `${formatMinutes(summary.negative.minutes)} h · ${dayCount(negativeDays)}` : "Ninguém com saldo negativo"} />
        <Kpi tone="blue" icon={TrendingUp} label="Banco positivo" target="quem tem banco positivo" active={shortcut === "positive"} onClick={() => goBank("positive")} value={summary.positive.count} hint={summary.positive.count ? `+${formatMinutes(summary.positive.minutes)} h · ${dayCount(positiveDays)}` : "Ninguém com crédito"} />
        {bankOnly ? (
          <Kpi tone="purple" icon={Scale} label="Saldo geral do banco" target="todos os saldos" onClick={() => goBank("")} value={signed(summary.bank_net)} unit="h" hint={`${summary.zero} zerado(s) · soma de todos os saldos`} />
        ) : <>
        <Kpi tone="pink" icon={CalendarX2} label="Ausências de dia inteiro" target="as ausências de dia inteiro" active={shortcut === "__full"} onClick={() => goOccurrences("__full")} value={summary.full_absences.count} hint={`${summary.full_absences.people} pessoa(s) · ${summary.partial.count} atraso(s) e saída(s)`} />
        <Kpi tone="orange" icon={Receipt} label="Descontos em folha" target="as ocorrências descontadas em folha" active={shortcut === "__discount"} onClick={() => goOccurrences("__discount")} value={formatMinutes(summary.discount.minutes)} unit="h" hint={summary.discount.people ? `${summary.discount.people} pessoa(s) · faltas e atrasos` : "Sem faltas ou atrasos a descontar"} />
        <Kpi tone="purple" icon={Timer} label="Horas extras" target="quem fez horas extras" active={shortcut === "overtime"} onClick={() => goBank("overtime")} value={formatMinutes(summary.overtime.minutes)} unit="h" hint={summary.overtime.people ? `${summary.overtime.people} pessoa(s) · 50% a 100%` : "Sem horas extras"} />
        </>}
      </section>

      {canCompare && (
        <Suspense fallback={null}>
          <TimecardCompare period={period} source={base} links={result.links || {}} query={query} canLaunch={canLaunch && !archived} canEdit={!!onOpenRecord && permissions.manage_hr_records === true}
            onLaunch={() => setLaunching(true)} onOpenRecord={onOpenRecord} titleName={titleName} renderPerson={(row) => <PersonCell person={personById.get(row.card_id) || { id: row.card_id, name: row.person_name, code: row.person_code }} onOpen={setOpenId} />} />
        </Suspense>
      )}

      <div className="timecard-grid">
        <PeoplePanel title="Saldo do banco de horas" description="Do mais negativo ao mais positivo · passe o mouse para ver crédito e débito do mês, clique para abrir o cartão" className="timecard-chart-panel">
          <BankChart people={summary.people} onOpen={setOpenId} workdays={workdays.byPerson} />
        </PeoplePanel>
        {!bankOnly && <PeoplePanel title="Ocorrências por tipo" description={`Acima de ${MINOR_MINUTES} min · clique para filtrar a lista`} className="timecard-types-panel">
          <TypeBreakdown rows={summary.byType} active={typeFilter} onSelect={(type) => { setTypeFilter(type); document.getElementById("timecard-occurrences")?.scrollIntoView({ behavior: "smooth", block: "start" }); }} />
          {summary.review.count > 0 && <p className="timecard-review"><AlertTriangle aria-hidden="true" />{summary.review.count} dia(s) para conferir: marcação ímpar ou dia de trabalho sem marcação.</p>}
        </PeoplePanel>}
      </div>

      <label className="people-reference-search timecard-search"><Search aria-hidden="true" /><Input aria-label="Buscar colaborador no cartão de ponto" placeholder="Buscar colaborador ou matrícula" value={search} onChange={(event) => setSearch(event.target.value)} /></label>

      <div id="timecard-bank" className="timecard-anchor" />
      <PeoplePanel
        title="Banco de horas"
        description={bankOnly ? "Crédito, débito e saldo como vieram no relatório de banco de horas; o saldo anterior é calculado (saldo − crédito + débito) e o que não dá para calcular aparece como —." : "Saldo anterior + crédito − débito do mês = saldo atual, como no rodapé de cada cartão."}
        className="people-absence-records timecard-bank"
        actions={<div className="timecard-bank-actions">
          <div className="people-absence-type-filter" role="group" aria-label="Filtrar pelo saldo">
            {[["", "Todos", summary.employees], ["negative", "Negativo", bankCounts.negative], ["positive", "Positivo", bankCounts.positive], ["zero", "Zerado", bankCounts.zero],
              ...(bankOnly ? [] : [["overtime", "Com horas extras", summary.overtime.people]])].map(([value, label, count]) => (
              <button key={value || "all"} type="button" aria-pressed={bankFilter === value} onClick={() => { setBankFilter(value); setShortcut(""); }}>{label}<span>{count}</span></button>
            ))}
          </div>
          <label className="timecard-workday" title="Usada para converter em dias quem não tem jornada no cadastro nem horário no cartão">
            Jornada padrão
            <input inputMode="numeric" aria-label="Jornada padrão em horas por dia" placeholder={formatMinutes(defaultWorkday)} value={workdayText}
              onChange={(event) => setWorkdayText(event.target.value)} onBlur={saveWorkday} onKeyDown={(event) => { if (event.key === "Enter") saveWorkday(); }} />
            <small>h/dia · {onDefault ? `usada por ${onDefault}` : "ninguém usa"}</small>
          </label>
        </div>}
      >
        <PeopleTable
          key={`bank-${bankFilter}-${query}-${period.id}`}
          rows={bankRows}
          pageSize={15}
          empty="Nenhum colaborador com esse saldo."
          columns={[
            { key: "person", label: "Colaborador", render: (person) => <PersonCell person={person} onOpen={setOpenId} /> },
            { key: "team", label: "Equipe", render: (person) => person.team || "—" },
            { key: "previous", label: "Saldo anterior", numeric: true, render: (person) => signed(person.bank.previous) },
            { key: "credit", label: "Crédito no mês", numeric: true, render: (person) => signed(person.bank.credit) },
            { key: "debit", label: "Débito no mês", numeric: true, render: (person) => debitLabel(person.bank.debit) },
            { key: "balance", label: "Saldo atual", numeric: true, render: (person) => <strong className="timecard-balance">{signed(person.bank.balance)}</strong> },
            ...(bankRows.some((person) => deductions.has(person.id)) ? [
              { key: "available", label: "Disponível agora", numeric: true, render: (person) => {
                const row = deductions.get(person.id);
                return <span className="timecard-days-cell"><strong className="timecard-balance">{signed(row?.available ?? person.bank.balance)}</strong>{row && <small>{formatMinutes(-row.deducted)} em {row.launches} {row.launches === 1 ? "ausência" : "ausências"}</small>}</span>;
              } },
            ] : []),
            { key: "days", label: "Em dias", render: (person) => {
              const workday = workdays.byPerson.get(person.id);
              return (
                <span className="timecard-days-cell">
                  <strong>{formatDays(daysOf(person))}</strong>
                  <small>{formatDecimalDays(daysOf(person))} · {formatMinutes(workday?.minutes)} h/dia, {WORKDAY_SOURCES[workday?.source] || "—"}</small>
                </span>
              );
            } },
            ...(bankFilter === "overtime" ? [{ key: "overtime", label: "Horas extras", numeric: true, render: (person) => (
              <span className="timecard-days-cell"><strong>{formatMinutes(person.overtime_minutes)} h</strong>
                <small>{["overtime_50", "overtime_60", "overtime_80", "overtime_100"].filter((key) => person.overtime?.[key]).map((key) => `${key.slice(9)}%: ${formatMinutes(person.overtime[key])}`).join(" · ")}</small></span>
            ) }] : []),
            { key: "status", label: "Situação", render: (person) => <BankBadge status={person.bank.status} /> },
            { key: "open", label: "Cartão", render: (person) => <button type="button" className="timecard-icon-button" aria-label={`Ver o cartão de ${titleName(person.name)}`} title="Ver o cartão" onClick={() => setOpenId(person.id)}><Eye aria-hidden="true" /></button> },
          ]}
        />
      </PeoplePanel>

      {!bankOnly && <div id="timecard-occurrences" className="timecard-anchor">
        <PeoplePanel
          title="Ausências, atrasos e descontos"
          description={`${occurrenceRows.length} ocorrência(s) · o lançamento mostra se as horas foram descontadas na folha ou no banco de horas`}
          className="people-absence-records timecard-occurrences"
          actions={<div className="timecard-occurrence-filters">
            <div className="people-absence-type-filter" role="group" aria-label="Filtrar por ocorrência">
              <button type="button" aria-pressed={!typeFilter} onClick={() => { setTypeFilter(""); setShortcut(""); }}>Todas<span>{summary.occurrences.filter((item) => showMinor || !item.minor).length}</span></button>
              <button type="button" aria-pressed={typeFilter === "__full"} onClick={() => { setTypeFilter("__full"); setShortcut(""); }}>Dia inteiro<span>{summary.full_absences.count}</span></button>
              <button type="button" aria-pressed={typeFilter === "__discount"} onClick={() => { setTypeFilter("__discount"); setShortcut(""); }}>Desconto em folha<span>{summary.occurrences.filter((item) => !item.minor && item.impact === "desconto").length}</span></button>
              {summary.byType.map((row) => <button key={row.type} type="button" aria-pressed={typeFilter === row.type} onClick={() => { setTypeFilter(row.type); setShortcut(""); }}>{row.label}<span>{row.count}</span></button>)}
            </div>
            {summary.minor.count > 0 && (
              <label className="timecard-minor-toggle"><input type="checkbox" checked={showMinor} onChange={(event) => setShowMinor(event.target.checked)} />Mostrar diferenças de até {MINOR_MINUTES} min ({summary.minor.count})</label>
            )}
          </div>}
        >
          <PeopleTable
            key={`occ-${typeFilter}-${showMinor}-${query}-${period.id}`}
            rows={occurrenceRows}
            pageSize={15}
            empty="Nenhuma ocorrência com esses filtros."
            columns={[
              { key: "person", label: "Colaborador", render: (item) => <PersonCell person={personById.get(item.card_id) || { id: item.card_id, name: item.person_name, code: item.person_code }} onOpen={setOpenId} /> },
              { key: "date", label: "Data", render: (item) => <span className="timecard-date">{shortDate(item.date)} <small>{item.weekday}</small></span> },
              { key: "type", label: "Ocorrência", render: (item) => (
                <span className="timecard-type-cell">
                  <span className="timecard-type" data-impact={item.impact}>{item.label}</span>
                  {launched[item.id] && <span className="timecard-launched"><CheckCircle2 aria-hidden="true" />Em Ausências</span>}
                </span>
              ) },
              { key: "minutes", label: "Horas", numeric: true, render: (item) => formatMinutes(item.minutes) },
              { key: "impact", label: "Lançamento", render: (item) => <ImpactBadge impact={item.impact} /> },
              { key: "detail", label: "Detalhe", render: (item) => (
                <span className="timecard-detail">
                  {item.detail}{item.dsr_risk ? " · conferir o DSR da semana" : ""}
                  {item.punches?.length > 0 && <small>Marcações: {item.punches.join(" ")}</small>}
                </span>
              ) },
            ]}
          />
        </PeoplePanel>
      </div>}

      <details className="people-absence-method timecard-method">
        <summary>Como o sistema lê o cartão de ponto</summary>
        <ul>
          <li>Saldo, créditos, débitos, faltas, atrasos e extras vêm das colunas e do rodapé do próprio cartão. Nada é recalculado por fora das regras do sistema de ponto.</li>
          <li><strong>Desconto em folha</strong> = horas de falta + horas de atraso do rodapé. Horas lançadas no banco (débito BH) não são descontadas na folha.</li>
          <li><strong>Atraso</strong> e <strong>saída antecipada</strong> comparam a primeira e a última marcação com o horário do dia. Diferenças de até {MINOR_MINUTES} min ficam ocultas por padrão.</li>
          <li><strong>Marcação incompleta</strong> (número ímpar de batidas) e dia de trabalho sem marcação ficam para conferência.</li>
          <li><strong>Relatório só de banco de horas</strong> (sem as marcações do dia): o saldo é lido pela coluna do cabeçalho (Saldo Atual, Saldo Final) ou pelo rótulo do bloco de cada colaborador. Sem isso o arquivo aparece como não reconhecido, para não mostrar saldo errado. Se o mesmo colaborador vier no cartão de ponto do mesmo período, vale o cartão.</li>
          <li>Os PDFs são lidos neste navegador; nenhum arquivo é enviado ao servidor.</li>
        </ul>
      </details>
      <PersonDialog person={open} workday={open ? workdays.byPerson.get(open.id) : null} onClose={() => setOpenId("")} />
      {scheduling && canSchedule && (
        <Suspense fallback={null}>
          <TimecardScheduleDialog period={period} workspace={workspace} links={result.links || {}} onClose={() => setScheduling(false)} />
        </Suspense>
      )}
      {launching && canLaunch && (
        <TimecardLaunchDialog
          period={period}
          workspace={canCompare && base.data ? { ...workspace, data: base.data, refetch: () => { workspace.refetch?.(); base.refetch?.(); } } : workspace}
          launched={launched}
          links={result.links || {}}
          onLinksChange={timecard.setLinks}
          onLaunched={timecard.markLaunched}
          onShowRecords={onShowRecords}
          onClose={() => setLaunching(false)}
        />
      )}
    </div>
  );
}
