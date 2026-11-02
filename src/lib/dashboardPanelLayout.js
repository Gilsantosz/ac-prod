export const DASHBOARD_COLUMNS = 12;
export const PANEL_ROW_HEIGHT = 24;
export const PANEL_GAP = 16;
export const RESIZE_DIRECTIONS = ['n', 'ne', 'e', 'se', 's', 'sw', 'w', 'nw'];

const clamp = (value, min, max) => Math.max(min, Math.min(max, Math.round(value)));
const defaultHeight = id => id === 'generalLotProgress' ? 17 : id === 'productivity' ? 16 : 11;

export function normalizePanelGrid(source, ids) {
  return Object.fromEntries(ids.flatMap(id => {
    const item = source?.[id];
    if (!item || !['x', 'y', 'w', 'h'].every(key => Number.isFinite(item[key]))) return [];
    const w = clamp(item.w, 3, DASHBOARD_COLUMNS);
    return [[id, { x: clamp(item.x, 0, DASHBOARD_COLUMNS - w), y: clamp(item.y, 0, 10000),
      w, h: clamp(item.h, 5, 40) }]];
  }));
}

/** Preserve existing positions; pack new/legacy panels without overlapping them. */
export function buildPanelGrid(ids, sizes = {}, saved = {}, repack = false, options = {}) {
  const valid = normalizePanelGrid(saved, ids);
  const presets = normalizePanelGrid(options.defaultGrid, ids);
  const placed = [];
  const overlaps = item => placed.some(other => item.x < other.x + other.w && item.x + item.w > other.x
    && item.y < other.y + other.h && item.y + item.h > other.y);
  for (const id of ids) {
    const previous = valid[id];
    const preset = presets[id];
    const item = { i: id, x: previous?.x ?? preset?.x ?? 0, y: previous?.y ?? preset?.y ?? 0,
      w: previous?.w ?? (sizes[id] === 'half' ? clamp(options.normalWidth ?? 6, 3, 12) : 12), h: previous?.h ?? preset?.h ?? options.defaultHeight ?? defaultHeight(id),
      minW: 3, minH: 5, maxW: 12, maxH: 40 };
    item.x = Math.min(item.x, DASHBOARD_COLUMNS - item.w);
    if (repack || (!previous && !preset) || overlaps(item)) {
      item.y = 0;
      outer: for (; item.y <= 10040; item.y++) {
        for (item.x = 0; item.x <= DASHBOARD_COLUMNS - item.w; item.x++) {
          if (!overlaps(item)) break outer;
        }
      }
    }
    placed.push(item);
  }
  return placed;
}

export const gridById = layout => Object.fromEntries(layout.map(({ i, x, y, w, h }) => [i, { x, y, w, h }]));

/** Arrow keys move the selected edge, keeping its opposite edge anchored. */
export function resizePanelWithKey(layout, id, direction, key) {
  const item = layout.find(value => value.i === id);
  if (!item) return layout;
  const next = { ...item };
  const dx = key === 'ArrowRight' ? 1 : key === 'ArrowLeft' ? -1 : 0;
  const dy = key === 'ArrowDown' ? 1 : key === 'ArrowUp' ? -1 : 0;
  if (direction.includes('e')) next.w = clamp(item.w + dx, 3, 12 - item.x);
  if (direction.includes('w')) {
    next.x = clamp(item.x + dx, 0, item.x + item.w - 3);
    next.w = item.w + item.x - next.x;
  }
  if (direction.includes('s')) next.h = clamp(item.h + dy, 5, 40);
  if (direction.includes('n')) {
    next.y = clamp(item.y + dy, Math.max(0, item.y + item.h - 40), item.y + item.h - 5);
    next.h = item.h + item.y - next.y;
  }
  return layout.map(value => value.i === id ? next : value);
}
