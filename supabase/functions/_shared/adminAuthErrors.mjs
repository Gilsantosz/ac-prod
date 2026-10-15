// Supabase Auth uses 422 for several validation failures, including weak passwords.
// Only a confirmed duplicate code may enter account reconciliation.
export function classifyAdminAuthError(error) {
  const code = String(error?.code || '');
  const name = String(error?.name || '');
  const message = String(error?.message || '').toLowerCase();
  if (code === 'weak_password' || name === 'AuthWeakPasswordError' ||
      (!code && /password.*(weak|easy to guess|at least|contain|characters)/.test(message))) {
    return { duplicate: false, status: 422, code: 'weak_password', message: 'A senha foi recusada por ser fraca ou fácil de adivinhar. Escolha uma senha mais forte, com pelo menos 8 caracteres, combinando letras, números e símbolos.' };
  }
  const duplicate = ['email_exists', 'user_already_exists'].includes(code) ||
    (!code && /a user with this email address has already been registered|email.*already (?:exists|registered)/.test(message));
  if (duplicate) return { duplicate: true, status: 409, code: code || 'email_exists', message: 'Este e-mail já está cadastrado no sistema.' };
  if (['email_address_invalid', 'validation_failed'].includes(code) || error?.status === 422 || error?.status === 400) {
    return { duplicate: false, status: 422, code: code || 'validation_failed', message: 'A autenticação recusou os dados do cadastro. Confira o e-mail e escolha uma senha forte.' };
  }
  if (error?.status === 429) return { duplicate: false, status: 429, code: 'rate_limit', message: 'Muitas tentativas de cadastro. Aguarde um momento e tente novamente.' };
  return { duplicate: false, status: 503, code: 'auth_unavailable', message: 'O serviço de autenticação está indisponível. Tente novamente em instantes.' };
}

export async function findAuthUserByEmail(authAdmin, email) {
  const wanted = email.trim().toLowerCase();
  for (let page = 1; page <= 100; page += 1) {
    const { data, error } = await authAdmin.listUsers({ page, perPage: 100 });
    if (error) throw error;
    const users = data?.users || [];
    const found = users.find(user => user.email?.trim().toLowerCase() === wanted);
    if (found) return found;
    if (!users.length || (!data?.nextPage && users.length < 100)) return null;
  }
  throw new Error('AUTH_LOOKUP_LIMIT');
}
