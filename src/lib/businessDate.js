// Data de negócio (calendário da fábrica, America/Sao_Paulo) no formato YYYY-MM-DD.
// date.toISOString().slice(0, 10) devolve a data em UTC: das 21h à meia-noite
// ela já é o dia seguinte no Brasil.
const formatter = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit',
});

export function businessDate(date = new Date()) {
  return formatter.format(date);
}

export function businessMonthStart(date = new Date()) {
  return `${businessDate(date).slice(0, 8)}01`;
}
