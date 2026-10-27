import { useEffect, useMemo, useRef } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useAuth } from "@/lib/AuthContext";
import { getWorkspaceContext } from "@/lib/sectorWorkspaceRuntime.mjs";
import {
  fetchPeopleWorkspace,
  executePeopleCommand,
  peopleGoalQueryOptions,
  peopleAuthorizationKey,
  peopleQueryKey,
  peopleQueryActive,
  prunePeopleQueryCache,
  PEOPLE_QUERY_GC_TIME,
} from "@/lib/peopleWorkspaceService";
import { validPeopleDateRange } from "@/lib/peopleDashboardNavigation";
import { buildPeopleCapacitySnapshot } from "@/lib/peopleCapacitySnapshot";

const selectorKey = (value) =>
  JSON.stringify(
    [...new Set(Array.isArray(value) ? value : value ? [value] : [])].sort(),
  );

export function usePeopleWorkspace({
  from,
  to,
  cell = "",
  shift = "",
  enabled = true,
  capacity: includeCapacity = true,
  goals: includeGoals = true,
  detail = true,
} = {}) {
  const { user } = useAuth();
  const scope = getWorkspaceContext();
  const client = useQueryClient();
  const pending = useRef(null);
  const userRef = useRef(user);
  userRef.current = user;
  const authorization = peopleAuthorizationKey(user);
  const active =
    peopleQueryActive(enabled, scope, user) && validPeopleDateRange(from, to);
  useEffect(() => {
    pending.current = null;
    prunePeopleQueryCache(client, scope, user);
  }, [
    client,
    scope?.accountId,
    scope?.id,
    scope?.generation,
    user?.id,
    authorization,
  ]);
  const query = useQuery({
    queryKey: [...peopleQueryKey("people-workspace", scope, user, from, to), ...(detail ? [] : ['control'])],
    // One raw DTO is shared by all pages. A slow comparison never holds the
    // employee registry, and capacity is projected once in the consumer hook.
    queryFn: ({ signal }) =>
      fetchPeopleWorkspace({ from, to, signal, capacity: false, goals: false, detail }),
    enabled: active,
    staleTime: 60000,
    gcTime: PEOPLE_QUERY_GC_TIME,
    refetchInterval: query => active && !query.state.error ? 30000 : false,
    refetchIntervalInBackground: false,
    refetchOnWindowFocus: 'always',
    refetchOnReconnect: true,
    retry: false,
  });
  const captured = query.data?.workspace_scope;
  const raw =
    active &&
    (!query.isError || !['42501', 'PGRST301', 'SECTOR_CONTEXT_CHANGED'].includes(query.error?.code) && !/HR_ACCESS_DENIED|WORKSPACE_ACCESS_DENIED|HR_COMMAND_DENIED/.test(query.error?.message || '')) &&
    query.data?.sector_id === scope?.id &&
    captured?.id === scope?.id &&
    captured?.accountId === scope?.accountId &&
    captured?.generation === scope?.generation &&
    query.data.from === from &&
    query.data.to === to
      ? query.data
      : undefined;
  const goalsActive =
    active &&
    includeGoals &&
    !!raw?.config?.pilot_enabled &&
    !!raw?.permissions?.view_capacity &&
    !!(
      raw.schedules?.length ||
      raw.allocations?.length ||
      raw.capacity_models?.length
    );
  const goalQuery = useQuery({
    ...peopleGoalQueryOptions({
      from,
      to,
      scope,
      user,
      getUser: () => userRef.current,
    }),
    enabled: goalsActive,
    refetchInterval: goalsActive ? 60000 : false,
    refetchIntervalInBackground: false,
    refetchOnWindowFocus: true,
    refetchOnReconnect: true,
  });
  const goalsState = !goalsActive
    ? "disabled"
    : goalQuery.isError
      ? "unavailable"
      : goalQuery.data
        ? "ready"
        : "loading";
  const goalContext = goalsState === "ready" ? goalQuery.data : null;
  const goalError =
    goalsState === "ready"
      ? null
      : goalsState === "loading"
        ? "Metas vigentes ainda estão sendo consultadas."
        : goalsState === "unavailable"
          ? "Metas vigentes indisponíveis nesta consulta."
          : "Metas não consultadas neste carregamento.";
  const cellKey = selectorKey(cell),
    shiftKey = selectorKey(shift);
  const selectedCells = useMemo(() => JSON.parse(cellKey), [cellKey]);
  const selectedShifts = useMemo(() => JSON.parse(shiftKey), [shiftKey]);
  const data = useMemo(
    () =>
      raw
        ? {
            ...raw,
            goalContext,
            goalError,
            capacity: includeCapacity
              ? buildPeopleCapacitySnapshot(raw, {
                  from,
                  to,
                  cell: selectedCells,
                  shift: selectedShifts,
                  goalContext: goalContext || {},
                  goalError,
                })
              : undefined,
          }
        : undefined,
    [
      raw,
      from,
      to,
      selectedCells,
      selectedShifts,
      goalContext,
      goalError,
      includeCapacity,
    ],
  );
  const mutation = useMutation({
    mutationFn: async (request) => {
      const fingerprint = JSON.stringify([
        scope?.accountId,
        scope?.id,
        scope?.generation,
        authorization,
        request,
      ]);
      if (pending.current?.fingerprint !== fingerprint)
        pending.current = { fingerprint, id: crypto.randomUUID() };
      const result = await executePeopleCommand({
        ...request,
        requestId: pending.current.id,
        sectorId: scope?.id,
        generation: scope?.generation,
      });
      pending.current = null;
      return result;
    },
    onSuccess: () => Promise.all([
      client.invalidateQueries({ queryKey: ["people-workspace"] }),
      client.invalidateQueries({ queryKey: ["people-dashboard-sources"] }),
      client.invalidateQueries({ queryKey: ["operator-employee-candidates"] }),
      client.invalidateQueries({ queryKey: ["operators-admin-detail-list"] }),
      client.invalidateQueries({ queryKey: ["manual-daily-report"] }),
    ]),
  });
  const refetch = async () => {
    if (!active) return;
    return Promise.all([
      query.refetch(),
      ...(goalsActive ? [goalQuery.refetch()] : []),
    ]);
  };
  return {
    ...query,
    data,
    refetch,
    isLoading: active && query.isLoading,
    goalsState,
    goalsLoading: goalsState === "loading",
    goalsError: goalQuery.error,
    command: mutation.mutateAsync,
    isSaving: mutation.isPending,
    scope,
    user,
  };
}

