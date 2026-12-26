import { Link } from 'react-router-dom';
import { CheckCircle2, Info } from 'lucide-react';
import { DismissibleDetails } from '@/components/ui/dismissible-details';
import { WORLD_CLASS } from '@/lib/oeeEngine';

export const FACTORS = [
  { key: 'availability', label: 'Disponibilidade', color: '#4c9dff', radius: 92 },
  { key: 'performance', label: 'Performance', color: '#ffb020', radius: 74 },
  { key: 'quality', label: 'Qualidade', color: '#2ed694', radius: 56 },
];
export const pct = (value, digits = 0) => (value == null ? '—' : `${Number(value).toLocaleString('pt-BR', { minimumFractionDigits: digits, maximumFractionDigits: digits })}%`);
export const minutes = (value) => {
  const total = Math.round(value || 0), hours = Math.floor(total / 60);
  return hours ? `${hours.toLocaleString('pt-BR')} h${total % 60 ? ` ${String(total % 60).padStart(2, '0')}` : ''}` : `${total} min`;
};
export const oeeStatus = (value) => (value == null ? { key: 'none', label: 'Sem base' } : value >= WORLD_CLASS.oee ? { key: 'world', label: 'Classe mundial' }
  : value >= 60 ? { key: 'good', label: 'Bom, com espaço' } : value >= 40 ? { key: 'fair', label: 'Atenção' } : { key: 'low', label: 'Crítico' });

/** Três anéis (disponibilidade, performance, qualidade) com o OEE no centro. O traço claro marca a referência mundial. */
export function OeeRings({ values, size = 220 }) {
  const at = (radius, share) => { const angle = share * 2 * Math.PI - Math.PI / 2; return [110 + radius * Math.cos(angle), 110 + radius * Math.sin(angle)]; };
  return (
    <svg viewBox="0 0 220 220" width={size} height={size} className="oee-rings" role="img"
      aria-label={`OEE ${pct(values.oee, 1)}. ${FACTORS.map((factor) => `${factor.label} ${pct(values[factor.key], 1)}`).join(', ')}.`}>
      {FACTORS.map(({ key, color, radius }) => {
        const length = 2 * Math.PI * radius, share = Math.min(1, Math.max(0, (values[key] ?? 0) / 100));
        const [x1, y1] = at(radius - 8, WORLD_CLASS[key] / 100), [x2, y2] = at(radius + 8, WORLD_CLASS[key] / 100);
        return (
          <g key={key}>
            <circle cx="110" cy="110" r={radius} fill="none" stroke={color} strokeOpacity=".16" strokeWidth="13" />
            {values[key] != null && <circle className="oee-ring" cx="110" cy="110" r={radius} fill="none" stroke={color} strokeWidth="13" strokeLinecap="round" strokeDasharray={length} strokeDashoffset={length * (1 - share)} transform="rotate(-90 110 110)" />}
            <line x1={x1} y1={y1} x2={x2} y2={y2} stroke="currentColor" strokeOpacity=".75" strokeWidth="2" />
          </g>);
      })}
      <text x="110" y="112" textAnchor="middle" className="oee-rings-value">{values.oee == null ? '—' : Math.round(values.oee)}{values.oee != null && <tspan className="oee-rings-unit">%</tspan>}</text>
      <text x="110" y="132" textAnchor="middle" className="oee-rings-label">OEE</text>
    </svg>
  );
}

const sentence = (overall) => ({
  availability: overall.available ? `${minutes(overall.operatingMinutes)} rodando de ${minutes(overall.plannedMinutes)}` : 'Tempo rodando ÷ tempo planejado',
  performance: overall.available ? `${minutes(overall.idealMinutes)} no ritmo ideal` : 'Ritmo real ÷ capacidade nominal',
  quality: overall.available ? (overall.scrap > 0 ? `${overall.scrap.toLocaleString('pt-BR')} ${overall.scrap === 1 ? 'peça reprovada' : 'peças reprovadas'}` : 'nenhuma peça reprovada') : 'Peças boas ÷ peças feitas',
});

export default function OeeHero({ overall, scope, openStops = 0, restDay = false }) {
  const status = restDay ? { key: 'rest', label: 'Dia sem trabalho no calendário' } : oeeStatus(overall.oee), detail = sentence(overall);
  return (
    <section className="oee-hero" aria-label="OEE do recorte" data-status={status.key}>
      <div className="oee-hero-ring"><OeeRings values={overall} /></div>
      <div className="oee-hero-main">
        <header>
          <p className="oee-hero-scope">{scope}</p>
          <h2>{restDay ? 'O OEE não é calculado em dia sem trabalho' : overall.oee == null ? 'Ainda sem base para o OEE' : <>De cada 100 minutos planejados, <strong>{Math.round(overall.oee)}</strong> viraram peça boa</>}</h2>
          <p className="oee-hero-chips"><span data-status={status.key}>{status.label}</span>
            {overall.estimated && <span data-status="estimated">Estimado</span>}
            {overall.totalGroups > 0 && <span data-status={overall.comparableGroups * 2 < overall.totalGroups ? 'estimated' : undefined}>{overall.comparableGroups * 2 < overall.totalGroups ? 'Só ' : ''}{overall.comparableGroups} de {overall.totalGroups} turnos de célula na conta</span>}</p>
        </header>
        <dl className="oee-hero-factors">
          {FACTORS.map(({ key, label, color }) => (
            <div key={key} style={{ '--factor': color }}>
              <dt>{label}</dt><dd><strong>{pct(overall[key], 1)}</strong><small>{detail[key]}</small></dd>
              <span className="oee-factor-track" aria-hidden="true"><i style={{ width: `${Math.min(100, overall[key] ?? 0)}%` }} /><b style={{ left: `${WORLD_CLASS[key]}%` }} /></span>
            </div>))}
        </dl>
        {restDay && <p className="oee-hero-reference">Houve produção, mas o calendário marca este dia como não útil. Se a fábrica trabalhou, marque o dia como útil nas metas da célula. <Link to="/capacidade-turno?aba=celulas&tab=goals">Abrir as metas</Link></p>}
        <p className="oee-hero-reference">Traço claro = referência mundial: disponibilidade 90%, performance 95%, qualidade 99%, OEE 85%.</p>
      </div>
      {(overall.notes.length > 0 || openStops > 0) && (
        <DismissibleDetails className="oee-hero-notes"><summary><Info className="size-4" aria-hidden="true" />O que foi presumido nesta conta ({overall.notes.length + (openStops ? 1 : 0)})</summary>
          <ul>{overall.notes.map((note) => <li key={note}>{note}</li>)}
            {openStops > 0 && <li>{openStops === 1 ? 'Há 1 parada aberta, sem fim registrado, que ficou' : `Há ${openStops} paradas abertas, sem fim registrado, que ficaram`} fora da conta. <Link to="/ocorrencias">Encerrar em Ocorrências</Link></li>}</ul></DismissibleDetails>)}
      {overall.available && !overall.notes.length && !openStops && <p className="oee-hero-notes" data-ok="true"><CheckCircle2 className="size-4" aria-hidden="true" />Conta fechada com capacidade, paradas e reprovas registradas.</p>}
    </section>
  );
}
