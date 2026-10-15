import { describe, it, expect } from 'vitest';
import { getVisualIdentity } from './visualIdentity';
import { CONSULTATION_CATEGORIES } from './orderConsultationModel.mjs';

describe('shared semantic visual identities', () => {
  it('gives every consultation product a themed symbol and reuses the validated joinery identity', () => {
    for (const [kind] of CONSULTATION_CATEGORIES) {
      const identity = getVisualIdentity({ kind, category: 'product' });
      expect(identity.key).not.toBe('piece');
      expect(identity.tone).toContain('dark:');
    }
    const joinery = getVisualIdentity({ kind: 'joinery', category: 'product' });
    const cell = getVisualIdentity({ name: 'Marcenaria', category: 'cell' });
    expect(joinery.Icon).toBe(cell.Icon);
    expect(joinery.tone).toBe(cell.tone);
    expect(getVisualIdentity({ kind: 'unknown', category: 'product' }).key).toBe('piece');
  });
  it.each([
    ['Bordo', 'edge'], ['Capas Fechadas', 'covers'], ['Corte', 'cut'],
    ['Embalagem', 'packaging'], ['Expedição !', 'shipping'], ['Furação', 'drilling'],
    ['Marcenaria', 'joinery'], ['Separação', 'separation'], ['Usinagem CNC', 'machining'],
  ])('preserves the validated industrial identity for %s', (name, key) => {
    expect(getVisualIdentity({ name, category: 'cell' }).key).toBe(key);
  });
  it.each([
    ['NOVA CÉLULA DE CORTE 02', 'cut'], ['Estoque de materiais', 'warehouse'],
    ['Almoxarifado', 'warehouse'], ['ADM', 'administration'],
    ['Administrativo central', 'administration'], ['Qualidade final', 'quality'],
  ])('recognizes newly named families without an individual mapping for %s', (name, key) => {
    expect(getVisualIdentity({ name, category: 'cell' }).key).toBe(key);
  });
  it('uses stable categories for renamed features and safe category defaults for unrecognized names', () => {
    expect(getVisualIdentity({ kind: 'planned_vacations', name: 'Nova agenda' }).key).toBe('vacation_plan');
    expect(getVisualIdentity({ name: 'Competência nova' }).key).toBe('skill');
    expect(getVisualIdentity({ name: 'Revisão de metas' }).key).toBe('goal');
    expect(getVisualIdentity({ name: 'Área piloto', category: 'cell' }).key).toBe('cell');
    expect(getVisualIdentity({ name: 'Tema novo' }).key).toBe('people');
  });
});
