import { describe, it, expect, vi } from 'vitest';
vi.mock('@/lib/supabaseClient', () => ({ supabase: { rpc: vi.fn() } }));
import { supabase } from '@/lib/supabaseClient';
import { buildMachineStatus, fetchShiftMachineStatusSources, formatMinutes } from './shiftMachineStatus';

const now = Date.parse('2026-11-17T15:00:00Z');
const ago = (minutes) => new Date(now - minutes * 60_000).toISOString();
const machines = [
  { id: 'a', name: 'Homag 1', cell_name: 'Bordo', active: true }, { id: 'b', name: 'Biesse 1', cell_name: 'Corte', active: true },
  { id: 'c', name: 'Rover A', cell_name: 'Usinagem CNC', active: true }, { id: 'd', name: 'Skipper', cell_name: 'Usinagem CNC', active: true },
  { id: 'e', name: 'Outro setor', cell_name: 'Embalagem', active: true }, { id: 'f', name: 'Desativada', cell_name: 'Bordo', active: false },
];
const events = [
  { machine_id: 'a', created_at_client: ago(30), general_lot_code: '14000', order_number: '700' },
  { machine_id: 'a', created_at_client: ago(4), general_lot_code: '14001', order_number: '780001' },
  { machine_id: 'b', occurred_at: ago(42), created_at_client: ago(1), lot_code: '14002-1', order_number: '780002' },
  { machine_id: 'c', created_at_client: ago(20), general_lot_code: '14003' },
];
const downtimes = [{ machine_id: 'c', started_at: ago(12), reason: 'Troca de ferramenta' }];

describe('situação das máquinas na Central do Turno', () => {
  it('classifica operando, pausa apontada, pausa sem apontamento e sem atividade, com lote e pedido', () => {
    const { rows, counts } = buildMachineStatus({ machines, events, downtimes, now, cellNames: ['Bordo', 'Corte', 'Usinagem CNC'] });
    expect(rows.map((row) => [row.name, row.status, row.minutes])).toEqual([
      ['Biesse 1', 'unregistered_pause', 42], ['Rover A', 'paused', 12], ['Homag 1', 'operating', 4], ['Skipper', 'idle', null]]);
    expect(rows.find((row) => row.id === 'a')).toMatchObject({ lot: '14001', order: '780001' });
    expect(rows.find((row) => row.id === 'b')).toMatchObject({ lot: '14002-1', order: '780002' });
    expect(rows.find((row) => row.id === 'c').reason).toBe('Troca de ferramenta');
    expect(counts).toEqual({ unregistered_pause: 1, paused: 1, operating: 1, idle: 1 });
  });
  it('formata a duração', () => {
    expect(formatMinutes(5)).toBe('5 min'); expect(formatMinutes(60)).toBe('1 h'); expect(formatMinutes(135)).toBe('2 h 15 min'); expect(formatMinutes(null)).toBe('—');
  });
});


describe('leitura completa da situação das máquinas', () => {
  it('usa o contrato do servidor e encaminha o cancelamento', async () => {
    const data = { version: 1, date: '2026-11-17', machines, events, downtimes };
    const response = Promise.resolve({ data, error: null });
    response.abortSignal = vi.fn(() => response);
    supabase.rpc.mockReturnValueOnce(response);
    const signal = new AbortController().signal;
    expect(await fetchShiftMachineStatusSources({ date: data.date, signal })).toEqual(data);
    expect(supabase.rpc).toHaveBeenLastCalledWith('get_shift_machine_status_v1', { p_date: data.date });
    expect(response.abortSignal).toHaveBeenCalledWith(signal);
  });
  it.each([{}, { version: 1, date: '2026-11-16', machines: [], events: [], downtimes: [] },
    { version: 1, date: '2026-11-17', machines: [], events: null, downtimes: [] }])('não apresenta retorno parcial como ausência de atividade: %j', async data => {
    supabase.rpc.mockResolvedValueOnce({ data, error: null });
    await expect(fetchShiftMachineStatusSources({ date: '2026-11-17' })).rejects.toThrow('Situação das máquinas incompleta');
  });
  it('propaga falha de leitura para permitir recuperação explícita', async () => {
    const error = new Error('consulta indisponível');
    supabase.rpc.mockResolvedValueOnce({ error });
    await expect(fetchShiftMachineStatusSources({ date: '2026-11-17' })).rejects.toBe(error);
  });
});
