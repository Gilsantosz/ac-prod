import { lazy, Suspense } from 'react';
const deferred = loader => {
  const Component = lazy(loader);
  return function DeferredPeopleComponent(props) {
    return <Suspense fallback={<p role="status" className="p-3 text-sm text-muted-foreground">Carregando ferramenta…</p>}><Component {...props} /></Suspense>;
  };
};
export const LazyPeopleRecordEditor = deferred(() => import('./PeopleRecordEditor'));
export const LazyPeopleSchedulePeriodDialog = deferred(() => import('./PeopleSchedulePeriodDialog'));
export const LazyPeopleTransitionDialog = deferred(() => import('./PeopleRecordEditor').then(module => ({ default: module.PeopleTransitionDialog })));
export const LazyPeopleVacationWorkflowEditor = deferred(() => import('./PeopleVacationWorkflowEditor'));
export const LazyPeopleImportDialog = deferred(() => import('./PeopleImportDialog'));
export const LazyPeopleConfiguration = deferred(() => import('./PeopleConfiguration'));
export const LazyPeopleCharts = deferred(() => import('./PeopleCharts'));
export const LazyPeopleIndustrialPlanningPanel = deferred(() => import('./PeopleIndustrialPlanningPanel'));
export const LazyPeopleLsmSourcePanel = deferred(() => import('./PeopleLsmSourcePanel'));
export const LazyPeopleControlVacationEditor = deferred(() => import('./PeopleControlVacationEditor'));
export const LazyPeopleVacationShare = deferred(() => import('./PeopleVacationShare'));
export const LazyPeopleSupervisorEditor = deferred(() => import('./PeopleSupervisorEditor'));
export const LazyPeopleVacationAutoPlanner = deferred(() => import('./PeopleVacationAutoPlanner'));


export const LazyTimecardPanel = deferred(() => import('./timecard/TimecardPanel'));
