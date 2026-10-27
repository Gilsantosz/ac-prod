import { describe, it, expect } from 'vitest';
import { parsePieceMeasureSearch, matchesPieceMeasureSequence, extractPieceMeasureReferences, splitPieceSearchQuery } from './pieceMeasureSearch.mjs';
import { filterConsultationRows, decorateConsultationPieces } from './orderConsultationModel.mjs';

describe('progressive dimensions shared by both consultations', () => {
  it('keeps one combined search field for descriptions and progressive measures', () => {
    expect(splitPieceSearchQuery('pra inf dir 500x150.75x150,75mm')).toEqual({ descriptionSearch: 'pra inf dir', measureSearch: '500x150.75x150,75mm' });
    expect(splitPieceSearchQuery('500x150 painel')).toEqual({ descriptionSearch: 'painel', measureSearch: '500x150' });
    expect(splitPieceSearchQuery('painel')).toEqual({ descriptionSearch: 'painel', measureSearch: '' });
    expect(splitPieceSearchQuery('500x')).toEqual({ descriptionSearch: '', measureSearch: '500x' });
  });
  const seq = [500, 150.75, 150.75];
  it.each(['5', '500', '500x', '500x1', '500x150', '500x150.', '500x150,7', '500x150.75x150,75mm', '500 × 150,75 × 150.75 MM', '500 150.75 150,75 mm'])('keeps matching while typing %s', text => {
    expect(matchesPieceMeasureSequence(seq, parsePieceMeasureSearch(text))).toBe(true);
  });
  it.each(['500x151', '500x150mm', '500x150.75x15mm', '1500x150.75', '500x0x15', '500xx150', '500xNaN', '500x150;drop', '1e3x150'])('does not invent a match for %s', text => {
    expect(matchesPieceMeasureSequence(seq, parsePieceMeasureSearch(text))).toBe(false);
  });
  it('keeps prior axes exact, treats the last numeric token as a prefix, and closes with mm', () => {
    expect(matchesPieceMeasureSequence([1500, 150.75], parsePieceMeasureSearch('500x150'))).toBe(false);
    expect(matchesPieceMeasureSequence([500, 150.75], parsePieceMeasureSearch('500x150mm'))).toBe(false);
    expect(matchesPieceMeasureSequence([196, 500], parsePieceMeasureSearch('96'))).toBe(false);
    expect(matchesPieceMeasureSequence([500, 150, 18], parsePieceMeasureSearch('500x150.00'))).toBe(true);
  });
  it('reads legible photo dimensions without a barcode and avoids using stock board dimensions', () => {
    expect(extractPieceMeasureReferences('500x150.75x150,75mm')).toEqual(['500x150.75x150.75mm']);
    expect(extractPieceMeasureReferences('Medidas: 500 × 150,75 × 18 mm\nMaterial: MDF 2750x1850x18')).toEqual(['500x150.75x18mm']);
    expect(extractPieceMeasureReferences('500', { measureOnly: true })).toEqual(['500mm']);
    expect(extractPieceMeasureReferences('500 x 15O x 18')).toEqual([]);
  });
  it('filters the full lot by abbreviations and dimensions before pagination and export', () => {
    const row = (id, name) => ({ id, piece_name: name, length: 500, width: 150.75, thickness: 150.75, is_active: true, quantity: 1, route_steps: ['cut'], completed_steps: [] });
    const snapshot = { rows: decorateConsultationPieces([row('a', 'PRATELEIRA INFERIOR DIREITA 500X150.75X150,75MM'), row('b', 'PAINEL SUPERIOR 500X150.75X150,75MM'), row('c', 'PRATELEIRA SUPERIOR ESQUERDA')]) };
    expect(filterConsultationRows(snapshot, { measureSearch: '500x150', descriptionSearch: 'pra inf dir' }).map(r => r.id)).toEqual(['a']);
    expect(filterConsultationRows(snapshot, { descriptionSearch: 'painel' }).map(r => r.id)).toEqual(['b']);
  });
});
