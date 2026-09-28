import LeoLogo from '@/components/ui/LeoLogo';

export default function TvBrandHeading({ sectorName, cellName = 'all' }) {
  const context = [sectorName, cellName !== 'all' ? cellName : null].filter(Boolean).join(' · ');
  return (
    <div className="flex min-w-0 items-center gap-3" data-testid="tv-brand-heading">
      <LeoLogo size="md" />
      <h1
        aria-label={context ? `Leo Madeiras — ${context}` : 'Leo Madeiras'}
        className="min-w-0 break-words font-display text-2xl font-extrabold text-foreground sm:text-3xl"
      >
        {context || 'Indicadores de produção'}
      </h1>
    </div>
  );
}
