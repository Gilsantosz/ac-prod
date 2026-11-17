import { supabase } from '@/lib/supabaseClient';

export const MACHINE_IDLE_MINUTES = 15;
export const MACHINE_STATUS = {
  operating: { label: 'Operando', color: '#16a34a' },
  paused: { label: 'Pausa apontada', color: '#f59e0b' },
  unregistered_pause: { label: 'Pausa sem apontamento', color: '#dc2626' },
  idle: { label: 'Sem atividade hoje', color: '#94a3b8' },
};
const ORDER = ['unregistered_pause', 'paused', 'operating', 'idle'];
const text = (value) => String(value ?? '').trim().replace(/\s+/g, ' ');
const key = (value) => text(value).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const instant = (value) => { const time = Date.parse(value || ''); return Number.isFinite(time) ? time : null; };

/** Máquinas ativas, leituras do dia com máquina e paradas abertas apontadas por máquina. */
export async function fetchShiftMachineStatusSources({ date, signal } = {}) {
  const run = (query) => (signal ? query.abortSignal(signal) : query);
  const [machines, events, downtimes] = await Promise.all([
    run(supabase.from('production_machines').select('id,name,cell_name,station_name,active').eq('active', true)),
    run(supabase.from('production_collection_events').select('machine_id,cell_name,created_at_client,occurred_at,lot_code,general_lot_code,order_number,piece_code')
      .eq('date', date).not('machine_id', 'is', null).order('created_at_client', { ascending: false }).limit(3000)),
    run(supabase.from('occurrences').select('id,machine_id,cell,reason,started_at,created_at,status,occurrence_type')
      .eq('occurrence_type', 'downtime').eq('status', 'open').not('machine_id', 'is', null)),
  ]);
  for (const result of [machines, events, downtimes]) if (result.error) throw result.error;
  return { machines: machines.data || [], events: events.data || [], downtimes: downtimes.data || [] };
}

/** Situação de cada máquina agora: pausa apontada (parada aberta), operando (leitura
 * nos últimos 15 min), pausa sem apontamento (sem leitura há mais de 15 min, sem
 * parada aberta) ou sem atividade hoje. Lote e pedido vêm da última leitura. */
export function buildMachineStatus({ machines = [], events = [], downtimes = [], now = Date.now(), cellNames, idleMinutes = MACHINE_IDLE_MINUTES } = {}) {
  const allowed = cellNames ? new Set(cellNames.map(key)) : null;
  const latest = new Map();
  for (const event of events) {
    const time = instant(event.occurred_at) ?? instant(event.created_at_client);
    if (!event.machine_id || time == null) continue;
    const current = latest.get(event.machine_id);
    if (!current || time > current.time) latest.set(event.machine_id, { ...event, time });
  }
  const open = new Map();
  for (const downtime of downtimes) {
    const time = instant(downtime.started_at) ?? instant(downtime.created_at);
    if (downtime.machine_id && time != null && (!open.has(downtime.machine_id) || time < open.get(downtime.machine_id).time)) open.set(downtime.machine_id, { ...downtime, time });
  }
  const rows = machines.filter((machine) => machine.active !== false && text(machine.cell_name) && (!allowed || allowed.has(key(machine.cell_name)))).map((machine) => {
    const last = latest.get(machine.id), pause = open.get(machine.id);
    let status = 'idle', since = null;
    if (pause) { status = 'paused'; since = pause.time; }
    else if (last && now - last.time <= idleMinutes * 60_000) { status = 'operating'; since = last.time; }
    else if (last) { status = 'unregistered_pause'; since = last.time; }
    return { id: machine.id, name: text(machine.name), cell: text(machine.cell_name), station: text(machine.station_name), status,
      minutes: since == null ? null : Math.max(0, Math.floor((now - since) / 60_000)), reason: pause ? text(pause.reason) : '',
      lot: last ? text(last.general_lot_code || last.lot_code) : '', order: last ? text(last.order_number) : '', piece: last ? text(last.piece_code) : '',
      lastReadingAt: last ? new Date(last.time).toISOString() : null };
  }).sort((a, b) => ORDER.indexOf(a.status) - ORDER.indexOf(b.status) || (b.minutes ?? -1) - (a.minutes ?? -1) || a.cell.localeCompare(b.cell, 'pt-BR') || a.name.localeCompare(b.name, 'pt-BR'));
  const counts = Object.fromEntries(ORDER.map((status) => [status, rows.filter((row) => row.status === status).length]));
  return { rows, counts };
}

export function formatMinutes(minutes) {
  if (minutes == null) return '—';
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60), rest = minutes % 60;
  return rest ? `${hours} h ${rest} min` : `${hours} h`;
}
