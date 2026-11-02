import { useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, Building2, Factory, Loader2, RefreshCw, Settings2, ShieldCheck } from 'lucide-react';
import '@/styles/operations-reference.css';
import LeoLogo from '@/components/ui/LeoLogo';

export default function SectorSelectionScreen({ state, canConfigure }) {
  const [selectedId, setSelectedId] = useState(null);
  const [refreshing, setRefreshing] = useState(false);
  const busy = state.loading || state.switching || refreshing;
  const selectSector = async (id) => {
    if (busy) return;
    setSelectedId(id);
    await state.changeSector(id);
    setSelectedId(null);
  };
  const refresh = async () => {
    setRefreshing(true);
    try { await state.retry(); } finally { setRefreshing(false); }
  };

  return (
    <main className="lf-sector-selection relative flex min-h-[100dvh] items-center justify-center overflow-hidden bg-background px-4 py-10 text-foreground sm:px-8" aria-labelledby="sector-selection-title">
      <div aria-hidden="true" className="pointer-events-none absolute -left-24 top-0 h-80 w-80 rounded-full bg-emerald-500/10 blur-3xl" />
      <div aria-hidden="true" className="pointer-events-none absolute -right-24 bottom-0 h-80 w-80 rounded-full bg-blue-500/10 blur-3xl" />
      <section className="relative w-full max-w-4xl" aria-describedby="sector-selection-description">
        <div className="mb-5 flex items-center justify-center gap-3">
          <LeoLogo size="lg" />
          <div><p className="text-2xl font-bold tracking-tight">LeoFlow</p><p className="text-sm text-muted-foreground">Controle de produção</p></div>
        </div>
        <div className="lf-sector-selection-panel p-3 sm:p-5">
          <header className="mb-6 text-center">
            <span className="mb-4 inline-flex items-center gap-2 rounded-full bg-emerald-500/10 px-3 py-1.5 text-xs font-semibold text-emerald-800 dark:text-emerald-300"><Building2 className="h-4 w-4" aria-hidden="true" />Seu espaço de trabalho</span>
            <h1 id="sector-selection-title" className="text-2xl font-bold tracking-tight sm:text-3xl">Escolha o setor de trabalho</h1>
            <p id="sector-selection-description" className="mx-auto mt-3 max-w-md text-sm leading-6 text-muted-foreground">Selecione um setor para abrir seu painel de produção.</p>
          </header>

          {state.error && <div role="alert" className="mb-5 rounded-xl border border-destructive/25 bg-destructive/5 p-4 text-sm leading-6 text-destructive">{state.error}</div>}

          {state.loading ? (
            <div role="status" className="flex min-h-36 flex-col items-center justify-center gap-3 text-sm text-muted-foreground"><Loader2 className="h-7 w-7 animate-spin text-primary" aria-hidden="true" />Carregando seus setores…</div>
          ) : state.sectors.length ? (
            <div className={`grid gap-4 ${state.sectors.length > 1 ? 'sm:grid-cols-2' : 'mx-auto max-w-md'}`} aria-label="Setores disponíveis" aria-busy={state.switching}>
              {state.sectors.map((sector, index) => {
                const selected = selectedId === sector.id;
                const cellCount = sector.cells?.length || 0;
                return <button key={sector.id} type="button" onClick={() => selectSector(sector.id)} disabled={busy} aria-label={`Entrar no setor ${sector.name}`} data-sector-tone={index % 2 ? 'blue' : 'green'} className={`lf-sector-selection-card group flex min-h-48 min-w-0 flex-col rounded-2xl border p-5 text-left transition duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-4 focus-visible:ring-offset-card disabled:cursor-wait disabled:opacity-60 motion-reduce:transition-none sm:p-6 ${selected ? 'border-emerald-500 bg-emerald-500/5' : 'border-border bg-card hover:border-emerald-500/60 hover:bg-emerald-500/5 hover:shadow-md'}`}>
                  <div className="mb-4 flex w-full items-start justify-between gap-3">
                    <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"><Factory className="h-6 w-6" aria-hidden="true" /></span>
                    <span className="rounded-full border border-border bg-card px-2.5 py-1 text-xs text-muted-foreground">{cellCount} {cellCount === 1 ? 'célula' : 'células'}</span>
                  </div>
                  <span className="break-words text-2xl font-bold tracking-tight">{sector.name}</span>
                  {sector.cells?.length > 0 && <span className="mt-3 block break-words border-t border-border pt-3 text-xs text-muted-foreground">{sector.cells.map(cell => cell.name || cell.cell_name).filter(Boolean).join(", ")}</span>}
                  {sector.description && <span className="mt-2 line-clamp-2 break-words text-sm leading-6 text-muted-foreground">{sector.description}</span>}
                  <span className="lf-sector-enter mt-5 flex w-full items-center justify-between gap-3 border-t border-border pt-4 text-sm font-semibold text-emerald-800 dark:text-emerald-300">{selected && state.switching ? 'Abrindo seu painel…' : 'Entrar neste setor'}{selected && state.switching ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <ArrowRight className="h-4 w-4 transition-transform group-hover:translate-x-1 motion-reduce:transform-none" aria-hidden="true" />}</span>
                </button>;
              })}
            </div>
          ) : (
            <div className="rounded-2xl border border-dashed border-border bg-background p-6 text-center">
              <Building2 className="mx-auto mb-3 h-8 w-8 text-muted-foreground" aria-hidden="true" />
              <p className="font-semibold">Nenhum setor autorizado</p>
              <p className="mt-2 text-sm leading-6 text-muted-foreground">Solicite a liberação ao administrador para começar.</p>
              <button type="button" onClick={refresh} disabled={busy} className="mt-4 inline-flex min-h-11 items-center gap-2 rounded-lg border border-border px-4 text-sm font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60"><RefreshCw className={`h-4 w-4 ${refreshing ? 'animate-spin' : ''}`} aria-hidden="true" />Atualizar setores</button>
            </div>
          )}

          {state.switching && <p role="status" className="mt-4 flex items-center justify-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />Confirmando acesso ao setor…</p>}
          <p className="mt-6 flex items-center justify-center gap-2 text-center text-xs leading-5 text-muted-foreground"><ShieldCheck className="h-4 w-4 shrink-0" aria-hidden="true" />Você verá somente os dados do setor selecionado.</p>
        </div>
        <footer className="mt-5 text-center text-sm text-muted-foreground"><p>Depois de entrar, você pode trocar de setor no menu.</p>{canConfigure && <Link className="mt-3 inline-flex min-h-11 items-center gap-2 rounded-lg px-3 text-sm font-medium text-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" to="/setores"><Settings2 className="h-4 w-4" aria-hidden="true" />Configurar setores e autorizações</Link>}</footer>
      </section>
    </main>
  );
}
