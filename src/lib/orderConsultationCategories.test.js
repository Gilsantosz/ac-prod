import { describe, expect, it } from 'vitest';
import { buildConsultationView, classifyConsultationPiece, decorateConsultationPieces } from './orderConsultationModel.mjs';
import { CONSULTATION_CATEGORY_CASES, CURVED_EDGE_CATEGORY_CASES } from './consultationCategoryCases.fixture.mjs';

describe('categorias especiais da Consulta de Lotes e Pedidos', () => {
  it.each(CONSULTATION_CATEGORY_CASES.map(item => [item.note, item]))('%s', (_note, item) => {
    expect(classifyConsultationPiece(item.piece).categories).toEqual(item.categories);
  });

  it('painel PaiLeo editável da captura conta em Painel Edi, com embalagem padrão, e não em PaiLeo', () => {
    const screenshot = CONSULTATION_CATEGORY_CASES[0].piece;
    const result = classifyConsultationPiece(screenshot);
    expect(result.packaging.code).toBe('standard_packaging');
    expect(result.needs_review).toBe(false);
    expect(result.reasons.map(reason => reason.category)).toEqual(['painel_edi', 'joinery']);

    const rows = decorateConsultationPieces([
      { id: 'a', is_active: true, route_steps: ['cut'], completed_steps: ['cut'], ...screenshot },
      { id: 'b', is_active: true, route_steps: ['cut'], completed_steps: [], piece_name: 'PAILEO USINADO-RIPADO 2700X600X15MM', quantity: 2, length: 2700, width: 600 },
    ]);
    const { categories } = buildConsultationView({ found: true, rows }).summary;
    expect(categories.painel_edi).toBe(1);
    expect(categories.paileo).toBe(2);
    expect(categories.joinery).toBe(3);
  });
});

describe('borda curva: fita aplicada na Marcenaria mesmo sem Marcenaria no roteiro', () => {
  it.each(CURVED_EDGE_CATEGORY_CASES.map(item => [item.note, item]))('%s', (_note, item) => {
    expect(classifyConsultationPiece(item.piece).categories).toEqual(item.categories);
  });

  it('painel curvo da captura aparece como Marcenaria especial, explica o motivo e não muda a situação produtiva', () => {
    const screenshot = CURVED_EDGE_CATEGORY_CASES[0].piece;
    const result = classifyConsultationPiece(screenshot);
    expect(result.needs_review).toBe(false);
    expect(result.reasons.map(reason => reason.category)).toEqual(['borda_curva', 'joinery']);
    expect(result.reasons[0].detail).toMatch(/fita da borda curva é aplicada na Marcenaria/);
    expect(result.reasons[1].source).toBe('Tipo de produto');

    const rows = decorateConsultationPieces([
      { id: 'a', is_active: true, completed_steps: ['cut', 'edge', 'usi_especial'], ...screenshot },
      { id: 'b', is_active: true, completed_steps: [], ...CURVED_EDGE_CATEGORY_CASES[11].piece },
    ]);
    // A Marcenaria é só agrupamento: o roteiro cadastrado (sem Marcenaria) continua valendo.
    expect(rows[0].progress.required_steps).not.toContain('joinery');
    const { categories } = buildConsultationView({ found: true, rows }).summary;
    expect(categories.joinery).toBe(1);
  });
});
