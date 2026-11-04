import { describe, expect, it } from 'vitest';
import { utils, write } from 'xlsx';
import { matchPcpLoadRows, parsePcpLoadWorkbook } from './pcpLoadWorkbook';

function workbookFile(rows) {
  const book = utils.book_new();
  utils.book_append_sheet(book, utils.aoa_to_sheet([['CARGA'], ['Folha de capa']]), 'Capa');
  utils.book_append_sheet(book, utils.aoa_to_sheet(rows), 'Pedidos');
  const bytes = new Uint8Array(write(book, { type: 'buffer', bookType: 'xlsm' }));
  return { name: 'pedidos.xlsm', size: bytes.byteLength, arrayBuffer: async () => bytes.buffer };
}

describe('Planilha de cargas do PCP', () => {
  it('lê só os identificadores, mantém zeros e cruza pedido dentro do lote', async () => {
    const rows = await parsePcpLoadWorkbook(workbookFile([
      ['Cliente', 'PEDIDO', ' Lote ', 'Carga', 'Observação'],
      ['Cliente A', '000123', '15995', '004', 'Ignorar'],
      ['Cliente B', '000123', '15996', '008', 'Ignorar'],
      ['Cliente C', '000124', '15995', '004', 'Ignorar'],
    ]));
    expect(matchPcpLoadRows(rows, '15995', ['000123'])).toEqual({
      matched: [{ order: '000123', lot: '15995', load: '004' }], unmatched: 2,
    });
  });

  it('recusa duas cargas distintas para o mesmo pedido do mesmo lote', async () => {
    await expect(parsePcpLoadWorkbook(workbookFile([
      ['Pedido', 'Lote', 'Carga'], ['123', '15995', '4'], ['123', '15995', '5'],
    ]))).rejects.toThrow(/duas cargas/);
  });
});
