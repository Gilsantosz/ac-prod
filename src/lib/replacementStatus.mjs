export const ACTIVE_REPLACEMENT_STATUSES = ['requested', 'under_review', 'approved', 'released', 'in_production', 'Reposição solicitada', 'Reposição em produção'];
export const CLOSED_REPLACEMENT_STATUSES = ['completed', 'cancelled', 'Finalizada', 'Cancelada'];
export const replacementTabStatuses = tab => tab === 'completed' ? CLOSED_REPLACEMENT_STATUSES : ACTIVE_REPLACEMENT_STATUSES;
export const replacementStatusMatchesTab = (status, tab) => replacementTabStatuses(tab).includes(status);
export const replacementDelayCutoff = (now = new Date()) => new Date(new Date(now).getTime() - 24 * 60 * 60 * 1000).toISOString();
export const isDelayedReplacement = (order, now = new Date()) => ACTIVE_REPLACEMENT_STATUSES.includes(order.status) && Date.parse(order.created_at) < Date.parse(replacementDelayCutoff(now));
