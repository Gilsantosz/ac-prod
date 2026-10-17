import { describe, it, expect } from 'vitest';
import { decodeExternalCompletionCsv, mapExternalCompletionRows, suggestExternalCsvMapping, externalCompletionPendingCsv } from './externalCompletionCsv.mjs';
const parse = text => decodeExternalCompletionCsv(new TextEncoder().encode(text));
describe('baixas externas por CSV', () => {
  it('keeps Promob Item separate from the original physical barcode for server matching', () => {
    const p = parse('Lote (Número)\tPedido (Número)\tItem\tQuantidade\tData entrada\tHora entrada\tMin entrada\r\n15924\t001234\tLAT01.00001\t1,0000\t16/10/2026\t8\t5');
    expect(p.mapping.identifier).toBe(-1); expect(p.mapping.machining).toBe(2);
    const [row] = mapExternalCompletionRows(p,p.mapping,'packaging');
    expect(row).toMatchObject({ order: '001234', machining: 'LAT01.00001', external_date: '2026-10-16', external_time: '08:05' });
    expect(row.errors).toContain('Sem código de rastreabilidade. O código de usinagem não identifica a peça física.');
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
  it('requires one physical piece per identifier when a quantity column is selected', () => {
    const p = parse('Código de barras;Lote;Quantidade\n001;01;2\n002;01;\n003;01;0\n004;01;01.0000');
    const rows = mapExternalCompletionRows(p, p.mapping, 'missing_packaging');
    expect(rows.slice(0, 3).every(row => row.quantity === null && row.errors.some(error => error.includes('quantidade 1')))).toBe(true);
    expect(rows[3]).toMatchObject({ quantity: 1, errors: [] });
  });
  it('does not interpret a completed or ambiguous status as a missing piece', () => {
    const p = parse('Código de barras;Lote;Status\n001;01;embalagem concluída\n002;01;baixado\n003;01;Não embalada');
    const rows = mapExternalCompletionRows(p, p.mapping, 'missing_packaging');
    expect(rows[0].errors.some(error => error.includes('Etapa externa'))).toBe(true);
    expect(rows[1].errors.some(error => error.includes('Etapa externa'))).toBe(true);
    expect(rows[2]).toMatchObject({ membership: 'missing', errors: [] });
  });
  it('rejects a header-only file instead of interpreting it as all pieces complete', () => {
    expect(() => parse('Código de barras;Lote;Pedido\n')).toThrow('pelo menos uma linha');
  });
});
