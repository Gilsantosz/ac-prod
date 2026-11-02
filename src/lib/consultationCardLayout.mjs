import { CONSULTATION_CATEGORIES } from './orderConsultationModel.mjs';

export const SUMMARY_CARD_LABELS = { pieces: 'Peças do lote', special: 'Peças especiais', pending: 'Especiais não concluídas', review: 'Dados a revisar' };
export const DEFAULT_CONSULTATION_CARDS = Object.freeze({ summary: Object.keys(SUMMARY_CARD_LABELS), categories: CONSULTATION_CATEGORIES.map(([code]) => code) });

export function normalizeConsultationCards(value) {
  return Object.fromEntries(Object.entries(DEFAULT_CONSULTATION_CARDS).map(([group, defaults]) => {
    const supplied = Array.isArray(value?.[group]) ? value[group] : [];
    return [group, [...new Set([...supplied.filter(id => defaults.includes(id)), ...defaults])]];
  }));
}

export function moveConsultationCard(layout, group, id, target) {
  const next = normalizeConsultationCards(layout), order = next[group];
  if (!order || !order.includes(id) || !order.includes(target) || id === target) return next;
  const destination = order.indexOf(target);
  order.splice(order.indexOf(id), 1); order.splice(destination, 0, id);
  return next;
}

export function consultationCardStorageKey(account, sector) {
  return account && sector ? `leoflow:consultation-cards:v1:${account}:${sector}` : null;
}
