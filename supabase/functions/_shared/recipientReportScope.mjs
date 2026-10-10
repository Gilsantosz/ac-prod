export function personalReportSchedule(schedule,recipient) {
 if (!recipient.profile_id) return schedule;
 let cells=[...new Set(recipient.cells || [])];
 for (const filter of [schedule.cell_filter,schedule.filter_snapshot?.cells]) {
  if (filter?.length) cells=cells.filter(cell=>filter.includes(cell));
 }
 if (!cells.length) throw new Error('REPORT_RECIPIENT_CELL_DENIED');
 return {...schedule,cell_filter:cells,filter_snapshot:{...schedule.filter_snapshot,cells}};
}
