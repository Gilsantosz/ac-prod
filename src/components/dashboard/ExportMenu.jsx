import { useMemo } from 'react';
import { format } from 'date-fns';
import { useAuth } from '@/lib/AuthContext';
import { getDashboardWeekPeriod, resolveDashboardPeriod } from '@/lib/dashboardPeriod';
import { createProductionAnalysisReport } from '@/lib/reports/productionAnalysisReport';
import { filterProductionUnit } from '@/lib/productionSelection';
import ExportReportMenu from '@/components/reports/ExportReportMenu';

function describePeriod({ from, to }) {
  const display = (date) => format(new Date(`${date}T12:00:00`), 'dd/MM/yyyy');
  return from === to ? display(to) : `${display(from)} a ${display(to)}`;
}

export default function ExportMenu({ entries, allEntries, filters, goalContext }) {
  const { user } = useAuth();
  const selected = useMemo(() => resolveDashboardPeriod(filters), [filters]);
  const annualMode = selected.mode === 'year';
  const period = useMemo(() => selected.valid ? { from: selected.from, to: selected.to }
    : null, [selected]);
  const weeklyPeriod = useMemo(() => selected.valid && selected.mode === 'day'
    ? getDashboardWeekPeriod(filters.date) : null, [selected.valid, selected.mode, filters.date]);
  const weeklyEntries = useMemo(() => !weeklyPeriod ? [] : filterProductionUnit(
    allEntries.filter((entry) => entry.date >= weeklyPeriod.from && entry.date <= weeklyPeriod.to
      && (filters.cell === 'all' || entry.cell === filters.cell)
      && (filters.shift === 'all' || entry.shift === filters.shift)),
    filters.metric_unit,
  ), [allEntries, weeklyPeriod, filters.cell, filters.shift, filters.metric_unit]);

  const buildReport = (source, selectedPeriod) => createProductionAnalysisReport({
    generatedAt: new Date().toISOString(), period: selectedPeriod,
    comparisonPeriod: null, entries: goalContext ? allEntries : filterProductionUnit(source, filters.metric_unit),
    goalContext, filters, fetchedRowCount: source.length,
  }, { generatedBy: user?.name || user?.email || '' });
  const report = useMemo(() => period ? buildReport(entries, period) : null, [entries, allEntries, period, filters, goalContext, user?.name, user?.email]);
  const weeklyReport = useMemo(() => weeklyPeriod && goalContext ? buildReport(allEntries, weeklyPeriod) : null,
    [allEntries, weeklyPeriod, goalContext, filters, user?.name, user?.email]);
  const unavailable = !selected.valid || (goalContext && goalContext.status !== 'ready');
  const empty = (value) => !value.metadata.rowCount && !value.metadata.analysis?.goalBuckets?.length;
  const reportGroups = [{
    id: 'selected-period',
    label: annualMode ? `Ano de ${filters.year}` : 'Período selecionado',
    description: period ? describePeriod(period) : 'Período inválido',
    report,
    disabled: Boolean(unavailable) || empty(report),
  }];
  if (weeklyPeriod) {
    reportGroups.push({
      id: 'last-seven-days',
      label: 'Últimos 7 dias',
      description: describePeriod(weeklyPeriod),
      getReport: () => weeklyReport || buildReport(weeklyEntries, weeklyPeriod),
      disabled: Boolean(unavailable) || (weeklyReport ? empty(weeklyReport) : !weeklyEntries.length),
    });
  }
  return <ExportReportMenu reportGroups={reportGroups} />;
}
