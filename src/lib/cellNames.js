import { cellNameWithSector, hasSectorMark, plainCellName } from '../../supabase/functions/_shared/productionReports/cellNames.js';
import { getWorkspaceContext } from './sectorWorkspaceRuntime.mjs';

export * from '../../supabase/functions/_shared/productionReports/cellNames.js';

/** Texto para a tela: dentro de um setor, só "Corte"; numa visão com todos os setores, "Corte (CS)". */
export const shownCellText = (value) => {
  if (!hasSectorMark(value)) return value;
  return getWorkspaceContext()?.id ? plainCellName(value) : cellNameWithSector(value);
};
