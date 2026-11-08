import { sanitizeChatCharts } from '@/lib/ai/chatCharts';

const TONE_CLASS = {
  green: 'bg-emerald-500',
  blue: 'bg-sky-500',
  amber: 'bg-amber-500',
  red: 'bg-rose-500',
  slate: 'bg-slate-400',
};
const number = (value, unit) => `${Number(value).toLocaleString('pt-BR', { maximumFractionDigits: 1 })}${unit === '%' ? '%' : unit ? ` ${unit}` : ''}`;

/** Barras horizontais em CSS: cabem no chat flutuante e no celular, sem biblioteca de gráficos. */
export default function ChatCharts({ charts }) {
  const safe = sanitizeChatCharts(charts);
  if (!safe) return null;
  return (
    <div className="space-y-2">
      {safe.map((chart, chartIndex) => {
        const unit = chart.type === 'progress' ? '%' : chart.unit || '';
        const max = chart.type === 'progress' ? 100 : Math.max(...chart.items.map(item => item.value), 1);
        return (
          <figure key={`${chart.title}-${chartIndex}`} className="rounded-lg border border-border/80 bg-card px-3 py-2.5">
            {chart.title && <figcaption className="mb-2 text-xs font-semibold text-foreground">{chart.title}</figcaption>}
            <ul className="space-y-1.5" aria-label={chart.title || 'Gráfico'}>
              {chart.items.map((item, index) => {
                const width = Math.max(item.value > 0 ? 3 : 0, Math.round((item.value / max) * 100));
                const tone = item.tone || (chart.type === 'progress' ? 'blue' : 'green');
                return (
                  <li key={`${item.label}-${index}`} className="text-[11px] leading-tight">
                    <div className="mb-0.5 flex items-baseline justify-between gap-2">
                      <span className="truncate text-muted-foreground" title={item.label}>{item.label}{item.hint ? <span className="text-muted-foreground/70"> · {item.hint}</span> : null}</span>
                      <span className="shrink-0 font-semibold tabular-nums text-foreground">{number(item.value, unit)}</span>
                    </div>
                    <div className="h-2 w-full overflow-hidden rounded-full bg-secondary" aria-hidden="true">
                      <div className={`h-full rounded-full ${TONE_CLASS[tone]}`} style={{ width: `${width}%` }} />
                    </div>
                  </li>
                );
              })}
            </ul>
          </figure>
        );
      })}
    </div>
  );
}
