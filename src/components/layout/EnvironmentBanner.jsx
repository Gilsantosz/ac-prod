import { FlaskConical } from 'lucide-react';
import { PRODUCTION_SITE_URL, runtimeEnvironment } from '@/lib/runtimeEnvironment';

export default function EnvironmentBanner() {
  if (!runtimeEnvironment.isTest) return null;

  const productionHref = runtimeEnvironment.lockedByBuild
    ? PRODUCTION_SITE_URL
    : `${import.meta.env.BASE_URL}?ambiente=producao`;

  return (
    <aside
      // No celular é uma aba fina na borda de cima: a pílula cobria justamente o seletor de setor.
      className="fixed left-1/2 top-0 z-[100] flex -translate-x-1/2 items-center gap-2 whitespace-nowrap rounded-b-lg border border-t-0 border-amber-300/80 bg-amber-400 px-2 text-[9px] font-extrabold leading-3 text-slate-950 shadow sm:top-2 sm:rounded-full sm:border-t sm:px-3 sm:py-1.5 sm:text-xs sm:shadow-xl"
      data-testid="test-environment-banner"
      aria-label="Ambiente de teste isolado"
    >
      <FlaskConical className="hidden h-3.5 w-3.5 sm:block" aria-hidden="true" />
      <span>AMBIENTE DE TESTE</span>
      <a
        className="font-bold underline sm:rounded-full sm:bg-slate-950 sm:px-2 sm:py-0.5 sm:text-[10px] sm:text-white sm:no-underline sm:hover:bg-slate-800"
        href={productionHref}
      >
        Ir para a produção
      </a>
    </aside>
  );
}
