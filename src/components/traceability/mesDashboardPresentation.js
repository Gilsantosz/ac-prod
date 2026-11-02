const dayFormatter = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit',
});

export function mesDashboardPeriod(value = '7d', now = new Date()) {
  if (value === 'all') return null;
  const days = value === '14d' ? 14 : 1;
  const last = dayFormatter.format(now);
  const start = new Date(`${last}T12:00:00Z`);
  start.setUTCDate(start.getUTCDate() - (value === '7d' ? 6 : days - 1));
  const end = new Date(`${last}T12:00:00Z`);
  end.setUTCDate(end.getUTCDate() + 1);
  return {
    firstDay: start.toISOString().slice(0, 10), lastDay: last,
    from: `${start.toISOString().slice(0, 10)}T00:00:00-03:00`,
    until: `${end.toISOString().slice(0, 10)}T00:00:00-03:00`,
    days: value === '7d' ? 7 : days,
  };
}

// The complete server summary retains daily groups for the last 15 days.
// Only windows of up to 14 days are offered; older, undated groups belong
// exclusively to the unbounded view. Never derive totals from a row page.
export function summaryInMesPeriod(groups, period) {
  if (!period) return groups;
  return groups.filter(group => {
    const date = new Date(group.triggered_at || group.created_at || group.date);
    if (Number.isNaN(date.getTime())) return false;
    const day = dayFormatter.format(date);
    return day >= period.firstDay && day <= period.lastDay;
  });
}

export function mesAlertResponsible(alert) {
  return alert?.metadata?.responsible_name || '';
}

export function mesLatestSlice(alerts, page, pageSize) {
  const start = (page * pageSize) % 40;
  return alerts.slice(start, start + pageSize);
}
