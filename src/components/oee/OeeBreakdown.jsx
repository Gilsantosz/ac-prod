import { Link } from 'react-router-dom';
import { ArrowUpRight } from 'lucide-react';
import { CellIcon } from '@/components/daily/DailyTableElements';
import { getUnitLabel } from '@/lib/productionUnitRules';
import { cellsCatalogUrl } from '@/lib/capacityEngineNavigation';
import { FACTORS, minutes, oeeStatus, pct } from './OeeHero';

const loss = (row) => (row.losses?.length ? [...row.losses].sort((a, b) => b.minutes - a.minutes)[0] : null);
const amount = (value, unit) => { const total = Math.round(value); return `${total.toLocaleString('pt-BR')} ${total === 1 ? unit.replace(/s$/, '') : unit}`; };
const units = (row) => [...new Set((row.groups || []).filter((group) => group.available).map((group) => getUnitLabel(group.metric_unit)))];

function MiniRing({ value }) {
  const length = 2 * Math.PI * 20;
  return <svg viewBox="0 0 48 48" className="oee-mini" data-status={oeeStatus(value).key} aria-hidden="true"><circle cx="24" cy="24" r="20" />{value != null && <circle className="oee-ring" cx="24" cy="24" r="20" strokeDasharray={length} strokeDashoffset={length * (1 - Math.min(100, value) / 100)} transform="rotate(-90 24 24)" />}<text x="24" y="28" textAnchor="middle">{value == null ? '—' : Math.round(value)}</text></svg>;
}
const Bars = ({ row, keys = FACTORS }) => <div className="oee-bars">{keys.map(({ key, label, color }) => <span key={key} style={{ '--factor': color }}><em>{label}</em><i aria-hidden="true"><b style={{ width: `${Math.min(100, row[key] ?? 0)}%` }} /></i><strong>{pct(row[key])}</strong></span>)}</div>;

/** Uma faixa por célula, da pior para a melhor, com a maior perda de cada uma. */
export function OeeCells({ rows, onSelect }) {
  const ready = rows.filter((row) => row.available);
  if (!ready.length) return null;
  return (
    <section className="oee-card" aria-label="OEE por célula">
      <header><h3>Por célula</h3><p>Da que mais perde para a que menos perde. Toque para ver só a célula.</p></header>
      <ul className="oee-cells">{ready.map((row) => { const worst = loss(row); return (
        <li key={row.cell}><button type="button" onClick={() => onSelect?.(row.cell)} aria-label={`Ver só ${row.cell}, OEE ${pct(row.oee)}`}>
          <CellIcon cell={row.cell} className="size-10 rounded-xl" iconClassName="size-5" />
          <span className="oee-cell-name"><strong>{row.cell}</strong><small>{units(row).length === 1 ? amount(row.produced, units(row)[0]) : 'mais de uma unidade'}{row.rejected > 0 ? ` · ${row.rejected} ${row.rejected === 1 ? 'reprovada' : 'reprovadas'}` : ''}</small></span>
          <MiniRing value={row.oee} /><Bars row={row} />
          <span className="oee-cell-loss" data-kind={worst?.key}>{worst?.minutes > 0.5 ? <><small>Maior perda</small>{worst.label}<b>{minutes(worst.minutes)}</b></> : <small>Sem perda registrada</small>}</span></button></li>); })}</ul>
    </section>
  );
}

export function OeeMachines({ rows }) {
  if (!rows.length) return null;
  return (
    <section className="oee-card" aria-label="OEE por máquina">
      <header><h3>Por máquina</h3><p>Ritmo contra a capacidade nominal de cada uma. A reprova não informa a máquina, então aqui não entra qualidade.</p></header>
      <ul className="oee-machines">{rows.map((row) => <li key={row.machine_id}><MiniRing value={row.oee} /><span className="oee-cell-name"><strong>{row.name}</strong><small>{row.cell} · {amount(row.produced, getUnitLabel(row.unit))}{row.downtimeMinutes > 0 ? ` · ${minutes(row.downtimeMinutes)} parada` : ''}</small></span><Bars row={row} keys={FACTORS.slice(0, 2)} /></li>)}</ul>
    </section>
  );
}

/** Motivos de parada do maior para o menor, com o acumulado: poucos motivos costumam explicar quase tudo. */
export function OeeStops({ rows, openStops }) {
  const sum = rows.reduce((total, row) => total + row.minutes, 0), top = rows[0]?.minutes || 1;
  let running = 0;
  return (
    <section className="oee-card" aria-label="Paradas por motivo">
      <header><h3>Paradas por motivo</h3><p>{rows.length ? `${minutes(sum)} registrados na Coleta e em Ocorrências.` : 'Nenhuma parada com duração registrada neste recorte.'}</p></header>
      {rows.length > 0 ? <ol className="oee-stops">{rows.slice(0, 7).map((row) => { running += row.minutes; return (
        <li key={row.reason}><span><strong>{row.reason}</strong><small>{row.count} {row.count === 1 ? 'vez' : 'vezes'}{row.cells.length ? ` · ${row.cells.join(', ')}` : ''}</small></span><i aria-hidden="true"><b style={{ width: `${row.minutes / top * 100}%` }} /></i><strong>{minutes(row.minutes)}<small>{pct(running / sum * 100)} acum.</small></strong></li>); })}</ol>
        : <p className="oee-empty">Sem o registro das paradas não dá para saber onde o tempo se perde. <Link to="/ocorrencias">Registrar em Ocorrências <ArrowUpRight className="inline size-3.5" aria-hidden="true" /></Link></p>}
      {openStops > 0 && <p className="oee-empty">{openStops} {openStops === 1 ? 'parada continua aberta' : 'paradas continuam abertas'}: encerre para entrar na conta.</p>}
    </section>
  );
}

/** Turnos que ficaram fora da conta, agrupados pelo que falta, com o caminho para resolver. */
export function OeeMissing({ groups, date }) {
  const missing = new Map();
  for (const group of groups) if (!group.available && !group.ignored) for (const reason of group.reasons) missing.set(reason, [...(missing.get(reason) || []), group]);
  if (!missing.size) return null;
  return (
    <section className="oee-card" aria-label="Fora da conta">
      <header><h3>O que falta para completar</h3><p>Estes turnos ficaram fora do OEE.</p></header>
      <ul className="oee-missing">{[...missing].map(([reason, list]) => { const first = list[0], fix = /capacidade nominal|horas deste turno/.test(reason); return (
        <li key={reason}><span><strong>{reason}</strong><small>{[...new Set(list.map((group) => `${group.cell} (${String(group.shift).replace(' Turno', '')})`))].join(', ')}</small></span>
          {fix && <Link to={/horas/.test(reason) ? '/capacidade-turno?aba=configurar' : cellsCatalogUrl(new URLSearchParams({ cell: first.cell, date }).toString())}>Resolver <ArrowUpRight className="inline size-3.5" aria-hidden="true" /></Link>}</li>); })}</ul>
    </section>
  );
}

/** Evolução por dia quando o recorte tem mais de um dia. */
export function OeeTrend({ days }) {
  if (days.length < 2) return null;
  return (
    <section className="oee-card" aria-label="Evolução do OEE">
      <header><h3>Evolução</h3><p>OEE de cada dia. A linha tracejada é a referência de 85%.</p></header>
      <ol className="oee-trend">{days.map((day) => <li key={day.date} data-status={oeeStatus(day.oee).key}><span aria-hidden="true"><i style={{ height: `${Math.min(100, day.oee ?? 0)}%` }} /></span><strong>{pct(day.oee)}</strong><small>{day.date.slice(8, 10)}/{day.date.slice(5, 7)}</small></li>)}</ol>
    </section>
  );
}
