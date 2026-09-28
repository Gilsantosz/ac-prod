import { describe, expect, it } from 'vitest';
import { resolveDashboardSectorScope as resolve } from './dashboardSectorScope';

const sectors = [
  { id: 'a', name: 'Usinagem', active: true, cells: [{ name: 'Corte' }, { name: 'Furação ' }] },
  { id: 'b', name: 'Acabamento', active: true, cells: [{ name: 'Bordo' }] },
  { id: 'c', name: 'Inativo', active: false, cells: [{ name: 'Oculta' }] },
];
describe('escopo dos setores do painel', () => {
  it('preserva o escopo legado somente no modo explícito de preparação', () => {
    expect(resolve({ sectors: [], enforced: false })).toMatchObject({ allowed: true, preparation: true, cellNames: undefined });
    expect(resolve({ sectors: [] })).toMatchObject({ allowed: false, cellNames: [] });
  });
  it('mantém a visão global somente para administradores', () => {
    expect(resolve({ sectors, isAdmin: true }).cellNames).toBeUndefined();
    expect(resolve({ sectors, selectedId: 'all' }).cellNames).toEqual(['Corte', 'Furação ']);
  });
  it('troca todas as células do recorte e preserva nomes históricos', () => {
    expect(resolve({ sectors, selectedId: 'b' })).toMatchObject({ id: 'b', cellNames: ['Bordo'] });
  });
  it('remove seleção revogada e nunca usa um identificador não autorizado', () => {
    expect(resolve({ sectors: sectors.slice(1), selectedId: 'a' })).toMatchObject({ id: 'b', cellNames: ['Bordo'] });
  });
  it('não concede acesso a quem não tem setores ativos', () => {
    expect(resolve({ sectors: [sectors[2]] })).toMatchObject({ allowed: false, cellNames: [] });
  });
  it('mantém setor vazio vazio, sem promover a consulta global', () => {
    expect(resolve({ sectors: [{ id: 'empty', name: 'Vazio', cells: [] }], selectedId: 'empty', isAdmin: true })).toMatchObject({ id: 'empty', allowed: true, cellNames: [] });
  });
});
