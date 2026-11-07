import { useEffect, useMemo, useRef } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useAuth } from "@/lib/AuthContext";
import { getWorkspaceContext } from "@/lib/sectorWorkspaceRuntime.mjs";
import {
  canReadPeopleDashboardPcp,
  fetchPeopleDashboardPcp,
  fetchPeopleDashboardProduction,
  peopleDashboardAuthorizationKey,
  peopleDashboardSourceState,
} from "@/lib/peopleDashboardSources";
import {
  peopleGoalQueryOptions,
  prunePeopleQueryCache,
  PEOPLE_QUERY_GC_TIME,
} from "@/lib/peopleWorkspaceService";
import { validPeopleDateRange } from "@/lib/peopleDashboardNavigation";

/** Only the dashboard mounts these independent sources. Goal history is shared
 * with the capacity hook; slow production/PCP never blocks employee records. */
export function usePeopleDashboardSources({ from, to, enabled = true, includePcp = true } = {}) {
  const { user } = useAuth();
  const client = useQueryClient();
  const userRef = useRef(user);
  userRef.current = user;
  const scope = getWorkspaceContext();
  const authorization = peopleDashboardAuthorizationKey(user);
  const active =
    enabled &&
    !!scope?.id &&
    scope.active &&
    !!user?.id &&
    user.active !== false &&
    scope.accountId === user.id &&
    validPeopleDateRange(from, to);
  useEffect(
    () => prunePeopleQueryCache(client, scope, user),
    [
      client,
      scope?.accountId,
      scope?.id,
      scope?.generation,
      user?.id,
      authorization,
    ],
  );
  const key = [
    scope?.accountId,
    scope?.id,
    scope?.generation,
    user?.id,
    authorization,
    from,
    to,
  ];
  const shared = {
    enabled: active,
    staleTime: 30000,
    gcTime: PEOPLE_QUERY_GC_TIME,
    retry: false,
    // No minute-by-minute reload: the analysis recomputes on focus, reconnect or Atualizar.
    refetchInterval: false,
    refetchIntervalInBackground: false,
    refetchOnWindowFocus: true,
    refetchOnReconnect: true,
  };
  const productionQuery = useQuery({
    ...shared,
    queryKey: ["people-dashboard-sources", "production", ...key],
    queryFn: ({ signal }) =>
      fetchPeopleDashboardProduction({
        from,
        to,
        signal,
        user,
        getUser: () => userRef.current,
        readGoals: () => {
          const options = peopleGoalQueryOptions({
            from,
            to,
            scope,
            user,
            getUser: () => userRef.current,
          });
          // fetchQuery can return fresh retained data even after a failed
          // refetch. That data is no longer a confirmed comparison source.
          const failed =
            client.getQueryState(options.queryKey)?.status === "error";
          return client.fetchQuery(
            failed ? { ...options, staleTime: 0 } : options,
          );
        },
      }),
  });
  const pcpAllowed = canReadPeopleDashboardPcp(user);
  const pcpQuery = useQuery({
    ...shared,
    queryKey: ["people-dashboard-sources", "pcp", ...key],
    queryFn: ({ signal }) =>
      fetchPeopleDashboardPcp({
        from,
        to,
        signal,
        user,
        getUser: () => userRef.current,
      }),
    enabled: active && pcpAllowed && includePcp,
  });
  const state = (query, pcp = false) => {
    const problem = !active
      ? {
          code: "SOURCE_INACTIVE",
          message: "Selecione e confirme o setor e o período para consultar.",
        }
      : pcp && !pcpAllowed
        ? {
            code: "PCP_PERMISSION_REQUIRED",
            message: "O perfil não possui acesso ao PCP.",
          }
        : pcp && !includePcp
          ? {
              code: "PCP_NOT_REQUESTED",
              message: "Ative a comparação com o PCP para consultar esta origem.",
            }
        : query.isError
          ? {
              code: "SOURCE_UNAVAILABLE",
              message:
                "A consulta não confirmou esta fonte. Atualize para tentar novamente.",
            }
          : null;
    if (problem)
      return peopleDashboardSourceState(
        pcp && active && !pcpAllowed ? "forbidden" : "unavailable",
        { from, to, scope, issue: problem },
      );
    if (
      query.data?.sector_id === scope?.id &&
      query.data.from === from &&
      query.data.to === to
    )
      return query.data;
    if (query.data)
      return peopleDashboardSourceState("unavailable", {
        from,
        to,
        scope,
        issue: {
          code: "SOURCE_CONTEXT_MISMATCH",
          message: "A fonte pertence a outro recorte. Atualize para confirmar.",
        },
      });
    return peopleDashboardSourceState("loading", { from, to, scope });
  };
  const production = useMemo(
    () => state(productionQuery),
    [
      productionQuery.data,
      productionQuery.isError,
      active,
      from,
      to,
      scope?.id,
      scope?.generation,
      authorization,
    ],
  );
  const pcp = useMemo(
    () => state(pcpQuery, true),
    [
      pcpQuery.data,
      pcpQuery.isError,
      active,
      pcpAllowed,
      includePcp,
      from,
      to,
      scope?.id,
      scope?.generation,
      authorization,
    ],
  );
  const sources = useMemo(
    () => ({ production, comparison: production, pcp }),
    [production, pcp],
  );
  const refetch = async () => {
    if (!active) return [];
    await client.invalidateQueries({
      queryKey: peopleGoalQueryOptions({ from, to, scope, user }).queryKey,
      refetchType: "none",
    });
    return Promise.all([
      productionQuery.refetch(),
      ...(pcpAllowed && includePcp ? [pcpQuery.refetch()] : []),
    ]);
  };
  return {
    data: sources,
    sources,
    production,
    comparison: production,
    pcp,
    isLoading: production.state === "loading" || pcp.state === "loading",
    isFetching: productionQuery.isFetching || pcpQuery.isFetching,
    error: productionQuery.error || pcpQuery.error || null,
    refetch,
  };
}
