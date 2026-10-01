import { sectorRuntime, workspaceError } from '@/lib/sectorWorkspaceRuntime.mjs';

// Capture before fonts/charts/workbook awaits; refuse the final download if
// logout, revocation or a sector change invalidates the originating workspace.
export function beginWorkspaceExport() {
  const state = sectorRuntime.snapshot();
  if (!state.enabled) return () => {};
  const context = sectorRuntime.assert();
  return () => {
    sectorRuntime.assert();
    if (sectorRuntime.snapshot().context !== context) throw workspaceError('O setor mudou. Gere novamente o relatório no setor atual.');
  };
}
