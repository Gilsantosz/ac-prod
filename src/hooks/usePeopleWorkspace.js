import { useMemo, useRef } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useAuth } from "@/lib/AuthContext";
import { getWorkspaceContext } from "@/lib/sectorWorkspaceRuntime.mjs";
import {
  fetchPeopleWorkspace,
  executePeopleCommand,
} from "@/lib/peopleWorkspaceService";
import { buildPeopleCapacitySnapshot } from "@/lib/peopleCapacitySnapshot";

export function usePeopleWorkspace({
  from,
  to,
  cell = "",
  shift = "",
  enabled = true,
} = {}) {
  const { user } = useAuth();
  const scope = getWorkspaceContext();
  const client = useQueryClient();
  const pending = useRef(null);
  const query = useQuery({
    queryKey: [
      "people-workspace",
      scope?.accountId,
      scope?.id,
      scope?.generation,
      user?.id,
      user?.permission_version,
      from,
      to,
    ],
    queryFn: ({ signal }) => fetchPeopleWorkspace({ from, to, signal }),
    enabled: enabled && !!scope?.id && !!user?.id && !!from && !!to,
    staleTime: 10000,
    gcTime: 0,
    refetchInterval: enabled ? 15000 : false,
    retry: 1,
  });
  const mutation = useMutation({
    mutationFn: async (request) => {
      const fingerprint = JSON.stringify([
        scope?.id,
        scope?.generation,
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
    onSuccess: () =>
      client.invalidateQueries({ queryKey: ["people-workspace"] }),
  });
  const data = useMemo(
    () =>
      query.data
        ? {
            ...query.data,
            capacity: buildPeopleCapacitySnapshot(query.data, {
              from,
              to,
              cell,
              shift,
              goalContext: query.data.goalContext,
              goalError: query.data.goalError,
            }),
          }
        : undefined,
    [query.data, from, to, cell, shift],
  );
  return {
    ...query,
    data,
    isLoading: query.isLoading,
    command: mutation.mutateAsync,
    isSaving: mutation.isPending,
    scope,
    user,
  };
}
