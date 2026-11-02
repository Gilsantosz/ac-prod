import { describe, expect, it } from 'vitest';
import { consultationCardStorageKey, DEFAULT_CONSULTATION_CARDS, moveConsultationCard, normalizeConsultationCards } from './consultationCardLayout.mjs';

describe('consultation card preferences', () => {
  it('retains every card exactly once and discards malformed or retired identifiers', () => {
    const layout = normalizeConsultationCards({ summary: ['review', 'review', '__proto__'], categories: 'wrong' });
    expect(layout.summary).toEqual(['review', 'pieces', 'special', 'pending']);
    expect(layout.categories).toEqual(DEFAULT_CONSULTATION_CARDS.categories);
    expect(normalizeConsultationCards(null)).toEqual(DEFAULT_CONSULTATION_CARDS);
  });
  it('moves within a group without losing, duplicating or changing the original order', () => {
    const before = normalizeConsultationCards(null);
    const after = moveConsultationCard(before, 'summary', 'review', 'pieces');
    expect(after.summary).toEqual(['review', 'pieces', 'special', 'pending']);
    expect(before.summary).toEqual(DEFAULT_CONSULTATION_CARDS.summary);
    expect(moveConsultationCard(before, 'summary', 'joinery', 'pieces')).toEqual(before);
  });
  it('scopes persistence to the actual account and sector and refuses an unknown session', () => {
    expect(consultationCardStorageKey(null, 'sector')).toBeNull();
    expect(consultationCardStorageKey('a', 's')).not.toBe(consultationCardStorageKey('b', 's'));
    expect(consultationCardStorageKey('a', 's')).not.toBe(consultationCardStorageKey('a', 'other'));
  });
});
