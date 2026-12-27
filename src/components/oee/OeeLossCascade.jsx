import { Gauge, OctagonPause, Timer, Trash2 } from 'lucide-react';
import { minutes, pct } from './OeeHero';

const ICONS = { availability: OctagonPause, performance: Gauge, quality: Trash2 };
const HINTS = {
  availability: 'Máquina ou célula parada: setup, falta de material, manutenção.',
  performance: 'Rodou mais devagar que a capacidade nominal, com pausas curtas sem registro.',
  quality: 'Tempo gasto em peça que foi reprovada e refeita.',
};

/** Cascata do tempo: do planejado ao tempo que virou peça boa. Cada degrau é uma perda, em minutos. */
export default function OeeLossCascade({ overall }) {
  if (!overall.available) return null;
  const planned = overall.plannedMinutes || 1;
  const biggest = [...overall.losses].sort((a, b) => b.minutes - a.minutes)[0];
  // Recuperar metade da maior perda, sem mudar o resto: ganho direto no tempo que vira peça boa.
  const gain = biggest?.minutes > 0 ? biggest.minutes / 2 * (biggest.key === 'availability' ? overall.performance * overall.quality / 10000 : biggest.key === 'performance' ? overall.quality / 100 : 1) / planned * 100 : 0;
  let left = 100;
  return (
    <section className="oee-card" aria-label="Para onde foi o tempo">
      <header><h3>Para onde foi o tempo</h3><p>Do turno planejado ao tempo que virou peça boa.</p></header>
      <ol className="oee-cascade">
        <li data-kind="total"><span className="oee-cascade-label"><Timer className="size-4" aria-hidden="true" />Tempo planejado</span><span className="oee-cascade-track"><i style={{ left: 0, width: '100%' }} /></span><strong>{minutes(planned)}</strong></li>
        {overall.losses.map((loss) => {
          const width = loss.minutes / planned * 100, Icon = ICONS[loss.key]; left -= width;
          return <li key={loss.key} data-kind={loss.key} data-biggest={loss === biggest && loss.minutes > 0}><span className="oee-cascade-label"><Icon className="size-4" aria-hidden="true" />{loss.label}</span>
            <span className="oee-cascade-track"><i style={{ left: `${Math.max(0, left)}%`, width: `${Math.max(loss.minutes > 0 ? 0.6 : 0, width)}%` }} /></span><strong>{loss.minutes > 0.5 ? `− ${minutes(loss.minutes)}` : '0 min'}<small>{pct(width, 1)}</small></strong></li>;
        })}
        <li data-kind="good"><span className="oee-cascade-label"><Timer className="size-4" aria-hidden="true" />Virou peça boa</span><span className="oee-cascade-track"><i style={{ left: 0, width: `${overall.oee}%` }} /></span><strong>{minutes(overall.idealGoodMinutes)}<small>{pct(overall.oee, 1)}</small></strong></li>
      </ol>
      {gain > 0.5 && <p className="oee-callout"><strong>Comece por {biggest.label.toLowerCase()}.</strong> {HINTS[biggest.key]} Recuperar metade disso levaria o OEE de {pct(overall.oee)} para {pct(Math.min(100, overall.oee + gain))}.</p>}
    </section>
  );
}
