import LeoLogo from '@/components/ui/LeoLogo';

export default function TvBrandHeading({ sectorName, cellName = 'all' }) {
  const context = [sectorName, cellName !== 'all' ? cellName : null].filter(Boolean).join(' · ');
  return (
    <div role="group" aria-label="Marca e contexto do modo TV" className="flex min-w-0 items-center gap-3">
      <LeoLogo size="md" />
      <div className="report-tv-heading"><p>Painéis de Produtividade</p><h1
        aria-label={context ? `Leo Madeiras — ${context}` : 'Leo Madeiras'}
        className="min-w-0 break-words font-display text-2xl font-extrabold text-foreground sm:text-3xl"
      >
        Modo TV<span data-testid="tv-brand-heading">{context || 'Indicadores de produção'}</span>
      </h1></div>
    </div>
  );
}
