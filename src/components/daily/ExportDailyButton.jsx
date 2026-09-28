import { useMemo } from 'react';
import ExportReportMenu from '@/components/reports/ExportReportMenu';
import { createGoalSummaryReport } from '@/lib/goalSummaryReport';
export default function ExportDailyButton({ date, period, shift, cell, summary, generatedBy = '', disabled = false }) {
  const report = useMemo(() => createGoalSummaryReport({ date, period, shift, cell, summary, generatedBy }), [date, period, shift, cell, summary, generatedBy]);
  return <ExportReportMenu report={report} formats={['pdf', 'xlsx']} disabled={disabled} />;
}
