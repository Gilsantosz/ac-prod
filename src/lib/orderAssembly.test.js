import { describe, expect, it } from 'vitest';
import { assembleOrder, assignToCarcasses, extentOf, frontFit, groupOrderItems, joinsOthers, orderEntries } from './orderAssembly.mjs';
import { identifyPiece } from './pieceIdentity.mjs';

// Pedidos sintéticos, com as medidas e os nomes no jeito do PCP (sem cliente nem código reais).
let seq = 0;
const line = (item, name, dims, material = 'MDF BRANCO TX 2F 2750X1840X15MM') => {
  const id = `c${++seq}`, raw_cells = Array(34).fill('');
  raw_cells[1] = 'CLIENTE EXEMPLO - SALA'; raw_cells[10] = material; raw_cells[11] = name; raw_cells[26] = 'CORTAR-BORDEAR'; raw_cells[28] = '1'; raw_cells[31] = String(item);
  dims.forEach((value, i) => { raw_cells[5 + i] = String(value); });
  return { id, piece: { id, traceability_code: id, pcp_import_batch_id: 'b', piece_name: name, material, width: dims[0], height: dims[1], thickness: dims[2] }, row: { barcode_normalized: id, row_number: seq, raw_cells } };
};
const entriesOf = lines => orderEntries(lines.map(x => x.piece), new Map(lines.map(x => [x.id, x.row])));
const cabinet = (item, [W, H, D], extra = []) => [
  line(item, `LATERAL ESQUERDA ${H}X${D}X15 BRANCO TX`, [H, D, 15]), line(item, `LATERAL DIREITA ${H}X${D}X15 BRANCO TX`, [H, D, 15]),
  line(item, `BASE INFERIOR ${W - 30}X${D}X15 BRANCO TX`, [W - 30, D, 15]), line(item, `PRATELEIRA MOVEL ${W - 30}X${D - 20}X15 BRANCO TX`, [W - 30, D - 20, 15]),
  line(item, `TRAVESSA FRONTAL ${W - 30}X80X15 BRANCO TX`, [W - 30, 80, 15]), line(item, `TRAVESSA ${W - 30}X80X15 BRANCO TX`, [W - 30, 80, 15]), ...extra];
const leger = (item, base, dims = [816, 406]) => [line(item, `PAINEL GALLARDO LEGER 6MM ${dims.join('X')}X6`, [...dims, 6]), line(item, `PAINEL GALLARDO LEGER ${base}MM ${dims.join('X')}X${base}`, [...dims, base])];
const overlap = (a, b) => { const [p, q] = [extentOf([a]), extentOf([b])]; return Math.min(...[0, 1, 2].map(i => Math.min(p[i + 3], q[i + 3]) - Math.max(p[i], q[i]))); };

describe('componentes que viram um produto só', () => {
  it.each([[15, 21], [18, 24], [20, 26]])('Gallardo Leger: moldura de 6 mm colada na chapa de %i mm dá %i mm', (base, total) => {
    const lines = leger(7, base), { product, module } = assembleOrder(entriesOf(lines), lines[0].id);
    expect(module).toBeNull();
    expect(product).toMatchObject({ thickness: total, complete: true, missing: null, item: 7 });
    const [back, front] = product.parts;
    expect(back.piece.id).toBe(lines[1].id);
    expect(back.frame).toBeUndefined();
    expect(front).toMatchObject({ frame: 70, location: 'Moldura de 6 mm, na frente' });
    // Encostadas, sem vão e sem uma entrar na outra; ao explodir, cada uma vai para um lado.
    expect(front.position[2] - 3).toBeCloseTo(back.position[2] + base / 2, 6);
    expect(Math.sign(front.explode[2])).toBe(1);
    expect(Math.sign(back.explode[2])).toBe(-1);
  });

  it('usa a largura do quadro lida no desenho quando ela existe', () => {
    const lines = leger(7, 15), { product } = assembleOrder(entriesOf(lines), lines[0].id, { frames: { 'gallardo-leger': 64 } });
    expect(product.parts[1].frame).toBe(64);
  });

  it('diz o que falta quando só uma das etiquetas está no pedido', () => {
    const [front, back] = leger(7, 15);
    expect(assembleOrder(entriesOf([front]), front.id).product).toMatchObject({ complete: false, missing: 'a chapa lisa de trás' });
    expect(assembleOrder(entriesOf([back]), back.id).product).toMatchObject({ complete: false, missing: 'a moldura de 6 mm' });
  });

  it('não junta chapas de itens diferentes, mesmo com a mesma medida', () => {
    const [front] = leger(7, 15), [, back] = leger(8, 15);
    expect(groupOrderItems(entriesOf([front, back]))).toHaveLength(2);
    expect(assembleOrder(entriesOf([front, back]), front.id).product.complete).toBe(false);
  });

  it('tamburato: abre em chapa, miolo e chapa, somando 42 mm', () => {
    const lines = [line(5, 'CHAPA TAMBURATO 6MM 846X220X6 ITAPUA', [846, 220, 6]), line(5, 'CHAPA TAMBURATO 6MM 846X220X6 ITAPUA', [846, 220, 6]), line(5, 'TAMBURATO 42 826X200X42 ITAPUA', [826, 200, 42], 'MDF CRU EUCALIPTO 2750X1840X30MM')];
    const { product } = assembleOrder(entriesOf(lines), lines[0].id);
    expect(product).toMatchObject({ thickness: 42, complete: true });
    expect(product.parts.map(part => part.location)).toEqual(['Chapa de 6 mm, atrás', 'Miolo', 'Chapa de 6 mm, na frente']);
    expect(product.parts[1].piece.thickness).toBe(30);
  });

  it('engrossurado: a chapa crua de 18 mm e as tiras viram o tampo de 36 mm', () => {
    const lines = [line(9, 'TAMPO SUP ENGROSSURADO 1620X545X36X545MM MINT', [1620, 545, 36]), line(9, 'TAMPO SUP ENGROSSURADO 1620X545X18X545MM MINT', [1640, 565, 18])];
    const { product } = assembleOrder(entriesOf(lines), lines[1].id);
    expect(product).toMatchObject({ thickness: 36, size: [1620, 545, 36] });
    expect(product.parts.map(part => part.location)).toEqual(['Tiras por baixo da borda, sem etiqueta', 'Chapa de 18 mm, em cima']);
    expect(product.parts[1].position[1] - 9).toBeCloseTo(product.parts[0].position[1] + 9, 6);
    // Quem abre a etiqueta do tampo pronto vê a peça pronta.
    expect(assembleOrder(entriesOf(lines), lines[0].id).product.parts).toHaveLength(1);
  });

  it('sabe pela descrição quais peças precisam de outra', () => {
    const joins = (name, dimensions) => joinsOthers(identifyPiece({ name, route: '', dimensions }), dimensions);
    expect(joins('PAINEL GALLARDO LEGER 6MM 816X406X6', [816, 406, 6])).toBe(true);
    expect(joins('CHAPA TAMBURATO 6MM 846X220X6 ITAPUA', [846, 220, 6])).toBe(true);
    expect(joins('PRATELEIRA MOVEL 620X620X15 BRANCO TX', [620, 620, 15])).toBe(false);
  });
});

describe('módulo do pedido', () => {
  const lines = [...cabinet(20, [820, 820, 500]), ...leger(21, 15), ...leger(22, 15), ...cabinet(60, [450, 700, 570]), line(61, 'PAINEL PTA INF DIR 2D 696X446X18 GIANDUIA', [696, 446, 18])];
  const entries = entriesOf(lines);

  it('monta a caixa certa, com a peça aberta dentro dela', () => {
    const { module, modules } = assembleOrder(entries, lines[6].id);
    expect(modules).toHaveLength(2);
    expect(module).toMatchObject({ number: 1, size: '820 × 820 × 500', fronts: 2, proven: 2, loose: [] });
    expect(module.parts).toHaveLength(10);
    expect(module.parts.filter(part => part.piece.id === lines[6].id)).toHaveLength(1);
    expect(assembleOrder(entries, lines.at(-1).id).module).toMatchObject({ number: 2, size: '450 × 700 × 570', fronts: 1, proven: 1 });
  });

  it('nenhuma peça entra na outra e as portas ficam na frente da caixa', () => {
    const { parts } = assembleOrder(entries, lines[6].id).module;
    parts.forEach((a, i) => parts.slice(i + 1).forEach(b => expect(overlap(a, b), `${a.location} × ${b.location}`).toBeLessThanOrEqual(.01)));
    for (const part of parts.filter(item => /^Porta/.test(item.location))) expect(extentOf([part])[2]).toBeGreaterThanOrEqual(250);
  });

  it('a mesma caixa explode para fora: esquerda para um lado, direita para o outro', () => {
    const { parts } = assembleOrder(entries, lines[0].id).module, at = name => parts.find(part => part.location === name);
    expect(at('Lateral esquerda').explode[0]).toBeLessThan(0);
    expect(at('Lateral direita').explode[0]).toBeGreaterThan(0);
  });

  it('o ambiente traz os dois módulos sem encostar um no outro', () => {
    const { environment } = assembleOrder(entries, lines[0].id), box = n => extentOf(environment.parts.filter(part => part.module === n));
    expect(environment.parts).toHaveLength(entries.length);
    expect(box(2)[0]).toBeGreaterThan(box(1)[3]);
  });

  it('frente que não cabe em nenhuma caixa fica sem módulo, não é forçada', () => {
    const big = line(23, 'PAINEL PTA SUP DIR 2D 2400X900X18 GIANDUIA', [2400, 900, 18]), all = entriesOf([...cabinet(20, [820, 820, 500]), big]);
    expect(assignToCarcasses(groupOrderItems(all)).size).toBe(0);
    expect(assembleOrder(all, big.id)).toMatchObject({ module: null, product: { complete: true } });
  });

  it('gaveta solta entra na caixa com as cinco peças', () => {
    const drawer = [line(31, 'LATERAL ESQUERDA GAVETA 450X152X15', [450, 152, 15]), line(31, 'LATERAL DIREITA GAVETA 450X152X15', [450, 152, 15]), line(31, 'TRASEIRA GAVETA 734X151X15', [734, 151, 15]), line(31, 'CONTRA FRENTE GAVETA 734X151X15', [734, 151, 15]), line(31, 'FUNDO GAVETA 744X440X6', [744, 440, 6])];
    const { module } = assembleOrder(entriesOf([...cabinet(30, [820, 820, 500]), ...drawer]), drawer[4].id);
    expect(module.parts.filter(part => /^Gaveta 1 de 1/.test(part.location))).toHaveLength(5);
  });

  it('peças sem posição provada ficam em bloco ao lado, avisadas, sem encostar umas nas outras', () => {
    const extra = Array.from({ length: 24 }, (_, i) => i % 2 ? line(40, 'LAT GAVETEIRO 585X315X15', [585, 315, 15]) : line(40, 'TRAV GAVETEIRO 542X80X15', [542, 80, 15]));
    const { module } = assembleOrder(entriesOf([...cabinet(40, [1330, 2440, 500]), ...extra]), extra[0].id), aside = module.parts.filter(part => part.aside), box = extentOf(module.parts);
    expect(aside).toHaveLength(24);
    expect(module.loose).toHaveLength(24);
    expect(aside.every(part => /Sem posição/.test(part.location) && extentOf([part])[0] > 1330 / 2)).toBe(true);
    aside.forEach((a, i) => aside.slice(i + 1).forEach(b => expect(overlap(a, b)).toBeLessThanOrEqual(.01)));
    // Em fila dariam mais de 10 m e o móvel sumiria na tela.
    expect(box[3] - box[0]).toBeLessThan(1330 * 3);
  });

  it('regra da medida da frente: conferida, com folga, cabe ou não cabe', () => {
    const box = { width: 820, height: 820 };
    expect(frontFit([816, 406.5], box)).toBe(0);
    expect(frontFit([600, 406.5], box)).toBe(1);
    expect(frontFit([600, 700], box)).toBe(2);
    expect(frontFit([900, 406.5], box)).toBe(3);
  });

  it('peça sem linha do CSV ou sem medida não derruba a montagem', () => {
    expect(orderEntries([{ id: 'x', piece_name: 'SEM MEDIDA' }])).toEqual([]);
    expect(assembleOrder([], 'x')).toMatchObject({ module: null, modules: [], product: null, total: 0, environment: { parts: [] } });
  });
});
