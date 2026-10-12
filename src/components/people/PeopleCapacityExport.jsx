import { useMemo } from "react";
import ExportReportMenu from "@/components/reports/ExportReportMenu";
import { createPeopleCapacityReport } from "@/lib/peopleCapacityReport";

export default function PeopleCapacityExport({ workspace, filters, className }) {
  const data = workspace.data;
  const report = useMemo(
    () =>
      data?.permissions?.view_capacity && data.capacity
        ? createPeopleCapacityReport(data, {
            ...filters,
            generatedBy: workspace.user?.name || "",
          })
        : null,
    [data, filters, workspace.user?.name],
  );
  return (
    <ExportReportMenu
      report={report}
      formats={["pdf", "xlsx", "csv"]}
      className={className}
      disabled={!report || workspace.isFetching}
    />
  );
}
