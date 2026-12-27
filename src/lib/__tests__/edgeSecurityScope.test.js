import { describe, expect, it } from 'vitest';
import { canResetPassword } from '../../../supabase/functions/_shared/passwordResetScope.mjs';
import { isPrivateAddress, validatePromobApiUrl } from '../../../supabase/functions/_shared/promobApiUrl.mjs';

const SECTOR_A = '11111111-1111-1111-1111-111111111111';
const SECTOR_B = '22222222-2222-2222-2222-222222222222';
const manager = { id: 'm', role: 'manager', active: true, permissions: {}, managed_cells: ['Corte', 'Borda'] };
const operator = (extra = {}) => ({ id: 'o', role: 'operator', active: true, permissions: {}, managed_cells: ['Corte'], ...extra });

describe('redefinição de senha decidida no servidor', () => {
  it('permite gestor no mesmo setor e células', () => {
    expect(canResetPassword({ caller: manager, target: operator(), callerSectors: [SECTOR_A], targetSectors: [SECTOR_A] }).allowed).toBe(true);
  });
  it('bloqueia alvo de outro setor', () => {
    expect(canResetPassword({ caller: manager, target: operator(), callerSectors: [SECTOR_A], targetSectors: [SECTOR_B] }))
      .toEqual({ allowed: false, reason: 'OUTSIDE_SECTOR' });
  });
  it('bloqueia setor pedido que o alvo não integra', () => {
    expect(canResetPassword({ caller: manager, target: operator(), callerSectors: [SECTOR_A, SECTOR_B], targetSectors: [SECTOR_A], requestedSector: SECTOR_B }).allowed).toBe(false);
  });
  it('bloqueia alvo fora das células do responsável', () => {
    expect(canResetPassword({ caller: manager, target: operator({ managed_cells: ['Pintura'] }), callerSectors: [SECTOR_A], targetSectors: [SECTOR_A] }))
      .toEqual({ allowed: false, reason: 'OUTSIDE_CELL_SCOPE' });
  });
  it('conta permissões delegadas do alvo como autoridade', () => {
    const delegate = { ...operator(), id: 'd', permissions: { manage_operators: true } };
    const target = operator({ permissions: { manage_users: true } });
    expect(canResetPassword({ caller: delegate, target, callerSectors: [SECTOR_A], targetSectors: [SECTOR_A] }))
      .toEqual({ allowed: false, reason: 'TARGET_AUTHORITY' });
  });
  it('bloqueia par de mesmo nível e a própria conta', () => {
    expect(canResetPassword({ caller: manager, target: { ...manager, id: 'x' }, callerSectors: [SECTOR_A], targetSectors: [SECTOR_A] }).allowed).toBe(false);
    expect(canResetPassword({ caller: manager, target: manager, callerSectors: [SECTOR_A], targetSectors: [SECTOR_A] }).allowed).toBe(false);
  });
  it('mantém administrador sem restrição e bloqueia conta sem perfil para os demais', () => {
    expect(canResetPassword({ caller: { id: 'a', role: 'admin', active: true }, target: null, callerSectors: [], targetSectors: [] }).allowed).toBe(true);
    expect(canResetPassword({ caller: manager, target: null, callerSectors: [SECTOR_A], targetSectors: [] }).allowed).toBe(false);
  });
});

describe('endereço da API Promob', () => {
  it('aceita HTTPS público da lista', () => {
    expect(validatePromobApiUrl('https://api.promob.com/v1/orders', 'promob.com').hostname).toBe('api.promob.com');
  });
  it('fecha quando a lista de hosts não está configurada', () => {
    expect(() => validatePromobApiUrl('https://api.promob.com/v1/orders')).toThrow('PROMOB_ALLOWED_HOSTS_NOT_CONFIGURED');
  });
  it.each([
    'http://api.promob.com/x',
    'https://127.0.0.1/x',
    'https://[::1]/x',
    'https://localhost/x',
    'https://kong.internal/x',
    'https://api.promob.com:8443/x',
    'https://user:pw@api.promob.com/x',
    'https://2130706433/x',
    'nada',
  ])('recusa %s', (raw) => {
    expect(() => validatePromobApiUrl(raw, 'promob.com,localhost,kong.internal,127.0.0.1')).toThrow();
  });
  it('respeita a lista de hosts permitidos', () => {
    expect(() => validatePromobApiUrl('https://evil.example.com/x', 'promob.com')).toThrow();
    expect(validatePromobApiUrl('https://api.promob.com/x', 'promob.com').hostname).toBe('api.promob.com');
  });
  it.each(['10.0.0.1', '172.20.1.1', '192.168.0.9', '169.254.169.254', '127.0.0.1', '100.64.0.1', '::1', 'fd00::1', 'fe80::1', '::ffff:10.0.0.1'])(
    'classifica %s como privado', (address) => expect(isPrivateAddress(address)).toBe(true),
  );
  it.each(['8.8.8.8', '2606:4700::1111'])('classifica %s como público', (address) => expect(isPrivateAddress(address)).toBe(false));
});
