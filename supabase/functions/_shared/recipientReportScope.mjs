export function personalReportSchedule(schedule,recipient) {
 if (!recipient.profile_id && !recipient.contact_id) return schedule;
 let cells=[...new Set(recipient.cells || [])];
 for (const filter of [schedule.cell_filter,schedule.filter_snapshot?.cells]) {
  if (filter?.length) cells=cells.filter(cell=>filter.includes(cell));
 }
 if (!cells.length) throw new Error('REPORT_RECIPIENT_CELL_DENIED');
 return {...schedule,cell_filter:cells,filter_snapshot:{...schedule.filter_snapshot,cells}};
}

export function canReadRecipientReport(profile,run,deliveries,sectorCells) {
 if (!profile?.active || !deliveries.some(d=>d.profile_id===profile.id)) return false;
 if (!['admin','manager','supervisor'].includes(profile.role) && profile.report_delivery_enabled!==true) return false;
 const cells=run.report_snapshot?.filters?.cells || [];
 if (!cells.length && !run.report_snapshot?.test) return false;
 const allowed=profile.managed_cells?.length?profile.managed_cells:profile.cell?[profile.cell]:null;
 if (profile.role==='operator' && !allowed?.length) return false;
 return cells.every(cell=>sectorCells.includes(cell) && (profile.role==='admin' || !allowed || allowed.includes(cell)));
}
