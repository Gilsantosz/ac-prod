// Espelha public.can_manage_quality(), que autoriza register_quality_rejection no banco. A regra
// lê o perfil gravado (não os padrões da tela): não pode haver negação explícita da Qualidade, e
// o perfil precisa ser de liderança/Qualidade ou ter uma destas permissões concedidas.
const LEADERSHIP_ROLES = ['manager', 'supervisor', 'quality', 'quality_manager'];
const GRANTING_PERMISSIONS = ['manage_quality', 'approve_replacements', 'manage_replacements'];
const notDenied = (permissions, key) => (key in permissions ? permissions[key] === true : true);

export function canRejectPieces(user) {
  if (!user || user.active === false) return false;
  if (user.role === 'admin') return true;
  const permissions = user.permissions || {};
  if (!notDenied(permissions, 'view_quality') || !notDenied(permissions, 'manage_quality')) return false;
  return LEADERSHIP_ROLES.includes(user.role) || GRANTING_PERMISSIONS.some((key) => permissions[key] === true);
}

export const REJECTION_BLOCKED_HINT = 'Seu perfil não reprova peças. Chame o líder ou a Qualidade para reprovar.';

const REJECTION_ERROR_MESSAGES = {
  QUALITY_PERMISSION_REQUIRED: REJECTION_BLOCKED_HINT,
  QUALITY_PIECE_NOT_FOUND: 'A peça não foi encontrada neste setor. Atualize a tela e tente de novo.',
  QUALITY_CELL_UNRESOLVED: 'Não foi possível identificar a célula desta peça. Registre uma leitura dela antes de reprovar.',
  QUALITY_CELL_MISMATCH: 'A peça está em outra célula. Reprove no posto onde ela foi lida por último.',
  QUALITY_OUTSIDE_CELL_SCOPE: 'Seu acesso não inclui a célula desta peça. Chame o líder ou a Qualidade.',
};

/** Troca o código técnico devolvido pelo banco pelo texto que o posto entende. */
export function rejectionErrorMessage(error) {
  const raw = String(error?.message || error || '');
  const code = Object.keys(REJECTION_ERROR_MESSAGES).find((key) => raw.includes(key));
  return code ? REJECTION_ERROR_MESSAGES[code] : `Falha ao registrar reprovação: ${raw || 'erro desconhecido'}`;
}
