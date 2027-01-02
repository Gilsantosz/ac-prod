import { describe, expect, it } from 'vitest';
import { drawHandover } from './shiftHandoverImage';

// Canvas de mentira: mede 10 px por letra e guarda o que foi escrito e onde.
function fakeCanvas() {
  const texts = [];
  const ctx = new Proxy({ texts, measureText: text => ({ width: text.length * 10 }), fillText: (text, x, y) => texts.push({ text: text.trim(), x, y, end: x + text.trimEnd().length * 10 }) },
    { get: (target, key) => (key in target ? target[key] : () => {}), set: () => true });
  return { width: 0, height: 0, getContext: () => ctx, texts };
}
const lot = (code, extra = {}) => ({ id: code, code, pieces: 1750, released: { percent: 100, pieces: 1750 }, production: 97.6, separated: 97.2, packed: 97.2, replacementPieces: 0, ...extra });
const summary = (extra = {}) => ({ sectorName: 'LSM', day: '02/01/2027', generatedAt: '14:52', goalsTitle: 'Metas do turno', shift: { label: '2º Turno', startLabel: '14:15', endLabel: '23:00', ended: false, remaining: '7 h 23 min' },
  overview: [], goals: [], cells: [], pending: [], lots: [], unchecked: [], allClear: false, ...extra });
const draw = value => { const canvas = drawHandover(fakeCanvas(), value); return { canvas, words: canvas.texts.map(item => item.text).join(' ').replace(/\s+/g, ' ') }; };

describe('Imagem da passagem de turno', () => {
  it('traz os blocos da página, na mesma ordem, com os mesmos números', () => {
    const { canvas, words } = draw(summary({
      overview: [{ key: 'replacements', label: 'Reposições abertas', value: 49, detail: '49 há mais de 24 h', tone: 'rose' }, { key: 'onTrack', label: 'Células no ritmo', value: 3, of: 5, percent: 60, tone: 'amber' }],
      goals: [{ key: 'p', label: 'Peças', produced: 7501, target: 30000, attainment: 25, projection: 53.3, tone: 'rose', totalStage: 'Embalagem' },
        { key: 'c', label: 'Chapas', produced: 0, target: 250, attainment: null, projection: null, tone: 'blue' }],
      cells: [{ key: 'f', cell: 'Furação', status: 'off_track', statusLabel: 'Abaixo do ritmo', tone: 'rose', produced: 20, target: 100, unitLabel: 'peças', percent: 20, neededRate: 16.8 }],
      pending: [{ id: 's', tone: 'amber', title: '7.114+ peça(s) sem movimento', detail: 'Mais no lote 16189 (902).' }],
      lots: [lot('16153', { replacementPieces: 49 })],
    }));
    for (const text of ['Passagem de turno', '2º Turno 14:15–23:00', 'Faltam 7 h 23 min de produção', '49 há mais de 24 h', '3 de 5', '7.501 de 30.000', 'Última etapa: Embalagem. As etapas anteriores não somam.', 'Atingimento ainda não calculado.', 'Projeção do turno: 53,3%',
      'precisa de 16,8 peças/h', 'Mais no lote 16189 (902).', '49 pç em reposição Lote 16153', '100% pronto · 1.750 de 1.750 pç', '97,6% Produção', '100% Pronto p/ separar', '97,2% Separado', '97,2% Embalado']) expect(words).toContain(text);
    const tops = ['Situação', 'Metas', 'Células', 'Pendências', 'Lotes'].map(title => canvas.texts.filter(item => item.text === title && item.x === 40).map(item => item.y));
    expect(tops.map(list => list.length)).toEqual([1, 1, 1, 1, 1]);
    expect(tops.flat()).toEqual([...tops.flat()].sort((a, b) => a - b));
    expect(canvas.width).toBe(1080);
    expect(Math.max(...canvas.texts.map(item => item.y))).toBeLessThan(canvas.height);
  });
  it('nenhum texto sai da largura, nem com código comprido ou muitos lotes', () => {
    const { canvas } = draw(summary({ sectorName: 'SETOR'.repeat(40), pending: [{ id: 'x', tone: 'rose', title: 'A'.repeat(300), detail: 'palavra '.repeat(60) }],
      lots: Array.from({ length: 11 }, (_, index) => lot(`1600${index}`, { replacementPieces: 1200 })) }));
    expect(Math.max(...canvas.texts.map(item => item.end))).toBeLessThanOrEqual(1040);
  });
  it('avisa no topo a fonte que falhou e mostra quando não há pendência', () => {
    const { canvas, words } = draw(summary({ shift: null, unchecked: ['máquinas', 'alertas'], pending: [{ id: 's', tone: 'amber', title: 'Pendência', detail: '' }] }));
    expect(words).toContain('Não conferido agora: máquinas, alertas. Confira antes de assumir.');
    expect(canvas.texts.find(item => item.text === 'Não').y).toBeLessThan(canvas.texts.find(item => item.text === 'Pendências').y);
    expect(draw(summary({ allClear: true })).words).toContain('Nenhuma pendência identificada pela Central.');
  });
});
