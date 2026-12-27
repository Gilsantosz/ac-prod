import { useState, useEffect, useCallback, useRef } from 'react';
import { base44 } from '@/lib/localDb';
import { toast } from 'sonner';
import { buildPanelGrid, gridById, normalizePanelGrid } from '@/lib/dashboardPanelLayout';

const OLD_CHARTS = ['hourly', 'cellChart', 'shiftChart'];
const DEFAULT_HALF_PANELS = ['hourly', 'cellChart', 'shiftChart', 'weeklyTrend', 'productionMix'];
const DEFAULT_OPTIONS = {};

const isPlainObject = value => Boolean(value) && typeof value === 'object' && !Array.isArray(value);
const validTimestamp = value => typeof value === 'string' && Number.isFinite(Date.parse(value)) ? value : null;

/**
 * A trava e o padrão salvo andam junto com a organização no mesmo campo do
 * perfil (jsonb), então Painel e Central têm cada um a sua trava.
 * `standard` é uma cópia da organização (sem trava) que pode ser restaurada.
 */
export function mergeDashboardLayout(saved, defaultIds, options = DEFAULT_OPTIONS) {
  const source = isPlainObject(saved) ? saved : {};
  // Uma nova arrumação da tela (layoutVersion) começa do novo padrão para todos: os painéis
  // antigos deixaram de existir. A trava continua ligada e o novo padrão vira o "padrão salvo".
  const version = Number(options.layoutVersion) || 0;
  const outdated = version > 0 && saved != null && !(Number(source.layoutVersion) >= version);
  const merged = { ...mergeLayoutArrangement(outdated ? null : saved, defaultIds, options), ...(version ? { layoutVersion: version } : {}) };
  const standard = outdated
    ? (source.locked === true ? { ...arrangementOf(merged), savedAt: null } : null)
    : isPlainObject(source.standard) && Array.isArray(source.standard.order)
      ? { ...mergeLayoutArrangement(source.standard, defaultIds, options), ...(version ? { layoutVersion: version } : {}), savedAt: validTimestamp(source.standard.savedAt) }
      : null;
  return { ...merged, ...(source.locked === true ? { locked: true } : {}), ...(standard ? { standard } : {}) };
}

/** Geometria que a tela realmente desenha, para comparar layouts gravados de formas diferentes. */
export function sameDashboardArrangement(a, b, options = DEFAULT_OPTIONS) {
  if (!a || !b) return false;
  const visible = layout => layout.order.filter(id => !layout.hidden.includes(id));
  const [first, second] = [visible(a), visible(b)];
  if (first.join('|') !== second.join('|')) return false;
  if (first.some(id => (a.sizes[id] === 'half') !== (b.sizes[id] === 'half'))) return false;
  const gridA = gridById(buildPanelGrid(first, a.sizes, a.grid, false, options));
  const gridB = gridById(buildPanelGrid(second, b.sizes, b.grid, false, options));
  return first.every(id => ['x', 'y', 'w', 'h'].every(key => gridA[id]?.[key] === gridB[id]?.[key]));
}

const arrangementOf = ({ locked: _locked, standard: _standard, ...arrangement }) => arrangement;

function mergeLayoutArrangement(saved, defaultIds, options = DEFAULT_OPTIONS) {
  const source = Array.isArray(saved) ? { order: saved } : saved && typeof saved === 'object' ? saved : {};
  const expand = (ids) => (Array.isArray(ids) ? ids : []).flatMap((id) => id === 'charts' ? OLD_CHARTS : [id]);
  let order = [...new Set([...expand(source.order), ...defaultIds])].filter((id) => defaultIds.includes(id));
  let hidden = [...new Set(expand(saved == null ? options.defaultHidden : source.hidden))].filter((id) => defaultIds.includes(id));
  let sizes = Object.fromEntries(defaultIds.map((id) => [id,
    ['full', 'half'].includes(source.sizes?.[id]) ? source.sizes[id]
      : (OLD_CHARTS.includes(id) && ['full', 'half'].includes(source.sizes?.charts)) ? source.sizes.charts
      : (options.defaultHalfPanels || DEFAULT_HALF_PANELS).includes(id) ? 'half' : 'full']));
  let grid = normalizePanelGrid(source.grid ?? (saved == null ? options.initialGrid : undefined), defaultIds);
  // Painéis novos de uma versão de preset entram no topo de layouts já salvos,
  // empurrando a grade existente para baixo; depois disso a pessoa move à vontade.
  const knownIds = new Set(expand(source.order));
  const inserted = saved == null ? [] : (options.insertedPanels || []).filter(panel => defaultIds.includes(panel.id)
    && !knownIds.has(panel.id) && !(Number(source.gridPresetVersion) >= panel.version));
  const withoutInserted = ids => ids.filter(id => !inserted.some(panel => panel.id === id));
  if (options.presetVersion >= 2 && saved != null && !(Number(source.gridPresetVersion) >= 2)) {
    const legacyOrder = !expand(source.order).filter(id => defaultIds.includes(id)).length && options.legacyOrder ? options.legacyOrder : withoutInserted(order);
    const visible = legacyOrder.filter(id => !hidden.includes(id));
    const legacySizes = Object.fromEntries(defaultIds.map(id => [id,
      ['full', 'half'].includes(source.sizes?.[id]) ? source.sizes[id]
        : OLD_CHARTS.includes(id) && ['full', 'half'].includes(source.sizes?.charts) ? source.sizes.charts
        : DEFAULT_HALF_PANELS.includes(id) ? 'half' : 'full']));
    const expected = gridById(buildPanelGrid(visible, legacySizes));
    const storedIds = Object.keys(grid);
    const generated = !storedIds.length || storedIds.length === visible.length && visible.every(id =>
      ['x', 'y', 'w', 'h'].every(key => grid[id]?.[key] === expected[id]?.[key]));
    if (generated) {
      // A complete generated default can adopt the new five-panel preset.
      // Otherwise only its generated geometry changes; user choices survive.
      const completeDefault = options.legacyOrder && !hidden.length
        && legacyOrder.join('|') === options.legacyOrder.join('|')
        && defaultIds.every(id => legacySizes[id] === (DEFAULT_HALF_PANELS.includes(id) ? 'half' : 'full'));
      if (completeDefault) {
        order = [...defaultIds];
        hidden = [...(options.defaultHidden || [])];
        sizes = Object.fromEntries(defaultIds.map(id => [id, (options.defaultHalfPanels || DEFAULT_HALF_PANELS).includes(id) ? 'half' : 'full']));
      } else sizes = legacySizes;
      grid = gridById(buildPanelGrid(order.filter(id => !hidden.includes(id)), sizes, {}, false, options));
    }
  }
  const baseOrder = withoutInserted(order);
  const previous = options.previousPreset;
  if (previous && Number(source.gridPresetVersion) === 2
    && baseOrder.join('|') === previous.order.join('|')
    && hidden.length === previous.defaultHidden.length && previous.defaultHidden.every(id => hidden.includes(id))
    && defaultIds.every(id => sizes[id] === (previous.defaultHalfPanels.includes(id) ? 'half' : 'full'))) {
    const visible = order.filter(id => !hidden.includes(id));
    const expected = gridById(buildPanelGrid(visible, sizes, {}, false, previous));
    const storedIds = Object.keys(grid);
    const isDefaultGrid = !storedIds.length || storedIds.length === visible.length
      && visible.every(id => ['x', 'y', 'w', 'h'].every(key => grid[id]?.[key] === expected[id]?.[key]));
    if (isDefaultGrid) return mergeLayoutArrangement(null, defaultIds, options);
  }
  for (const panel of [...inserted].reverse()) {
    if (order[0] === panel.id && grid[panel.id]?.y === 0 && grid[panel.id]?.x === 0) continue;
    const height = panel.h ?? 8;
    const rest = Object.fromEntries(Object.entries(grid).filter(([id]) => id !== panel.id));
    grid = { [panel.id]: { x: 0, y: 0, w: 12, h: height },
      ...Object.fromEntries(Object.entries(rest).map(([id, item]) => [id, { ...item, y: item.y + height }])) };
    order = [panel.id, ...order.filter(id => id !== panel.id)];
    hidden = hidden.filter(id => id !== panel.id);
    sizes = { ...sizes, [panel.id]: 'full' };
  }
  return { order, hidden, sizes, grid,
    ...(options.presetVersion ? { gridPresetVersion: Math.max(options.presetVersion, Number(source.gridPresetVersion) || 0) } : {}) };
}

export function useDashboardLayout(defaultIds, options = DEFAULT_OPTIONS) {
  const profileField = options.profileField || 'dashboard_layout';
  const [layout, setLayout] = useState(() => mergeDashboardLayout(null, defaultIds, options));
  const [saving, setSaving] = useState(false);
  const [ready, setReady] = useState(false);
  const current = useRef(layout);
  const saved = useRef(layout);
  const pending = useRef(null);
  const message = useRef(null);
  const running = useRef(false);
  const mounted = useRef(true);
  useEffect(() => {
    let active = true;
    mounted.current = true;
    setReady(false);
    base44.auth.me().then((user) => {
      if (!active) return;
      current.current = saved.current = mergeDashboardLayout(user?.[profileField], defaultIds, options);
      setLayout(current.current);
      setReady(true);
    }).catch(() => { if (active) toast.error('Não foi possível carregar sua organização. Recarregue a página para editar o layout.'); });
    return () => { active = false; mounted.current = false; };
  }, [defaultIds, options, profileField]);

  // Serialize writes; rapid edits coalesce, preventing an older response overwriting the newest layout.
  const persist = useCallback(async () => {
    if (running.current) return;
    running.current = true;
    setSaving(true);
    let succeeded = false;
    while (pending.current) {
      const next = pending.current;
      pending.current = null;
      try {
        await base44.auth.updateMe({ [profileField]: next });
        saved.current = next;
        succeeded = true;
      } catch {
        succeeded = false;
        if (!pending.current && mounted.current) { current.current = saved.current; setLayout(saved.current); }
        toast.error('Não foi possível salvar a organização. Tente novamente.');
      }
    }
    running.current = false;
    if (mounted.current) setSaving(false);
    const success = message.current || 'Organização salva no seu perfil.';
    message.current = null;
    if (succeeded) toast.success(success);
  }, [profileField]);
  // Com a trava ligada, nada além de destravar altera a organização.
  const change = useCallback((update, { unlocking = false, success = null } = {}) => {
    if (!ready || (current.current.locked && !unlocking)) return;
    const next = mergeDashboardLayout(update(current.current), defaultIds, options);
    current.current = next;
    setLayout(next);
    pending.current = next;
    message.current = success;
    void persist();
  }, [ready, defaultIds, options, persist]);
  const snapshot = layout => ({ ...arrangementOf(layout), savedAt: new Date().toISOString() });
  const setLocked = useCallback((locked) => change((prev) => locked
    ? { ...prev, locked: true, standard: snapshot(prev) }
    : { ...prev, locked: false }, {
    unlocking: true,
    success: locked ? 'Layout travado e salvo como padrão.' : 'Layout destravado. Você pode reorganizar os painéis.',
  }), [change]);
  const saveStandard = useCallback(() => change((prev) => ({ ...prev, standard: snapshot(prev) }),
    { success: 'Layout atual salvo como padrão.' }), [change]);
  const restoreStandard = useCallback(() => change((prev) => prev.standard
    ? { ...arrangementOf(prev.standard), standard: prev.standard }
    : prev, { success: 'Layout padrão restaurado.' }), [change]);
  const reorder = useCallback((visible) => change((prev) => {
    const ids = new Set(visible); let index = 0;
    return { ...prev, order: prev.order.map((id) => ids.has(id) ? visible[index++] : id),
      grid: { ...prev.grid, ...gridById(buildPanelGrid(visible, prev.sizes, prev.grid, true, options)) } };
  }), [change]);
  const toggleHidden = useCallback((id) => change((prev) => ({ ...prev,
    hidden: prev.hidden.includes(id) ? prev.hidden.filter((value) => value !== id) : [...prev.hidden, id] })), [change]);
  const toggleSize = useCallback((id) => change((prev) => {
    const sizes = { ...prev.sizes, [id]: prev.sizes[id] === 'half' ? 'full' : 'half' };
    const visible = prev.order.filter(value => !prev.hidden.includes(value));
    const currentGrid = gridById(buildPanelGrid(visible, prev.sizes, prev.grid, false, options));
    currentGrid[id] = { ...currentGrid[id], w: sizes[id] === 'half' ? options.normalWidth || 6 : 12 };
    return { ...prev, sizes, grid: { ...prev.grid, ...gridById(buildPanelGrid(visible, sizes, currentGrid, true, options)) } };
  }), [change]);
  const commitGrid = useCallback((items) => change((prev) => {
    const sanitized = normalizePanelGrid(gridById(items), prev.order.filter(id => !prev.hidden.includes(id)));
    const visible = Object.keys(sanitized).sort((a, b) => sanitized[a].y - sanitized[b].y || sanitized[a].x - sanitized[b].x);
    const grid = gridById(buildPanelGrid(visible, prev.sizes, sanitized, false, options));
    const visibleIds = new Set(visible); let index = 0;
    return { ...prev, grid: { ...prev.grid, ...grid },
      order: prev.order.map(id => visibleIds.has(id) ? visible[index++] : id),
      sizes: { ...prev.sizes, ...Object.fromEntries(visible.map(id => [id, grid[id].w <= 6 ? 'half' : 'full'])) } };
  }), [change]);
  const resetSize = useCallback((id) => change((prev) => {
    const grid = { ...prev.grid }; delete grid[id];
    const visible = prev.order.filter(value => !prev.hidden.includes(value));
    return { ...prev, grid: { ...grid, ...gridById(buildPanelGrid(visible, prev.sizes, grid, true, options)) } };
  }), [change]);
  const configure = useCallback((configuration) => change((prev) => {
    const next = mergeDashboardLayout({ ...prev, ...configuration, grid: prev.grid }, defaultIds, options);
    const previousVisible = prev.order.filter(id => !prev.hidden.includes(id));
    const visible = next.order.filter(id => !next.hidden.includes(id));
    if (configuration.resetGrid === true) return { ...next, grid: gridById(buildPanelGrid(visible, next.sizes, {}, false, options)) };
    const resized = next.order.filter(id => next.sizes[id] !== prev.sizes[id]);
    const reordered = previousVisible.filter(id => visible.includes(id)).join('|')
      !== visible.filter(id => previousVisible.includes(id)).join('|');
    const currentGrid = { ...prev.grid, ...gridById(buildPanelGrid(previousVisible, prev.sizes, prev.grid, false, options)) };
    for (const id of resized) {
      const previous = currentGrid[id] || gridById(buildPanelGrid([id], prev.sizes, prev.grid, false, options))[id];
      currentGrid[id] = { ...previous, w: next.sizes[id] === 'half' ? options.normalWidth || 6 : 12 };
    }
    return { ...next, grid: { ...currentGrid,
      ...gridById(buildPanelGrid(visible, next.sizes, currentGrid, reordered || resized.some(id => visible.includes(id)), options)) } };
  }), [change, defaultIds, options]);
  const locked = layout.locked === true;
  const standard = layout.standard || null;
  const modified = !standard || !sameDashboardArrangement(layout, standard, options);
  return { order: layout.order.filter((id) => !layout.hidden.includes(id)), hidden: layout.hidden,
    configuration: layout, configure,
    sizes: layout.sizes, grid: layout.grid, reorder, toggleHidden, toggleSize, commitGrid, resetSize, saving, ready,
    locked, standard, modified, setLocked, saveStandard, restoreStandard };
}
