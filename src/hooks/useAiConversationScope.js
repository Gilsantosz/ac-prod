import { useSyncExternalStore } from 'react';
import { getWorkspaceContext } from '@/lib/sectorWorkspaceRuntime.mjs';
import { profileAuthorizationRevision } from '@/lib/profileAuthorizationRevision';

const workspaceSnapshot = () => {
  const scope = getWorkspaceContext();
  return JSON.stringify([scope?.id || '', scope?.generation ?? '', scope?.accountId || '']);
};
const subscribe = (notify) => {
  window.addEventListener('sector-workspace-changed', notify);
  return () => window.removeEventListener('sector-workspace-changed', notify);
};

// Remount each conversation before rendering data belonging to another identity.
// The generation also separates returning to the same sector after a switch.
export function useAiConversationScope(user) {
  const workspace = useSyncExternalStore(subscribe, workspaceSnapshot, workspaceSnapshot);
  return JSON.stringify([user?.id || user?.email || '', profileAuthorizationRevision(user || {}, user?.permissions), workspace]);
}
