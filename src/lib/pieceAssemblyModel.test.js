import { describe, it, expect } from 'vitest';
import { pieceBoxDimensions, assemblyDraft, assemblySavePayload, explodedPosition } from './pieceAssemblyModel.mjs';
import { parsePcpDelimitedText, pcpRowIdentity } from './pcpImportIdentity.mjs';
const piece = { id: 'occurrence-a', length: 890, width: 900, thickness: 25 };
describe('assembly geometry and occurrence identity', () => {
 it('preserves actual F/G/H dimensions and rejects unavailable geometry', () => {
  expect(pieceBoxDimensions(piece)).toEqual([890, 900, 25]);
  expect(pieceBoxDimensions({ ...piece, pcp_import_batch_id: 'source-batch', length: 900, width: 890, height: 900 })).toEqual([890, 900, 25]);
  for (const length of [null, 0, -1, Infinity, 'bad']) expect(pieceBoxDimensions({ ...piece, length })).toBeNull();
 });
 it('keeps explosion transient including coincident centers', () => {
  const position = [10, 20, 30];
  expect(explodedPosition(position, [0, 0, 0], 0)).toEqual(position);
  expect(explodedPosition(position, position, 100)).not.toEqual(position);
  expect(position).toEqual([10, 20, 30]);
 });
 it('requires authoritative source and rejects duplicate physical occurrences', () => {
  const draft = assemblyDraft(piece);
  expect(() => assemblySavePayload(draft)).toThrow(/origem/);
  draft.name = 'Módulo de teste'; draft.source = 'Medição conferida';
  expect(assemblySavePayload(draft).parts[0].piece_id).toBe(piece.id);
  draft.parts.push(draft.parts[0]);
  expect(() => assemblySavePayload(draft)).toThrow(/única vez/);
 });
 it('rejects missing axes and non-finite rotations', () => {
  const draft = { ...assemblyDraft(piece), name: 'Módulo', source: 'Projeto' };
  draft.parts[0].rotation = [0, Infinity, 0];
  expect(() => assemblySavePayload(draft)).toThrow(/posição e rotação/);
 });
 it('preserves 2560 headerless records and separate physical/program/product identities', () => {
  // Synthetic export preserves the supplied file counts without copying personal data.
  const rows = Array.from({ length: 2560 }, (_, index) => {
   const cells = Array(33).fill('');
   cells[0] = index % 2 ? 'PCP' : 'OUTRA'; cells[3] = '1'; cells[4] = '1';
   cells[5] = '890'; cells[6] = '900'; cells[7] = '25'; cells[11] = 'PAINEL'; cells[12] = String(index + 1);
   cells[13] = `ITEM-${index % 2540}`; cells[14] = index < 2365 ? String(10000000 + index) : '';
   cells[15] = 'PROG-A'; cells[16] = 'PROG-B'; cells[24] = cells[14]; cells[25] = 'LOTE-TESTE';
   cells[26] = 'CORTAR-BORDEAR'; cells[28] = String(500000 + index % 32); cells[31] = String(index % 849);
   return cells;
  });
  const parsed = parsePcpDelimitedText(rows.map(row => row.join(';')).join('\r\n'));
  expect(parsed).toHaveLength(2560);
  expect(new Set(parsed.map(row => row[13])).size).toBe(2540);
  const identities = parsed.map(pcpRowIdentity);
  expect(identities.filter(row => row.physicalBarcode)).toHaveLength(2365);
  expect(identities.filter(row => !row.physicalBarcode)).toHaveLength(195);
  expect(new Set(identities.map(row => row.traceabilityCode)).size).toBe(2560);
  expect(identities[0]).toMatchObject({ pieceCode: 'ITEM-0', physicalBarcode: '10000000', machiningSideA: 'PROG-A', machiningSideB: 'PROG-B' });
 });
});
