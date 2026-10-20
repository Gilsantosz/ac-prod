import { describe, it, expect } from 'vitest';
import { decodeExternalCompletionCsv, mapExternalCompletionRows, suggestExternalCsvMapping, externalCompletionPendingCsv } from './externalCompletionCsv.mjs';
const parse = text => decodeExternalCompletionCsv(new TextEncoder().encode(text));
it('aceita relatório sem faltantes somente quando esse formato é explicitamente habilitado', () => {
  const bytes = new TextEncoder().encode('Lote;Pedido;Código de barras;Quantidade\n');
  expect(() => decodeExternalCompletionCsv(bytes)).toThrow('linha de dados');
  expect(decodeExternalCompletionCsv(bytes, { allowEmpty: true }).rows).toEqual([]);
});
describe('baixas externas por CSV', () => {
  it('keeps Promob Item separate from the original physical barcode for server matching', () => {
    const p = parse('Lote (Número)\tPedido (Número)\tItem\tQuantidade\tData entrada\tHora entrada\tMin entrada\r\n15924\t001234\tLAT01.00001\t1,0000\t16/10/2026\t8\t5');
    expect(p.mapping.identifier).toBe(-1); expect(p.mapping.machining).toBe(2);
    const [row] = mapExternalCompletionRows(p,p.mapping,'packaging');
    expect(row).toMatchObject({ order: '001234', machining: 'LAT01.00001', external_date: '2026-10-16', external_time: '08:05' });
    expect(row.errors).toContain('Sem código de rastreabilidade. O Item e os programas de usinagem não identificam uma peça física de forma única.');
  });
  it('accepts the missing-list Promob format without a barcode, retaining Item, description and customer separately', () => {
    const p = parse('Lote (Número)\tPedido (Número)\tCliente - Razão social (Cliente)\tItem\tItem - Descrição (Item)\tEntrada (Flag)\tQuantidade\r\n15921\t00146389\tCLIENTE SINTÉTICO\tTRA01.000538836\tCONTRA FRENTE GAVETA\t\t1,0000\r\n15921\t00146389\tCLIENTE SINTÉTICO\tTRA01.000538837\tCONTRA FRENTE GAVETA\t\t1,0000');
    expect(p.mapping).toMatchObject({ identifier: -1, lot: 0, order: 1, customer: 2, machining: 3, description: 4, quantity: 6 });
    const rows = mapExternalCompletionRows(p, p.mapping, 'missing_packaging');
    expect(rows[0]).toMatchObject({ identifier: '', lot: '15921', order: '00146389', machining: 'TRA01.000538836', description: 'CONTRA FRENTE GAVETA', customer: 'CLIENTE SINTÉTICO', quantity: 1, membership: 'missing', errors: [] });
    expect(rows[1]).toMatchObject({ identifier: '', machining: 'TRA01.000538837', errors: [] });
    expect(rows.every(row => row.identifier === '')).toBe(true);
  });
  it.each(['packaging', 'shipping'])('still requires a physical barcode for %s even when Item and scope are supplied', reportType => {
    const p = parse('Lote;Pedido;Item;Quantidade\n15921;146389;TRA01.000538836;1');
    expect(mapExternalCompletionRows(p, p.mapping, reportType)[0].errors).toContain('Sem código de rastreabilidade. O Item e os programas de usinagem não identificam uma peça física de forma única.');
  });
  it('requires Item, mapped lot/order/quantity and a valid quantity for missing rows without a barcode', () => {
    const p = parse('Lote;Pedido;Item;Quantidade;Descrição\n15921;146389;;1;PEÇA TESTE\n15921;;TRA01.000538836;1;PEÇA TESTE\n15921;146389;TRA01.000538836;2,5000;PEÇA TESTE');
    const rows = mapExternalCompletionRows(p, p.mapping, 'missing_packaging');
    expect(rows[0].errors).toContain('Informe o código de barras, o Item / código da peça ou a descrição e o cliente para identificar o faltante.');
    expect(rows[1].errors).toContain('Pedido não informado para a identificação do faltante.');
    expect(rows[2].quantity).toBe(null);
    expect(rows[2].errors.some(error => error.includes('quantidade inteira positiva'))).toBe(true);
    for (const field of ['lot', 'order', 'quantity']) {
      expect(mapExternalCompletionRows(p, { ...p.mapping, [field]: -1 }, 'missing_packaging')[1].errors).toContain('Sem código de barras, selecione as colunas de lote, pedido e quantidade.');
    }
  });
  it('leaves Item uniqueness to the canonical server match instead of manufacturing barcodes or dropping rows', () => {
    const p = parse('Lote;Pedido;Item;Quantidade\n15921;146389;TRA01.000538836;1\n15921;146389;TRA01.000538836;1');
    const rows = mapExternalCompletionRows(p, p.mapping, 'missing_packaging');
    expect(rows).toHaveLength(2);
    expect(rows.every(row => row.identifier === '' && row.errors.length === 0)).toBe(true);
  });
  it('accepts missing quantities with no barcode or Item using mapped description and customer, without manufacturing codes', () => {
    const p = parse('Lote;Pedido;Descrição;Cliente;Quantidade\n15921;146389;PEÇA SINTÉTICA;CLIENTE SINTÉTICO;3,0000');
    expect(p.mapping).toMatchObject({ identifier: -1, machining: -1, description: 2, customer: 3 });
    expect(mapExternalCompletionRows(p, p.mapping, 'missing_packaging')[0]).toMatchObject({ identifier: '', machining: '', description: 'PEÇA SINTÉTICA', customer: 'CLIENTE SINTÉTICO', quantity: 3, errors: [] });
  });
  it.each([['', 'CLIENTE'], ['PEÇA', ''], ['   ', 'CLIENTE'], ['PEÇA', '   ']])('requires nonempty description and customer when both codes are absent: %s / %s', (description, customer) => {
    const p = parse(`Lote;Pedido;Descrição;Cliente;Quantidade\n15921;146389;${description};${customer};3`);
    expect(mapExternalCompletionRows(p, p.mapping, 'missing_packaging')[0].errors.some(error => error.includes('descrição e o cliente'))).toBe(true);
  });
  it.each(['packaging', 'shipping'])('does not permit description/customer identity instead of a physical barcode for %s', reportType => {
    const p = parse('Lote;Pedido;Descrição;Cliente;Quantidade\n15921;146389;PEÇA;CLIENTE;3');
    const [row] = mapExternalCompletionRows(p, p.mapping, reportType);
    expect(row.errors.some(error => error.includes('Sem código de rastreabilidade'))).toBe(true);
    expect(row.errors.some(error => error.includes('quantidade 1'))).toBe(true);
  });
  it.each(['1', '2', '3', '1,0000', '002.0000', '20000'])('preserves a positive integer missing quantity %s without expanding or fabricating rows', quantity => {
    const p = parse(`Lote;Pedido;Item;Quantidade\n15921;146389;TRA01.000538836;${quantity}`);
    const rows = mapExternalCompletionRows(p, p.mapping, 'missing_packaging');
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ identifier: '', quantity: Number(quantity.replace(',', '.')), errors: [] });
    expect(rows[0].raw_cells[3]).toBe(quantity);
  });
  it.each(['', '0', '-1', '+1', '1.5', '1,5000', '1e3', 'NaN', 'Infinity', '0x10', '1,2,3', '1000000000000000000000000000'])('rejects invalid missing quantity %s', quantity => {
    const p = parse(`Lote;Pedido;Item;Quantidade\n15921;146389;TRA01.000538836;${quantity}`);
    const [row] = mapExternalCompletionRows(p, p.mapping, 'missing_packaging');
    expect(row.quantity).toBe(null);
    expect(row.errors.some(error => error.includes('quantidade inteira positiva'))).toBe(true);
  });
  it('limits total declared missing quantity to 20,000 and preserves the original source quantities', () => {
    const p = parse('Lote;Pedido;Item;Quantidade\n15921;146389;TRA01.000538836;10000\n15921;146389;TRA01.000538837;10000');
    expect(mapExternalCompletionRows(p, p.mapping, 'missing_packaging').every(row => row.errors.length === 0)).toBe(true);
    const over = parse('Lote;Pedido;Item;Quantidade\n15921;146389;TRA01.000538836;10000\n15921;146389;TRA01.000538837;10001');
    const rows = mapExternalCompletionRows(over, over.mapping, 'missing_packaging');
    expect(rows.map(row => row.quantity)).toEqual([10000, 10001]);
    expect(rows.every(row => row.errors.some(error => error.includes('20.000 peças')))).toBe(true);
  });
  it('preserves leading zeroes, quoted separators and missing timestamps', () => {
    const p = parse('Rastreabilidade;Lote;Pedido;Descrição\n00001234;001;002;"Porta;\nfrente"');
    expect(mapExternalCompletionRows(p,p.mapping,'packaging')[0]).toMatchObject({ identifier: '00001234', lot: '001', order: '002', external_date: null, external_time: null, errors: [] });
  });
  it('supports the existing Windows-1252 fallback', () => {
    const data = Uint8Array.from([...new TextEncoder().encode('Rastreabilidade;Lote;Pedido;Descri'),231,227,...new TextEncoder().encode('o\n001;01;02;MDF')]);
    expect(decodeExternalCompletionCsv(data).encoding).toBe('Windows-1252');
  });
  it('requires report type and rejects a generic shipped interpretation, duplicates and invalid times', () => {
    const p = parse('Rastreabilidade;Lote;Pedido;Status;Data entrada;Hora entrada;Min entrada\n001;01;02;baixado;31/02/2026;24;0\n001;01;02;expedição;16/10/2026;8;0');
    expect(() => mapExternalCompletionRows(p,p.mapping,'')).toThrow('Identifique o relatório');
    const rows = mapExternalCompletionRows(p,p.mapping,'packaging');
    expect(rows[0].errors).toContain('Identificador repetido neste arquivo.');
    expect(rows[0].errors).toContain('Data externa inválida.');
    expect(rows[1].errors).toContain('Identificador repetido neste arquivo.');
    expect(rows[1].errors.some(e=>e.includes('Etapa externa'))).toBe(true);
  });
  it('does not allow mapping the same column twice or unsafe spreadsheet formulas in pending exports', () => {
    const p = parse('Código de barras;Lote;Pedido\n001;01;02');
    expect(suggestExternalCsvMapping(p.headers).identifier).toBe(0);
    expect(() => mapExternalCompletionRows(p,{...p.mapping,order:0},'packaging')).toThrow('mesma coluna');
    expect(externalCompletionPendingCsv([{identifier:'=1+1'}])).toContain("\"'=1+1\"");
  });
  it('interprets the declared Promob missing list as missing pieces and preserves 27-digit barcodes', () => {
    const headers = ['Lote (Número)', 'Pedido (Número)', 'Código de barras', 'Cliente - Razão social (Cliente)', 'Item', 'Item - Descrição (Item)', 'Entrada (Flag)', 'Quantidade', 'Item - Grupo (Código)', 'Grupo de itens - Descrição (Grupo Item)', 'Item - Subgrupo (Código)', 'Subgrupo de itens - Descrição (Sub Grupo)', 'ETIQINT.STATUS_ETIQ'];
    const p = parse([
      headers.join('\t'),
      ['00015924', '000146377', '000000000000750647100000002', 'CLIENTE DE TESTE', 'BASE.0000000346', 'BASE TESTE', '', '1,0000', '1', 'Grupo', '2', 'Subgrupo', ''].join('\t'),
      ['00015924', '000146377', '000000000000750648400000002', 'CLIENTE DE TESTE', 'BASE.0000000346', 'BASE TESTE', '', '1,0000', '1', 'Grupo', '2', 'Subgrupo', ''].join('\t'),
    ].join('\r\n'));
    expect(p.mapping).toMatchObject({ identifier: 2, lot: 0, order: 1, machining: 4, quantity: 7, stage: -1 });
    const rows = mapExternalCompletionRows(p, p.mapping, 'missing_packaging');
    expect(rows[0]).toMatchObject({
      identifier: '000000000000750647100000002', lot: '00015924', order: '000146377',
      machining: 'BASE.0000000346', quantity: 1, report_type: 'missing_packaging', membership: 'missing',
      external_date: null, external_time: null, errors: [],
    });
    expect(rows[1].identifier).toBe('000000000000750648400000002');
    expect(rows[0].identifier).not.toBe(rows[1].identifier);
    expect(rows.every(row => row.membership === 'missing' && row.errors.length === 0)).toBe(true);
  });
  it('rejects duplicate physical identifiers even when order values or letter case differ', () => {
    const p = parse('Código de barras;Lote;Pedido\n Abc0001 ;01;0001\nABC0001;01;0002');
    const rows = mapExternalCompletionRows(p, p.mapping, 'missing_packaging');
    expect(rows.every(row => row.errors.includes('Identificador repetido neste arquivo.'))).toBe(true);
    expect(rows[0].identifier).toBe('Abc0001');
  });
  it('rejects a missing list spanning multiple lots so a partial list cannot close either lot', () => {
    const p = parse('Código de barras;Lote;Pedido\n001;01;0001\n002;02;0002');
    const rows = mapExternalCompletionRows(p, p.mapping, 'missing_packaging');
    expect(rows.every(row => row.errors.some(error => error.includes('um único lote geral')))).toBe(true);
  });
  it.each(['packaging', 'shipping'])('keeps quantity one strict for %s', reportType => {
    const p = parse('Código de barras;Lote;Quantidade\n001;01;2\n002;01;\n003;01;0\n004;01;01.0000');
    const rows = mapExternalCompletionRows(p, p.mapping, reportType);
    expect(rows.slice(0, 3).every(row => row.quantity === null && row.errors.some(error => error.includes('quantidade 1')))).toBe(true);
    expect(rows[3]).toMatchObject({ quantity: 1, errors: [] });
  });
  it('does not interpret a completed or ambiguous status as a missing piece', () => {
    const p = parse('Código de barras;Lote;Pedido;Quantidade;Status\n001;01;02;1;embalagem concluída\n002;01;02;1;baixado\n003;01;02;1;Não embalada');
    const rows = mapExternalCompletionRows(p, p.mapping, 'missing_packaging');
    expect(rows[0].errors.some(error => error.includes('Etapa externa'))).toBe(true);
    expect(rows[1].errors.some(error => error.includes('Etapa externa'))).toBe(true);
    expect(rows[2]).toMatchObject({ membership: 'missing', errors: [] });
  });
  it('rejects a header-only file instead of interpreting it as all pieces complete', () => {
    expect(() => parse('Código de barras;Lote;Pedido\n')).toThrow('pelo menos uma linha');
  });
});
