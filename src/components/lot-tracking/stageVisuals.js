import { Boxes, Disc, Drill, Factory, Hammer, Layers3, Package, Wrench } from 'lucide-react';

/** Ícone e cores de cada etapa do roteiro: [ícone, cor da barra, cor do texto]. */
export const stageVisuals = {
  cut: [Disc, 'bg-emerald-500', 'text-emerald-600 dark:text-emerald-400'],
  edge: [Layers3, 'bg-sky-500', 'text-sky-600 dark:text-sky-400'],
  drill: [Drill, 'bg-cyan-500', 'text-cyan-600 dark:text-cyan-400'],
  cnc: [Factory, 'bg-violet-500', 'text-violet-600 dark:text-violet-400'],
  joinery: [Hammer, 'bg-amber-500', 'text-amber-600 dark:text-amber-400'],
  separation: [Boxes, 'bg-orange-500', 'text-orange-600 dark:text-orange-400'],
  packaging: [Package, 'bg-fuchsia-500', 'text-fuchsia-600 dark:text-fuchsia-400'],
};
export const fallbackStageVisual = [Wrench, 'bg-primary', 'text-primary'];
export const stageVisual = code => stageVisuals[code] || fallbackStageVisual;
