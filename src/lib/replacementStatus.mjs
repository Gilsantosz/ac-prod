export const ACTIVE_REPLACEMENT_STATUSES = ['requested', 'under_review', 'approved', 'released', 'in_production', 'Reposição solicitada', 'Reposição em produção'];
export const CLOSED_REPLACEMENT_STATUSES = ['completed', 'cancelled', 'Finalizada', 'Cancelada'];
export const replacementTabStatuses = tab => tab === 'completed' ? CLOSED_REPLACEMENT_STATUSES : ACTIVE_REPLACEMENT_STATUSES;
export const replacementStatusMatchesTab = (status, tab) => replacementTabStatuses(tab).includes(status);
