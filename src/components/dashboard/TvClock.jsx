import { useEffect, useState } from 'react';
import { REPORT_TIME_ZONE } from '@/lib/reports/reportDataUtils';

const clock = new Intl.DateTimeFormat('pt-BR', { timeZone: REPORT_TIME_ZONE, hour: '2-digit', minute: '2-digit' });
const day = new Intl.DateTimeFormat('pt-BR', { timeZone: REPORT_TIME_ZONE, weekday: 'long', day: '2-digit', month: '2-digit' });

/** Relógio do modo TV, no fuso da fábrica; atualiza a cada 15 s. */
export default function TvClock() {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 15_000);
    return () => clearInterval(timer);
  }, []);
  return <p className="productivity-tv-clock" aria-label={`Agora: ${clock.format(now)}`}>
    <strong>{clock.format(now)}</strong><span>{day.format(now)}</span>
  </p>;
}
