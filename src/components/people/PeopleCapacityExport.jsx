import { useCallback } from "react";
import ExportReportMenu from "@/components/reports/ExportReportMenu";
import { createPeopleCapacityReport } from "@/lib/peopleCapacityReport";

export default function PeopleCapacityExport({ workspace, filters, className }) {
  const data = workspace.data;
  const canExport = Boolean(data?.permissions?.view_capacity && data.capacity);
  // Preparing every report row belongs to the explicit export action. It must
  // not run while opening a tab, paging a table or closing another dialog.
  const getReport = useCallback(() => createPeopleCapacityReport(data, {
    from: filters.from, to: filters.to, cell: filters.cell, cells: filters.cells,
    shift: filters.shift, shifts: filters.shifts,
    generatedBy: workspace.user?.name || "",
  }), [data, filters.from, filters.to, filters.cell, filters.cells, filters.shift, filters.shifts, workspace.user?.name]);
  return (
    <ExportReportMenu
      getReport={canExport ? getReport : undefined}
      formats={["pdf", "xlsx", "csv"]}
      className={className}
      disabled={!canExport || workspace.isFetching}
    />
  );
}

