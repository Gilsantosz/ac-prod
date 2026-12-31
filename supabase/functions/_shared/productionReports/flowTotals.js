// Total de peças do setor = o que saiu da última etapa do fluxo.
//
// Separação, montagem e embalagem são etapas em sequência: a mesma peça passa por todas.
// Somar as etapas contaria a mesma peça várias vezes (1.500 peças virariam 4.500). Cada etapa
// continua com o próprio número e a própria meta; só o total por unidade usa a última.
//
// Vale para peças. Chapas (Corte), metros (Bordo), capas e volumes têm uma etapa só e não mudam.
// Sem nenhuma célula conhecida do fluxo não há sequência a respeitar: a soma continua.
import { normalizeRuleText } from './productionUnitRules.js';

const PIECES = 'pieces';
const OUTSIDE = 99;
// Ordem da peça na fábrica. A montagem de módulo fica entre a separação e a embalagem.
const FLOW = [
  ['corte', 'cut'], ['bordo', 'borda', 'coladeira', 'edge'], ['furacao', 'furadeira', 'drill'], ['usinagem', 'usinagem cnc', 'cnc'],
  ['marcenaria', 'joinery'], ['separacao', 'separation'], ['embalagem', 'packaging'],
];
const plain = value => normalizeRuleText(value).replace(/\s+/g, ' ');
const BETWEEN_SEPARATION_AND_PACKAGING = FLOW.length - 1.5;

/** Posição da célula no fluxo; 99 quando ela não é uma etapa conhecida. "Embalagem 2" é embalagem:
 * células da mesma etapa trabalham em paralelo e somam entre si. */
export function flowStageRank(cell) {
  const name = plain(cell);
  const index = FLOW.findIndex(names => names.some(alias => name === alias || name.startsWith(`${alias} `)));
  if (index >= 0) return index;
  return /^montagem\b/.test(name) ? BETWEEN_SEPARATION_AND_PACKAGING : OUTSIDE;
}

/**
 * Última etapa em peças do recorte. `rows` são linhas com `cell` e `metric_unit`; `stageCells` são
 * células que têm meta em peças mesmo sem linha no recorte, para a etapa final continuar a mesma no
 * dia ou no turno em que ela não produziu. Null quando nenhuma célula é etapa conhecida do fluxo.
 */
export function finalPiecesStage(rows = [], stageCells = []) {
  const measured = new Map();
  for (const row of rows) if (row?.metric_unit === PIECES && row.cell) measured.set(plain(row.cell), String(row.cell).trim());
  const known = new Map([...stageCells.map(name => [plain(name), String(name).trim()]), ...measured]);
  const last = Math.max(-1, ...[...known.keys()].map(flowStageRank).filter(rank => rank < OUTSIDE));
  if (last < 0) return null;
  const final = new Map([...known].filter(([name]) => flowStageRank(name) === last));
  const cells = [...final.values()].sort((a, b) => a.localeCompare(b, 'pt-BR'));
  return { cells, label: cells.join(' + '), has: cell => final.has(plain(cell)),
    leavesOut: [...measured.keys()].some(name => !final.has(name)) };
}

/** A linha entra no total da unidade? Só peças de etapas anteriores ficam de fora. */
export const countsInUnitTotal = (row, stage) => !stage || row?.metric_unit !== PIECES || stage.has(row.cell);

/** "peças · última etapa: Embalagem" quando o total deixa etapas de fora; senão, só a unidade. */
export const unitTotalLabel = (row, unitLabel = row?.unitLabel) => row?.totalStage ? `${unitLabel} · última etapa: ${row.totalStage}` : unitLabel;

export const flowTotalNote = stage => stage
  ? `Total de peças: só a última etapa (${stage}). A mesma peça passa por todas as etapas; somá-las contaria a peça mais de uma vez.` : '';
