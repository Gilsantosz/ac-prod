import {
  BadgeCheck, BarChart3, CalendarClock, CalendarDays, CheckCircle2, ClipboardList,
  Boxes, Factory, FileText, Flag, Layers, LineChart, Package, Ruler, Scissors, Settings,
  Shuffle, TreePine, Truck, Drill, UsersRound, Target, Warehouse, Building2,
  Clock3, CalendarRange, CalendarX2, FileBadge, FileSpreadsheet, GitBranch,
  CircleDollarSign, Scale, Pencil, Trash2, Umbrella, DoorOpen, TriangleRight, MoveHorizontal, RectangleHorizontal,
  LayoutDashboard, Gauge, ShieldCheck, RotateCcw, BellRing, ShieldAlert, Trophy, Activity, ClipboardCheck, Lock,
  AlertTriangle, ScanLine, Search, Radar, History,
} from 'lucide-react';

const tones = {
  blue: 'bg-blue-100 text-blue-700 dark:bg-blue-950 dark:text-blue-300',
  amber: 'bg-amber-100 text-amber-700 dark:bg-amber-950 dark:text-amber-300',
  orange: 'bg-orange-100 text-orange-700 dark:bg-orange-950 dark:text-orange-300',
  rose: 'bg-rose-100 text-rose-700 dark:bg-rose-950 dark:text-rose-300',
  cyan: 'bg-cyan-100 text-cyan-700 dark:bg-cyan-950 dark:text-cyan-300',
  green: 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300',
  slate: 'bg-slate-200 text-slate-600 dark:bg-slate-800 dark:text-slate-300',
};
const visual = (key, Icon, tone = 'blue') => ({ key, Icon, tone: tones[tone] });
const cellRules = [
  [/bordo|borda|coladeira/, visual('edge', Ruler, 'amber')],
  [/capas/, visual('covers', Layers, 'orange')],
  [/corte|seccionad|serra/, visual('cut', Scissors, 'rose')],
  [/embal|pack/, visual('packaging', Package, 'amber')],
  [/exped|logistic|shipping/, visual('shipping', Truck)],
  [/furac|furo|drill/, visual('drilling', Drill, 'cyan')],
  [/marcen|joinery/, visual('joinery', TreePine, 'green')],
  [/montag/, visual('assembly', Boxes, 'cyan')],
  [/separ/, visual('separation', Shuffle, 'orange')],
  [/usin|cnc/, visual('machining', Settings, 'slate')],
  [/almox|estoque|armazem|warehouse/, visual('warehouse', Warehouse, 'amber')],
  [/\badm\b|administrativ|escritorio/, visual('administration', Building2, 'slate')],
  [/qualidade|quality/, visual('quality', BadgeCheck, 'green')],
];
const peopleKinds = {
  employee: visual('people', UsersRound),
  employment: visual('employment', FileBadge),
  allocation: visual('allocation', Factory),
  schedule: visual('schedule', Clock3),
  vacation_period: visual('vacation_period', CalendarRange, 'amber'),
  vacation: visual('vacation_plan', CalendarDays, 'amber'),
  absence: visual('absence', CalendarX2, 'rose'),
  capacity_model: visual('capacity_model', Settings, 'slate'),
  scenario: visual('scenario', GitBranch),
  employer: visual('employer', Building2, 'slate'),
  skill: visual('skill', BadgeCheck),
  employee_skill: visual('skill', BadgeCheck),
  working_hours: visual('schedule', Clock3),
  available_hours: visual('availability', CheckCircle2, 'green'),
  vacation_hours: visual('vacation_hours', Umbrella, 'amber'),
  calendar: visual('calendar', CalendarDays),
  source: visual('source', FileSpreadsheet, 'green'),
  capacity: visual('coverage', BarChart3),
  demand: visual('goal', Target),
  motor: visual('forecast', LineChart),
  qualifications: visual('skill', BadgeCheck),
  scenarios: visual('scenario', GitBranch),
  routes: visual('routes', Shuffle, 'orange'),
  costs: visual('costs', CircleDollarSign, 'slate'),
  parameters: visual('parameters', Settings, 'slate'),
  balances: visual('balances', Scale, 'amber'),
  edit: visual('edit', Pencil),
  delete: visual('delete', Trash2, 'rose'),
  registered_people: visual('people', UsersRound),
  outside: visual('people', UsersRound),
  planned_vacations: visual('vacation_plan', CalendarDays, 'amber'),
  requested_vacations: visual('vacation_request', FileText),
  approved_vacations: visual('vacation_approved', CheckCircle2),
  completed_vacations: visual('vacation_completed', Flag),
  pending_validation: visual('validation', ClipboardList, 'orange'),
  coverage: visual('coverage', BarChart3),
  indispensable_skill: visual('skill', BadgeCheck),
  exposed_plan: visual('goal', Target),
  concession_limit: visual('deadline', CalendarClock, 'amber'),
  forecast_actual: visual('forecast', LineChart),
  vacation_status: visual('vacation_status', CalendarDays, 'amber'),
  team_cells: visual('team', Factory),
  vacation_months: visual('calendar', CalendarDays),
};
const productKinds = {
  pieces: visual('pieces', Package, 'blue'),
  special: visual('special', BadgeCheck, 'green'),
  pending: visual('pending', ClipboardList, 'orange'),
  review: visual('review', Flag, 'rose'),
  special_box: visual('special_box', Package, 'orange'),
  standard_packaging: visual('standard_packaging', Package, 'blue'),
  tamburato: visual('tamburato', Layers, 'green'),
  sorrento: visual('sorrento', DoorOpen, 'blue'),
  pivotante: visual('pivotante', DoorOpen, 'orange'),
  mao_francesa: visual('mao_francesa', TriangleRight, 'amber'),
  borda_curva: visual('borda_curva', RotateCcw, 'amber'),
  gallardo: visual('gallardo', Layers, 'cyan'),
  maranello: visual('maranello', DoorOpen, 'rose'),
  regua: visual('regua', Ruler, 'amber'),
  paileo: visual('paileo', Layers, 'slate'),
  painel_edi: visual('painel_edi', Layers, 'blue'),
  mao_amiga: visual('mao_amiga', MoveHorizontal, 'cyan'),
  filete_miranda: visual('filete_miranda', RectangleHorizontal, 'amber'),
  large: visual('large', Ruler, 'blue'),
  painel_grande: visual('large', Ruler, 'blue'),
  dimensao_especial: visual('large', Ruler, 'blue'),
  joinery: visual('joinery', TreePine, 'green'),
};
// Gestão (Central do Turno, atalhos e alertas): mesmos ícones do menu, em selo colorido.
const managementKinds = {
  center: visual('center', Radar),
  dashboards: visual('dashboards', LayoutDashboard),
  daily: visual('daily', ClipboardList),
  oee: visual('oee', Gauge, 'cyan'),
  lots: visual('lots', Factory),
  integrity: visual('integrity', ShieldCheck, 'green'),
  replacements: visual('replacements', RotateCcw, 'orange'),
  alerts: visual('alerts', BellRing, 'rose'),
  quality: visual('quality', ShieldAlert, 'green'),
  coverage: visual('coverage', UsersRound),
  ranking: visual('ranking', Trophy, 'amber'),
  goal: visual('goal', Target),
  bottleneck: visual('bottleneck', Activity, 'rose'),
  nonconformity: visual('nonconformity', ClipboardCheck, 'rose'),
  health: visual('health', ShieldCheck, 'slate'),
  downtime: visual('downtime', Clock3, 'amber'),
  collection: visual('collection', ScanLine, 'cyan'),
  blocked: visual('blocked', Lock, 'rose'),
  targets: visual('targets', Target, 'orange'),
  analysis: visual('analysis', AlertTriangle, 'amber'),
  deadline: visual('deadline', CalendarClock, 'amber'),
  pieces: visual('pieces', Package),
  customers: visual('customers', UsersRound, 'slate'),
  separation: visual('separation', Shuffle, 'orange'),
  consultation: visual('consultation', Search),
  history: visual('history', History, 'slate'),
  done: visual('done', CheckCircle2, 'green'),
};
const normalize = name => String(name || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

// One identity resolver for the validated industrial symbols and people themes.
// New names inherit a matching semantic family; unknown names keep a category fallback.
export function getVisualIdentity({ name, kind, category = 'people' } = {}) {
  if (category === 'product') return productKinds[kind] || visual('piece', Layers);
  if (category === 'management') return managementKinds[kind] || managementKinds.analysis;
  if (peopleKinds[kind]) return peopleKinds[kind];
  const text = normalize(name);
  if (category === 'cell') return cellRules.find(([rule]) => rule.test(text))?.[1] || visual('cell', Factory);
  if (/competenc|habilit|substitu/.test(text)) return peopleKinds.indispensable_skill;
  if (/jornada|horas escalad/.test(text)) return peopleKinds.schedule;
  if (/vinculo|contrato/.test(text)) return peopleKinds.employment;
  if (/alocac|lotac/.test(text)) return peopleKinds.allocation;
  if (/ausencia|afastamento/.test(text)) return peopleKinds.absence;
  if (/base.*completa|planilha|importad/.test(text)) return peopleKinds.source;
  if (/prazo|limite|concessiv/.test(text)) return peopleKinds.concession_limit;
  if (/meta|tarefa|pcp/.test(text)) return peopleKinds.exposed_plan;
  if (/previs|realiz/.test(text)) return peopleKinds.forecast_actual;
  if (/cobertura|capacidade|turno/.test(text)) return peopleKinds.coverage;
  if (/ferias.*conclu|conclu.*ferias/.test(text)) return peopleKinds.completed_vacations;
  if (/aprovad|em gozo/.test(text)) return peopleKinds.approved_vacations;
  if (/solicit|analise/.test(text)) return peopleKinds.requested_vacations;
  if (/valid|referenc|pendenc/.test(text)) return peopleKinds.pending_validation;
  if (/ferias|calendario|planejad/.test(text)) return peopleKinds.planned_vacations;
  return peopleKinds.registered_people;
}
