import { useMemo, useState } from "react";
import { keepPreviousData, useQueries, useQuery } from "@tanstack/react-query";
import { ArrowRight, Loader2, Plus, Scale, UserPlus, UserX, Users, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { fetchCapacityCalendar, formatNumber, stageLabel } from "@/lib/capacityEngineService";
import { useSectors } from "@/hooks/useSectors";
import { EXTRA, MIN_LEVEL, absentOperators, bestPersonFor, extraChanges, fetchSectorSnapshot, joinSectors, levelFor, lineBalance, makeChange, missingPeople, sectorBalance, sectorGoal,
  simulateShift, simulationBase, simulationEvents, stagesWithoutRate, suggestChanges } from "@/lib/capacitySimulation";

const percent = (value) => (value == null ? "—" : `${formatNumber(value * 100)}%`);
const countPeople = (count) => `${count} ${count === 1 ? "pessoa" : "pessoas"}`;
const listStages = (items) => items.join(", ").replace(/, ([^,]*)$/, " e $1");

/** Botão do painel do turno. A simulação só é montada (e só consulta) quando a janela abre. */
export default function PeopleSimulation({ board, setup, sector, scopeKey, lotsReady = false, disabled }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button type="button" variant="outline" className="h-9" disabled={disabled} onClick={() => setOpen(true)} aria-haspopup="dialog"><Scale className="size-4" aria-hidden="true" />Simular pessoas</Button>
      {open && <SimulationDialog board={board} setup={setup} sector={sector} scopeKey={scopeKey} lotsReady={lotsReady} onClose={() => setOpen(false)} />}
    </>
  );
}

const templateOf = (setup, shift) => setup?.shift_templates?.find((item) => item.code === shift);
/** Setor pronto para a conta: painel, pessoas e ausentes do dia. */
function sectorEntry({ id, name, board, setup, calendar }) {
  const absent = absentOperators({ absences: calendar?.absences, template: templateOf(setup, board.shift_code), date: board.date, timeZone: calendar?.timezone });
  return { id, name, board, base: simulationBase({ board, setup, absent }) };
}

function SimulationDialog({ board, setup, sector, scopeKey, lotsReady, onClose }) {
  const { date, shift_code: shift } = board;
  const [extra, setExtra] = useState([]);
  const { sectors: allowed = [] } = useSectors();
  const others = allowed.filter((item) => item.id !== sector.id && item.active !== false);
  const calendar = useQuery({
    queryKey: ["capacity-engine", "simulation-absences", ...scopeKey, date],
    queryFn: ({ signal }) => fetchCapacityCalendar({ from: date, to: date, signal }),
    staleTime: 30000,
  });
  const chosen = others.filter((item) => extra.includes(item.id));
  const snapshots = useQueries({ queries: chosen.map((item) => ({
    queryKey: ["capacity-engine", "simulation-sector", ...scopeKey, item.id, date, shift],
    queryFn: ({ signal }) => fetchSectorSnapshot({ sector: item.id, date, shift, lotsReady, signal }),
    staleTime: 30000, retry: false,
  })) });
  // As bases só mudam quando chega dado novo; a simulação em curso não recomeça a cada desenho.
  const stamp = snapshots.map((query) => query.dataUpdatedAt).join();
  const entries = useMemo(() => (calendar.data ? [sectorEntry({ ...sector, board, setup, calendar: calendar.data }),
    ...chosen.flatMap((item, index) => { const data = snapshots[index]?.data; return data?.board?.machines?.length ? [sectorEntry({ id: item.id, name: item.name, ...data })] : []; })] : null),
  [calendar.data, board, setup, sector.id, sector.name, extra, stamp]);
  const toggle = (id) => setExtra((current) => (current.includes(id) ? current.filter((item) => item !== id) : [...current, id]));

  return (
    <Dialog open onOpenChange={(value) => { if (!value) onClose(); }}>
      <DialogContent className="simulation-dialog max-h-[92dvh] overflow-y-auto sm:max-w-4xl">
        <DialogHeader>
          <DialogTitle>Simular pessoas · {shift[1]}º turno, {date.split("-").reverse().join("/")}</DialogTitle>
          <DialogDescription>Troque pessoas de posto, reponha uma ausência ou acrescente alguém e veja como a fábrica fica. É só simulação: nada muda na escala nem na coleta.</DialogDescription>
        </DialogHeader>
        {others.length > 0 && (
          <fieldset className="simulation-sectors">
            <legend>Setores na simulação</legend>
            <label data-checked="true"><input type="checkbox" checked disabled />{sector.name}<small>setor aberto</small></label>
            {others.map((item) => { const query = snapshots[chosen.findIndex((row) => row.id === item.id)]; return (
              <label key={item.id} data-checked={extra.includes(item.id)}><input type="checkbox" checked={extra.includes(item.id)} onChange={() => toggle(item.id)} />{item.name}{query?.isFetching && <Loader2 className="size-3 animate-spin" aria-label="Carregando" />}</label>); })}
          </fieldset>
        )}
        {chosen.map((item, index) => {
          const query = snapshots[index];
          if (query.error) return <p key={item.id} role="alert" className="text-sm text-destructive">{item.name} ficou fora da conta. {query.error.message}</p>;
          if (query.data && !query.data.board) return <p key={item.id} role="status" className="simulation-note"><strong>{item.name}</strong> ainda não tem a capacidade configurada: faltam turnos, máquinas e metas. Abra o setor {item.name} e configure em Capacidade &gt; Configurar para ele entrar na conta.</p>;
          if (query.data && !query.data.board.machines?.length) return <p key={item.id} role="status" className="simulation-note"><strong>{item.name}</strong> não tem o {shift[1]}º turno programado neste dia.</p>;
          return null;
        })}
        {calendar.isLoading ? <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="size-4 animate-spin" aria-hidden="true" />Conferindo quem está no turno…</p>
          : calendar.error ? <p role="alert" className="text-sm text-destructive">Não foi possível conferir as ausências do dia. {calendar.error.message}</p>
            : <Simulator entries={entries} scopeKey={scopeKey} />}
      </DialogContent>
    </Dialog>
  );
}

function Simulator({ entries, scopeKey }) {
  const base = useMemo(() => joinSectors(entries), [entries]);
  const [saved, setChanges] = useState([]);
  const [message, setMessage] = useState("");
  const many = entries.length > 1;
  // Setor retirado da simulação leva junto as mudanças que dependiam dele.
  const known = new Set(base.machines.map((machine) => machine.id));
  const changes = saved.filter((item) => (!item.from || known.has(item.from)) && (!item.to || known.has(item.to)));
  const results = useQueries({ queries: entries.map((entry) => {
    const events = simulationEvents(entry.base, changes);
    return { queryKey: ["capacity-engine", "simulation", ...scopeKey, entry.id, entry.base.date, entry.base.shift, JSON.stringify(entry.base.fractions), JSON.stringify(events)],
      queryFn: ({ signal }) => simulateShift({ sector: entry.id, base: entry.base, changes, signal }),
      enabled: events.length > 0, placeholderData: keepPreviousData, staleTime: 60000, retry: false };
  }) });
  const rows = entries.map((entry, index) => {
    const goal = sectorGoal(entry), touched = simulationEvents(entry.base, changes).length > 0, stages = touched ? results[index].data?.after?.stages : entry.board.stages;
    return { ...entry, goal, limit: many ? goal : entry.base.goal, before: lineBalance(entry.board.stages, many ? goal : entry.base.goal), after: stages ? lineBalance(stages, many ? goal : entry.base.goal) : null,
      loading: touched && results[index].isFetching, error: touched ? results[index].error : null };
  });
  const between = many && { before: sectorBalance(rows.map((row) => ({ id: row.id, name: row.name, line: row.before.line, goal: row.goal }))),
    after: rows.every((row) => row.after) ? sectorBalance(rows.map((row) => ({ id: row.id, name: row.name, line: row.after.line, goal: row.goal }))) : null };
  const [home] = rows;
  const changed = changes.length > 0;
  const names = new Map(base.people.map((person) => [person.id, person.name]));
  const sectorName = new Map(entries.map((entry) => [entry.id, entry.name]));
  const machineName = new Map(base.machines.map((machine) => [machine.id, many ? `${machine.name} (${sectorName.get(machine.sector)})` : machine.name]));
  const stageName = (code) => { const [first, second] = String(code).split("|"); return second ? `${sectorName.get(first)} · ${stageLabel(second)}` : stageLabel(first); };
  const needs = missingPeople(base, changes);
  const lacking = needs.reduce((sum, need) => sum + need.people, 0);
  const away = base.people.filter((person) => person.absent && person.machineId);
  const change = (next, text = "") => { setChanges(next); setMessage(text); };

  function balance() {
    const next = suggestChanges(base, changes);
    const added = next.length - changes.length;
    change(next, added ? `${added} ${added === 1 ? "troca sugerida" : "trocas sugeridas"} com as pessoas deste turno.`
      : "Nenhuma troca entre as pessoas deste turno melhora a linha. Veja abaixo quem ainda falta.");
  }
  function cover(person) {
    const option = bestPersonFor(base, changes, [person.machineId]);
    if (option) return change([...changes, option.change], `${names.get(option.change.person)} cobre ${person.name}.`);
    return change([...changes, makeChange(base, EXTRA, person.machineId)], `Ninguém do turno cobre ${person.name} sem parar outra etapa. A simulação usa uma pessoa a mais.`);
  }

  return (
    <div className="space-y-4">
      <dl className="simulation-summary" aria-live="polite">
        {many ? <Summary label="Equilíbrio entre setores" before={percent(between.before.index)} after={between.after && percent(between.after.index)} changed={changed}
          caption={between.after?.weakest ? `Mais atrasado: ${sectorName.get(between.after.weakest)}` : "100% = todos atendem a mesma parte da própria meta"} />
          : <Summary label="Linha no turno" before={formatNumber(home.before.line)} after={home.after && formatNumber(home.after.line)} unit="peças" changed={changed}
            caption={home.after?.weakest ? `Etapa mais fraca: ${stageLabel(home.after.weakest)}${home.limit ? `. Meta: ${formatNumber(home.limit)}` : ""}` : "Sem etapa com meta para comparar"} />}
        <Summary label={many ? `Equilíbrio dentro de ${home.name}` : "Equilíbrio da fábrica"} before={percent(home.before.index)} after={home.after && percent(home.after.index)} changed={changed}
          caption="100% = todas as etapas passam a mesma quantidade ou a meta" />
        <Summary label="Pessoas na simulação" before={null} after={String(changes.length)} changed={false}
          caption={changed ? `${changes.filter((item) => item.person !== EXTRA).length} do turno, ${changes.filter((item) => item.person === EXTRA).length} a mais` : "Nenhuma mudança ainda"} />
      </dl>

      {many && <SectorChart rows={rows} />}
      {rows.map((row) => { const withoutRate = stagesWithoutRate(row.board.stages); return (
        <div key={row.id} className="space-y-1">
          {row.error && <p role="alert" className="text-sm text-destructive">Não foi possível calcular esta simulação{many ? ` em ${row.name}` : ""}. {row.error.message}</p>}
          <BalanceChart title={many ? `${row.name}: peças que cada etapa passa no turno` : "Peças que cada etapa passa no turno"} before={row.before} after={row.after} goal={row.limit} loading={row.loading} />
          {withoutRate.length > 0 && <p className="text-xs text-muted-foreground">{many ? `${row.name}: ` : ""}{listStages(withoutRate.map(stageLabel))} {withoutRate.length === 1 ? "fica" : "ficam"} fora da conta: falta a meta na unidade da etapa.</p>}
        </div>); })}

      <div className="flex flex-wrap gap-2">
        <Button type="button" onClick={balance}><Scale className="size-4" aria-hidden="true" />{many ? "Equilibrar os setores com as pessoas do turno" : "Equilibrar com as pessoas do turno"}</Button>
        {changed && <Button type="button" variant="outline" onClick={() => change([])}>Limpar simulação</Button>}
      </div>
      {message && <p role="status" className="text-sm">{message}</p>}

      {away.length > 0 && (
        <section aria-label="Ausentes neste turno" className="simulation-box">
          <h3><UserX className="size-4" aria-hidden="true" />Ausentes neste turno</h3>
          <ul>{away.map((person) => (
            <li key={person.id}><span><strong>{person.name}</strong> <small>{machineName.get(person.machineId)}</small></span>
              <Button type="button" size="sm" variant="outline" disabled={changes.some((item) => item.to === person.machineId)} onClick={() => cover(person)}>Simular reposição</Button></li>
          ))}</ul>
        </section>
      )}

      <section aria-label="Mudanças simuladas" className="simulation-box">
        <h3><Users className="size-4" aria-hidden="true" />Mudanças simuladas</h3>
        {changed && <ul>{changes.map((item) => {
          const low = item.person !== EXTRA && item.to && levelFor(base, item.person, base.machines.find((machine) => machine.id === item.to)) < MIN_LEVEL;
          return (
            <li key={item.id}>
              <span><strong>{item.person === EXTRA ? "Pessoa a mais" : names.get(item.person)}</strong>{" "}
                <small>{item.from ? machineName.get(item.from) : item.person === EXTRA ? "reposição" : "sem posto hoje"} <ArrowRight className="inline size-3" aria-label="para" /> {item.to ? machineName.get(item.to) : "fora do turno"}</small>
                {low && <small className="simulation-warning">sem nível para esta máquina</small>}</span>
              <Button type="button" size="sm" variant="ghost" aria-label={`Tirar a mudança de ${item.person === EXTRA ? "pessoa a mais" : names.get(item.person)}`} onClick={() => change(changes.filter((other) => other.id !== item.id))}><X className="size-4" aria-hidden="true" /></Button>
            </li>
          );
        })}</ul>}
        <ChangeForm base={base} changes={changes} stageName={stageName} machineName={machineName} onAdd={(personId, machineId) => change([...changes, makeChange(base, personId, machineId)])} />
      </section>

      {needs.length > 0 && (
        <section aria-label="Pessoas que faltam" className="simulation-box" data-tone="warning">
          <h3><UserPlus className="size-4" aria-hidden="true" />{many ? `Para todos os setores baterem a meta ainda ${lacking === 1 ? "falta" : "faltam"} ${countPeople(lacking)}` : base.goal ? `Para passar ${formatNumber(base.goal)} peças ainda ${lacking === 1 ? "falta" : "faltam"} ${countPeople(lacking)}` : `Para todos os postos terem gente ${lacking === 1 ? "falta" : "faltam"} ${countPeople(lacking)}`}</h3>
          <ul>{needs.map((need) => <li key={need.stage_code}><span><strong>{stageName(need.stage_code)}</strong> <small>{need.machines.map((machine) => `${machine.name}${machine.people > 1 ? ` (${machine.people})` : ""}`).join(", ")}</small>
            {!need.reaches && <small className="simulation-warning">a meta desta etapa também é menor que o necessário</small>}</span><b>{countPeople(need.people)}</b></li>)}</ul>
          <Button type="button" size="sm" variant="outline" onClick={() => change([...changes, ...extraChanges(base, needs)], "Simulação com as pessoas que faltam.")}><Plus className="size-4" aria-hidden="true" />Simular com elas</Button>
        </section>
      )}
    </div>
  );
}

/** Quanto da própria meta cada setor atende: é o que dá para comparar entre setores de tamanhos diferentes. */
function SectorChart({ rows }) {
  const share = (balance, goal) => (balance?.line != null && goal > 0 ? Math.min(1, Math.max(0, balance.line / goal)) : null);
  const now = rows.map((row) => share(row.after, row.goal)), low = Math.min(...now.filter((value) => value != null));
  return (
    <figure className="simulation-chart">
      <figcaption>Quanto da meta cada setor atende no turno<span className="simulation-legend"><i data-kind="ok" />bate a meta <i data-kind="weakest" />mais atrasado <i data-kind="before" />hoje</span></figcaption>
      <ul>{rows.map((row, index) => { const old = share(row.before, row.goal), value = now[index]; return (
        <li key={row.id} data-state={value == null ? "short" : value >= 0.995 ? "ok" : value === low ? "weakest" : "short"}>
          <span className="simulation-stage"><strong>{row.name}</strong></span>
          <span className="simulation-track" aria-hidden="true"><i style={{ width: `${(value ?? 0) * 100}%` }} />{old != null && <b style={{ left: `${old * 100}%` }} />}</span>
          <span className="simulation-value">{value == null ? "sem meta" : <>{percent(value)}<small>{formatNumber(row.after.line)} de {formatNumber(row.goal)}</small></>}</span>
        </li>); })}</ul>
    </figure>
  );
}

function Summary({ label, before, after, unit = "", changed, caption }) {
  return (
    <div>
      <dt>{label}</dt>
      <dd>{changed && before != null && <><span className="simulation-before">{before}</span> <ArrowRight className="inline size-4 text-muted-foreground" aria-label="passa para" /> </>}
        <strong>{after ?? "…"}</strong>{unit && <span> {unit}</span>}<small>{caption}</small></dd>
    </div>
  );
}

/** Uma barra por etapa, em peças da linha: barra = simulação, traço preto = hoje, tracejado = meta. */
function BalanceChart({ title, before, after, goal, loading }) {
  const today = new Map(before.rows.map((row) => [row.stage_code, row.pieces]));
  const rows = after?.rows ?? before.rows;
  if (!rows.length) return <p className="text-sm text-muted-foreground">Nenhuma etapa da linha tem meta neste turno. Informe as metas para simular o equilíbrio.</p>;
  // Uma etapa com muita sobra não pode espremer as outras: a régua vai até 1,3 vez a meta.
  const top = goal > 0 ? goal * 1.3 : Math.max(1, ...rows.map((row) => row.pieces), ...today.values());
  const width = (value) => `${Math.min(1, Math.max(0, value / top)) * 100}%`;
  return (
    <figure className="simulation-chart" aria-busy={loading}>
      <figcaption>{title} {loading && <Loader2 className="inline size-3 animate-spin" aria-label="Calculando" />}
        <span className="simulation-legend">{goal > 0 && <><i data-kind="ok" />bate a meta </>}<i data-kind="weakest" />mais fraca <i data-kind="short" />{goal > 0 ? "abaixo da meta" : "demais"} <i data-kind="before" />hoje {goal > 0 && <><i data-kind="goal" />meta da linha</>}</span></figcaption>
      <ul>{rows.map((row) => {
        const old = today.get(row.stage_code) ?? 0;
        const state = goal > 0 && row.pieces >= goal * 0.995 ? "ok" : row.stage_code === (after ?? before).weakest ? "weakest" : "short";
        return (
          <li key={row.stage_code} data-state={state}>
            <span className="simulation-stage">{stageLabel(row.stage_code)}</span>
            <span className="simulation-track" aria-hidden="true"><i style={{ width: width(row.pieces) }} /><b style={{ left: width(old) }} />{goal > 0 && <em style={{ left: width(goal) }} />}</span>
            <span className="simulation-value">{Math.abs(old - row.pieces) >= 0.5 ? <><s>{formatNumber(old)}</s> {formatNumber(row.pieces)}</> : formatNumber(row.pieces)}</span>
          </li>
        );
      })}</ul>
    </figure>
  );
}

const OUT = "out";
function ChangeForm({ base, changes, stageName, machineName, onAdd }) {
  const [person, setPerson] = useState("");
  const [target, setTarget] = useState("");
  const used = new Set(changes.map((item) => item.person));
  const machine = base.machines.find((item) => item.id === target);
  const people = base.people.filter((item) => !item.absent && !item.split && !used.has(item.id) && item.machineId !== target)
    .map((item) => ({ ...item, level: machine ? levelFor(base, item.id, machine) : null }))
    .sort((a, b) => (b.level ?? 0) - (a.level ?? 0) || a.name.localeCompare(b.name, "pt-BR"));
  const stages = [...new Set(base.machines.map((item) => item.stage))];
  const chosen = people.find((item) => item.id === person);
  const valid = target && person && (person === EXTRA ? target !== OUT : chosen && (target !== OUT || chosen.machineId));
  return (
    <form className="simulation-form" onSubmit={(event) => { event.preventDefault(); if (!valid) return; onAdd(person, target === OUT ? null : target); setPerson(""); setTarget(""); }}>
      <label>Posto
        <select value={target} onChange={(event) => setTarget(event.target.value)}>
          <option value="">Escolha o posto</option>
          {stages.map((code) => <optgroup key={code} label={stageName(code)}>{base.machines.filter((item) => item.stage === code).map((item) => <option key={item.id} value={item.id}>{item.name}{item.people < item.crew - 0.001 ? " (falta gente)" : ""}</option>)}</optgroup>)}
          <option value={OUT}>Fora do turno (simular falta)</option>
        </select></label>
      <label>Pessoa
        <select value={person} onChange={(event) => setPerson(event.target.value)}>
          <option value="">Escolha a pessoa</option>
          {target !== OUT && <option value={EXTRA}>Pessoa a mais (reposição ou contratação)</option>}
          {people.map((item) => <option key={item.id} value={item.id}>{item.name}{item.level ? ` · nível ${item.level}` : machine ? " · sem nível" : ""}{item.machineId ? ` · hoje em ${machineName.get(item.machineId)}` : " · sem posto"}</option>)}
        </select></label>
      <Button type="submit" variant="outline" disabled={!valid}><Plus className="size-4" aria-hidden="true" />Incluir</Button>
    </form>
  );
}
