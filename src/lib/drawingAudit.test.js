import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { auditDrawing, createDrawingAuditTally, drawingAuditFamily, formatDrawingAuditDetail, isDrawingAuditProblem } from './drawingAudit.mjs';

const fixture = code => readFileSync(`tests/fixtures/piece-reconstruction/${code}.bmp`);
const keys = result => result.counts.map(([key]) => key);

describe('conferência de um desenho', () => {
  it('lê o desenho real, a biblioteca e as setas de veio sem guardar detalhe', () => {
    const result = auditDrawing(fixture('10139376'), { code: '10139376', name: 'Lateral gaveta C/ FUR PASSANTE', dims: [350, 152, 15], raw: ['350', '152', '15'] });
    expect(keys(result)).toEqual(expect.arrayContaining(['leitura: candidate', 'biblioteca: descricao', 'veio pelas setas: longitudinal << >>']));
    expect(result.counts.find(([key]) => key === 'marcas: raster_center')).toEqual(['marcas: raster_center', null, 6]);
    expect(result.detail).toBeNull();
    expect(result.counts.some(([key]) => isDrawingAuditProblem(key))).toBe(false);
  });

  it('recusa proporção diferente da do PCP e guarda medidas para olhar', () => {
    const result = auditDrawing(fixture('10139376'), { code: '10139376', name: 'Outra', dims: [900, 152, 15], raw: ['900', '152', '15'] });
    expect(result.counts).toEqual([['leitura: unavailable — Proporção do desenho diverge das medidas do PCP.', '10139376', 1]]);
    expect(result.detail).toMatchObject({ code: '10139376', image: [800, 583], drawing_aspect: 2.3, pcp_aspect: 5.921 });
    expect(formatDrawingAuditDetail(result.detail)).toContain('aspecto 2.3 pcp 5.921');
    expect(isDrawingAuditProblem(result.counts[0][0])).toBe(true);
  });

  it('separa o que não é BMP preto e branco', () => {
    expect(auditDrawing(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]), { code: 'A1', dims: [100, 100, 15], raw: [] }).counts)
      .toEqual([['formato: não é BMP (lido pelo navegador)', 'A1', 1]]);
  });
});

describe('contagem acumulada', () => {
  it('soma pesos, guarda até 8 códigos por motivo e junta partes', () => {
    const tally = createDrawingAuditTally();
    for (let i = 0; i < 10; i++) tally.add('leitura: rejected', `P${i}`);
    tally.add('peças cobertas', null, 5);
    tally.timing(120, 'P1'); tally.timing(30, 'P2');
    const other = createDrawingAuditTally();
    other.addAll([['leitura: rejected', 'Q1', 2], ['erro: x', 'Q2', 1]]);
    tally.merge(other.toJSON());
    expect(tally.get('leitura: rejected')).toBe(12);
    expect(tally.entries().find(entry => entry.key === 'leitura: rejected').codes).toHaveLength(8);
    expect(tally.format()).toContain('Mais lentos (ms): P1:120 P2:30');
    expect(tally.entries().map(entry => entry.key)).toEqual(['erro: x', 'leitura: rejected', 'peças cobertas']);
  });
});

describe('família da peça', () => {
  it('pega as palavras do nome antes da medida, sem as que têm número', () => {
    expect(drawingAuditFamily('PTA INF ESQ 2D MODELO TOPO BRANCO  572X18X506.5 572X506.5X18')).toBe('PTA INF ESQ MODELO TOPO');
    expect(drawingAuditFamily('REGUA 2720X30X15X30MM COR A')).toBe('REGUA');
    expect(drawingAuditFamily('Lateral esquerda 800x530x15x530mm Off White')).toBe('LATERAL ESQUERDA');
    expect(drawingAuditFamily('CHAPA TAMBURATO 6MM 890X200X6X200MM')).toBe('CHAPA TAMBURATO');
    expect(drawingAuditFamily('')).toBe('(sem nome)');
  });
});

