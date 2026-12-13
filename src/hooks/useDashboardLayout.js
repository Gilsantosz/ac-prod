import { useState, useEffect, useCallback, useRef } from 'react';
import { base44 } from '@/lib/localDb';
import { toast } from 'sonner';
import { buildPanelGrid, gridById, normalizePanelGrid } from '@/lib/dashboardPanelLayout';

const OLD_CHARTS = ['hourly', 'cellChart', 'shiftChart'];
const DEFAULT_HALF_PANELS = ['hourly', 'cellChart', 'shiftChart', 'weeklyTrend', 'productionMix'];
const DEFAULT_OPTIONS = {};

export function mergeDashboardLayout(saved, defaultIds, options = DEFAULT_OPTIONS) {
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
    if (isDefaultGrid) return mergeDashboardLayout(null, defaultIds, options);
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
    if (succeeded) toast.success('Organização salva no seu perfil.');
  }, [profileField]);
  const change = useCallback((update) => {
    if (!ready) return;
    const next = mergeDashboardLayout(update(current.current), defaultIds, options);
    current.current = next;
    setLayout(next);
    pending.current = next;
    void persist();
  }, [ready, defaultIds, options, persist]);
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
  return { order: layout.order.filter((id) => !layout.hidden.includes(id)), hidden: layout.hidden,
    configuration: layout, configure,
    sizes: layout.sizes, grid: layout.grid, reorder, toggleHidden, toggleSize, commitGrid, resetSize, saving, ready };
}
