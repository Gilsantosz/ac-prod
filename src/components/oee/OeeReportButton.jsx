import { useMemo } from 'react';
import ExportReportMenu from '@/components/reports/ExportReportMenu';
import { exportOeeReport } from '@/lib/exportOeeReport';
import { createOeeReportDefinition } from '@/lib/reports/oeeReportDefinition';
import { buildReportFilename } from '@/lib/reports/reportDataUtils';

export default function OeeReportButton({ model, occurrences, meta, filters, period, generatedBy = '', disabled }) {
  const overall = model?.overall, byCell = useMemo(() => model?.cells || [], [model]);
  const report = useMemo(() => createOeeReportDefinition({ overall, byCell, occurrences, filters, period, generatedBy }), [byCell, filters, generatedBy, occurrences, overall, period]);
  const formatExporters = useMemo(() => ({
    pdf: (definition) => exportOeeReport(
      { overall, byCell, stopsByReason: model?.stopsByReason, groups: model?.groups, methodology: model?.methodology, meta },
      buildReportFilename(definition, 'pdf'),
    ),
  }), [byCell, meta, model, overall]);

  return <ExportReportMenu report={report} disabled={disabled || !overall || !byCell.length} formatExporters={formatExporters} />;
}
