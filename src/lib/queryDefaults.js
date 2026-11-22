/**
 * Política de atualização das páginas (uma só para o app inteiro).
 *
 * - Os dados chegam do servidor uma vez e ficam "frescos" por 30 s. Trocar de
 *   página e voltar dentro desse prazo não refaz a consulta: a tela abre com o
 *   cache, na hora.
 * - Mudanças reais no banco chegam pelo canal de realtime global
 *   (useProductionRealtimeSync + revisão de recuperação), que invalida as chaves
 *   afetadas por tabela. Por isso não é preciso reconsultar a cada montagem.
 * - Passados 30 s, a próxima montagem mostra o cache e revalida em segundo plano
 *   (stale-while-revalidate). O cache de páginas fora da tela dura 30 min.
 * - Nenhuma consulta com intervalo continua rodando com a aba em segundo plano.
 *
 * Consultas que precisam de outro comportamento continuam passando suas próprias
 * opções (staleTime, refetchInterval...), que têm precedência.
 */
export const QUERY_STALE_TIME_MS = 30_000;
export const QUERY_GC_TIME_MS = 30 * 60_000;

export const QUERY_CLIENT_DEFAULT_OPTIONS = Object.freeze({
	queries: {
		staleTime: QUERY_STALE_TIME_MS,
		gcTime: QUERY_GC_TIME_MS,
		refetchOnWindowFocus: false,
		refetchIntervalInBackground: false,
		retry: 1,
	},
});
