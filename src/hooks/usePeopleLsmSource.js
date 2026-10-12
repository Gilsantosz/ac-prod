import { useEffect, useMemo, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useAuth } from "@/lib/AuthContext";
import { supabase } from "@/lib/supabaseClient";
import {
  getWorkspaceContext,
  workspaceError,
} from "@/lib/sectorWorkspaceRuntime.mjs";
import {
  peopleAuthorizationKey,
  peopleQueryActive,
  peopleQueryKey,
  prunePeopleQueryCache,
  PEOPLE_QUERY_GC_TIME,
} from "@/lib/peopleWorkspaceService";

export async function fetchPeopleLsmSource({
  archive = false,
  signal,
  client = supabase,
  user,
  getUser,
} = {}) {
  const captured = getWorkspaceContext();
  const authorization = peopleAuthorizationKey(user);
  const guard = () => {
    signal?.throwIfAborted();
    const current = getWorkspaceContext();
    const currentUser = getUser ? getUser() : user;
    if (
      !captured?.id ||
      current?.id !== captured.id ||
      current?.generation !== captured.generation ||
      current?.accountId !== captured.accountId
    )
      throw workspaceError();
    if (
      user &&
      (!peopleQueryActive(true, current, currentUser) ||
        peopleAuthorizationKey(currentUser) !== authorization ||
        currentUser?.permissions?.manage_hr_records !== true)
    )
      throw workspaceError();
  };
  guard();
  const query = client.rpc("get_hr_lsm_source_v1", { p_archive: archive });
  const { data, error } = await (signal ? query.abortSignal(signal) : query);
  guard();
  if (error) throw error;
  if (!data || data.sector_id !== captured.id) throw workspaceError();
  return {
    ...data,
    workspace_scope: {
      id: captured.id,
      generation: captured.generation,
      accountId: captured.accountId,
    },
  };
}
export function usePeopleLsmSource(enabled, { deferMs = 150 } = {}) {
  const { user } = useAuth();
  const scope = getWorkspaceContext();
  const client = useQueryClient();
  const userRef = useRef(user);
  userRef.current = user;
  const authorization = peopleAuthorizationKey(user);
  const active =
    peopleQueryActive(enabled, scope, user) &&
    user?.permissions?.manage_hr_records === true;
  const identity = JSON.stringify([
    scope?.accountId,
    scope?.id,
    scope?.generation,
    user?.id,
    authorization,
  ]);
  const [readyIdentity, setReadyIdentity] = useState(null);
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
  useEffect(() => {
    if (!active) {
      setReadyIdentity(null);
      return;
    }
    if (deferMs <= 0) {
      setReadyIdentity(identity);
      return;
    }
    const timer = setTimeout(() => setReadyIdentity(identity), deferMs);
    return () => clearTimeout(timer);
  }, [active, identity, deferMs]);
  const ready = active && (deferMs <= 0 || readyIdentity === identity);
  const query = useQuery({
    queryKey: peopleQueryKey("people-lsm-source", scope, user),
    queryFn: ({ signal }) =>
      fetchPeopleLsmSource({ signal, user, getUser: () => userRef.current }),
    enabled: ready,
    staleTime: 60000,
    gcTime: PEOPLE_QUERY_GC_TIME,
    retry: 1,
    refetchOnWindowFocus: true,
    refetchOnReconnect: true,
  });
  const captured = query.data?.workspace_scope;
  const data = useMemo(
    () =>
      active &&
      !query.isError &&
      query.data?.sector_id === scope?.id &&
      captured?.id === scope?.id &&
      captured?.accountId === scope?.accountId &&
      captured?.generation === scope?.generation
        ? query.data
        : undefined,
    [
      active,
      query.isError,
      query.data,
      captured,
      scope?.id,
      scope?.accountId,
      scope?.generation,
    ],
  );
  return {
    ...query,
    data,
    isLoading: active && (!ready || query.isLoading),
    refetch: () => (active ? query.refetch() : Promise.resolve(undefined)),
    fetchArchive: ({ signal } = {}) => {
      // Capture this action's authority; compare against the latest rendered
      // profile after response, before the caller can expose/export the archive.
      const currentScope = getWorkspaceContext();
      if (
        !active ||
        userRef.current?.permissions?.manage_hr_records !== true ||
        currentScope?.id !== scope?.id ||
        currentScope?.accountId !== scope?.accountId ||
        currentScope?.generation !== scope?.generation
      )
        return Promise.reject(workspaceError());
      return fetchPeopleLsmSource({
        archive: true,
        signal,
        user,
        getUser: () => userRef.current,
      });
    },
  };
}
export async function excludeLsmIntention({
  source,
  key,
  requestId,
  client = supabase,
}) {
  const captured = getWorkspaceContext();
  if (!captured?.id || source.sector_id !== captured.id) throw workspaceError();
  const { data, error } = await client.rpc("exclude_hr_lsm_intention_v1", {
    p_request_id: requestId,
    p_workbook_id: source.id,
    p_intention_key: key,
    p_expected_revision: source.revision,
  });
  const current = getWorkspaceContext();
  if (
    current?.id !== captured.id ||
    current?.generation !== captured.generation ||
    current?.accountId !== captured.accountId
  )
    throw workspaceError();
  if (error) throw error;
  if (!data || data.sector_id !== captured.id) throw workspaceError();
  return data;
}
