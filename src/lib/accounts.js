// Conta excluída que ainda aparece no histórico fica arquivada (deleted_at):
// não entra nas listas de contas, mas o nome continua nos registros antigos.
export const visibleAccounts = list => (Array.isArray(list) ? list.filter(account => !account?.deleted_at) : []);

export const ACCOUNT_DELETE_CONFIRMATION = 'Excluir esta conta? O acesso dela acaba na hora e o e-mail fica livre para um novo cadastro. O histórico (fotos, apontamentos, RH) continua no sistema com o nome dela. Não dá para desfazer.';
