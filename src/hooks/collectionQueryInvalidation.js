// Uma janela compartilhada por QueryClient reúne Broadcast, Postgres Changes
// e confirmações locais. Debounce reiniciado por leitura nunca termina sob
// carga contínua; esta janela tem prazo fixo e não cancela GETs em andamento.
export const COLLECTION_QUERY_REFRESH_INTERVAL_MS = 750;
// Piso para releituras originadas por avisos remotos (Postgres Changes ou
// Broadcast). Sob coleta contínua, uma tela aberta não pode refazer a mesma
// consulta mais de uma vez nesse intervalo: a última mudança fica pendente e
// é lida ao fim do prazo. Confirmações locais e atualização manual não passam
// por este piso. Uma query pode declarar um orçamento próprio em
// meta.minRefreshIntervalMs (maior ou menor).
export const REMOTE_QUERY_REFRESH_FLOOR_MS = 5_000;

const invalidators = new WeakMap();

const errorRecoveryInterval = query => query.state?.error
  ? (query.meta?.errorRecoveryIntervalMs?.(query.state.error) || 0)
  : 0;

function matchesFilter(query, filter) {
  // Resource revision polling owns V2 composition freshness. A generic remote
  // batch notification must not schedule a second expensive initial snapshot.
  // Explicit local mutations/manual invalidations leave this filter unset.
  if (filter.skipRevisionManagedConsultation && query.meta?.consultationRevisionManaged) return false;
  if (filter.untrackedOnly && query.meta?.revisionTracked && !errorRecoveryInterval(query)) return false;
  if(filter.revisionTrackedOnly && !query.meta?.revisionTracked) return false;
  if (filter.queryKey) {
    const prefix = query.queryKey?.slice(0, filter.queryKey.length);
    if (JSON.stringify(prefix) !== JSON.stringify(filter.queryKey)) return false;
  }
  return !filter.predicate || filter.predicate(query);
}

export function createCollectionQueryInvalidator(queryClient, intervalMs = COLLECTION_QUERY_REFRESH_INTERVAL_MS) {
  const pending = new Map();
  let timer = null;
  let running = false;
  let stopped = false;

  const keepPending = (query, forceRefresh, remote = false) => {
    const key = JSON.stringify(query.queryKey);
    const previous = pending.get(key);
    // O pendente só continua "remoto" se nenhuma origem local o reforçou.
    pending.set(key, { queryKey: query.queryKey, forceRefresh: forceRefresh || previous?.forceRefresh === true,
      remote: remote && (!previous || previous.remote === true) });
  };

  const schedule = () => {
    if (stopped || running || timer !== null || !pending.size) return;
    timer = setTimeout(flush, intervalMs);
  };

  const flush = async () => {
    timer = null;
    if (stopped || running || !pending.size) return;
    running = true;
    const filters = [...pending.values()];
    pending.clear();
    const predicate = (query) => filters.some((filter) => matchesFilter(query, filter));
    try {
      const queries = queryClient.getQueryCache?.().getAll?.();
      if (queries) {
        const ready = new Set();
        for (const query of queries.filter(predicate)) {
          const matching=filters.filter(filter => matchesFilter(query, filter));
          const recoveryOnly = matching.every(filter => filter.recoveryOnly);
          const forceRefresh=matching.some(filter=>filter.forceRefresh);
          const remoteOnly = matching.every(filter => filter.remote === true);
          const refreshBudget = query.meta?.minRefreshIntervalMs > 0 ? query.meta.minRefreshIntervalMs
            : remoteOnly ? REMOTE_QUERY_REFRESH_FLOOR_MS : 0;
          const recoveryBudget = query.meta?.recoveryStaleTimeMs;
          const retryDelay = errorRecoveryInterval(query);
          // An opted-in query may recover from a transient error even when
          // the revision and the last successful snapshot have not changed.
          if (query.meta?.manualRecoveryOnError && query.state?.error
            && (!retryDelay || Date.now() - query.state.errorUpdatedAt < retryDelay)) continue;
          if (recoveryOnly && !retryDelay && !query.state?.isInvalidated && recoveryBudget > 0
            && Date.now() - (query.state?.dataUpdatedAt || 0) < recoveryBudget) continue;
          // A periodic check is not evidence of a change during this GET.
          if (recoveryOnly && query.state?.fetchStatus === 'fetching') continue;
          if (query.state?.fetchStatus === 'fetching') {
            // Um GET iniciado antes do evento pode devolver fotografia antiga.
            // Mantemos um trailing refresh só desta query, sem bloquear KPIs
            // atrás de um relatório ou histórico lento de outra consulta.
            keepPending(query, forceRefresh, remoteOnly);
          } else if (!forceRefresh && refreshBudget > 0 && query.state?.dataUpdatedAt > 0
            && Date.now() - query.state.dataUpdatedAt < refreshBudget
            && query.isActive?.() !== false) {
            // Keep the last real change until the expensive query's budget
            // expires. A periodic freshness check alone needs no trailing read.
            if (!recoveryOnly) keepPending(query, false, remoteOnly);
          } else {
            ready.add(query.queryHash);
          }
        }
        if (ready.size) {
          void Promise.resolve(queryClient.invalidateQueries(
            { predicate: (query) => ready.has(query.queryHash), refetchType: 'active' },
            { cancelRefetch: false },
          )).catch((error) => {
            console.warn('[Collection Realtime] Falha ao atualizar indicadores:', error);
          });
        }
      } else {
        await queryClient.invalidateQueries(
          { predicate, refetchType: 'active' },
          { cancelRefetch: false },
        );
      }
    } catch (error) {
      // A falha pertence à query (que mantém seu erro/última fotografia); não
      // transforma a invalidação visual em rejeição da coleta durável.
      console.warn('[Collection Realtime] Falha ao atualizar indicadores:', error);
    } finally {
      running = false;
      schedule();
    }
  };

  return {
    enqueue(filter, scopeKey = JSON.stringify(filter.queryKey)) {
      if (stopped) return;
      pending.set(scopeKey, filter);
      schedule();
    },
    stop() {
      stopped = true;
      pending.clear();
      if (timer !== null) clearTimeout(timer);
      timer = null;
    },
  };
}

export function scheduleCollectionQueryInvalidation(queryClient, filter, scopeKey) {
  if (!queryClient?.invalidateQueries) return;
  let invalidator = invalidators.get(queryClient);
  if (!invalidator) {
    invalidator = createCollectionQueryInvalidator(queryClient);
    invalidators.set(queryClient, invalidator);
  }
  invalidator.enqueue(filter, scopeKey);
}

