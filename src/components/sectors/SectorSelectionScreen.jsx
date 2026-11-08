import { useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, Building2, Info, LayoutGrid, Loader2, RefreshCw, Settings, Star } from 'lucide-react';
import '@/styles/people-reference-v3.css';

const sectorPresentation = (sector) => {
  const label = `${sector.code || ''} ${sector.name || ''}`;
  if (/\blsm\b|sob medida/i.test(label)) return { order: 0, tone: 'green', description: 'Produção de painéis com corte, bordo e usinagem.' };
  if (/\bcs\b|central de servi/i.test(label)) return { order: 1, tone: 'blue', description: 'Separação, conferência e expedição de pedidos.' };
  return { order: 2, tone: 'blue' };
};

function FactoryIllustration({ tone }) {
  return <svg className="lf-sector-reference-factory" viewBox="0 0 112 112" aria-hidden="true" focusable="false">
    <path d="m8 53 46-27 49 28-46 29z" fill="#e5e9e9" />
    <path d="m14 53 40-23 43 24-40 25z" fill="#b9bdbd" />
    <path d="m14 53 40-23 3 2-39 23z" fill="#929c9e" />
    <path d="M8 53v31l49 27V83z" fill="#d7dddc" />
    <path d="M57 83v28l46-28V54z" fill="var(--sector-facade)" />
    <path d="m8 53 49 28 46-27v4L57 86 8 58z" fill="#f0f3f3" />
    <path d="m14 63 8 4v11l-8-4zm11 6 8 4v11l-8-4zm11 6 8 5v11l-8-5zm11 6 7 4v11l-7-4z" fill="var(--sector-window)" />
    <path d="m64 86 9-5v11l-9 5zm12-7 9-5v11l-9 5zm12-7 9-5v11l-9 5z" fill="var(--sector-window-light)" />
    <path d="m29 63 7-4 5 3-7 4zm17 10 7-4 5 3-7 4z" fill="#e0e6e4" />
    <path d="M43 44c0 4 16 4 16 0v-7H43z" fill="#edf0ee" />
    <path d="m43 38 3-30h10l3 30c0 4-16 4-16 0Z" fill="#526877" />
    <path d="m46 8 1 32 4 1V8Z" fill="#738d99" />
    <ellipse cx="51" cy="8" rx="5" ry="2.7" fill="#3a4d5a" stroke="#7f929a" strokeWidth="1.1" />
    {tone === 'green' ? <>
      <path d="M63 55c0 4 16 4 16 0v-7H63z" fill="#edf0ee" />
      <path d="m63 48 3-29h10l3 29c0 4-16 4-16 0Z" fill="#526877" />
      <path d="m66 19 1 31 4 1V19Z" fill="#738d99" />
      <ellipse cx="71" cy="19" rx="5" ry="2.7" fill="#3a4d5a" stroke="#7f929a" strokeWidth="1.1" />
    </> : <>
      <path d="M44.7 19c2 1.8 10.5 1.8 12.6 0l.5 5c-2.2 1.8-11.5 1.8-13.6 0z" fill="#3998e6" />
      <path d="M44.2 24c2.1 1.8 11.4 1.8 13.6 0l.2 2.5c-2.2 1.8-11.8 1.8-14.1 0z" fill="#ecf3f6" />
    </>}
  </svg>;
}

export default function SectorSelectionScreen({ state, canConfigure }) {
  const [selectedId, setSelectedId] = useState(null);
  const [refreshing, setRefreshing] = useState(false);
  const [actionError, setActionError] = useState('');
  const [makeDefault, setMakeDefault] = useState(false);
  const busy = state.loading || state.switching || refreshing || Boolean(selectedId);
  const sectors = (state.sectors || []).map(sector => ({ sector, ...sectorPresentation(sector) }))
    .sort((a, b) => a.order - b.order);
  const selectSector = async (id) => {
    if (busy) return;
    setActionError('');
    setSelectedId(id);
    try {
      await state.changeSector(id);
      // A preferência é salva depois que o acesso ao setor foi confirmado.
      if (makeDefault && state.setDefaultSector && state.defaultSectorId !== id) {
        await state.setDefaultSector(id).catch(() => {});
      }
    }
    catch (error) { setActionError(error.message || 'Não foi possível abrir o setor. Tente novamente.'); }
    finally { setSelectedId(null); }
  };
  const refresh = async () => {
    if (busy) return;
    setRefreshing(true); setActionError('');
    try { await state.retry(); }
    catch (error) { setActionError(error.message || 'Não foi possível atualizar os setores.'); }
    finally { setRefreshing(false); }
  };

  return <main className="lf-sector-selection lf-sector-reference-v3" aria-labelledby="sector-selection-title">
    <section className="lf-sector-reference-content" aria-describedby="sector-selection-description">
      <header className="lf-sector-reference-heading"><h1 id="sector-selection-title">Escolha o setor de trabalho</h1><p id="sector-selection-description">Selecione um setor para abrir seu painel de produção.</p></header>
      {(state.error || actionError) && <div role="alert" className="mb-5 rounded-xl border border-destructive/25 bg-destructive/5 p-4 text-sm text-destructive">{actionError || state.error}</div>}
      {state.loading ? <div role="status" className="flex min-h-36 items-center justify-center gap-3 text-sm text-muted-foreground"><Loader2 className="size-7 animate-spin text-primary" aria-hidden="true" />Carregando seus setores…</div> : sectors.length ?
        <div className="lf-sector-reference-grid" aria-label="Setores disponíveis" aria-busy={busy}>
          {sectors.map(({ sector, tone, description }) => {
            const selected = selectedId === sector.id;
            const cells = (sector.cells || []).filter(cell => cell.active !== false);
            const cellNames = cells.map(cell => cell.name || cell.cell_name).filter(Boolean).join(', ');
            const sectorDescription = sector.description?.trim() || description;
            return <button key={sector.id} type="button" onClick={() => selectSector(sector.id)} disabled={busy} aria-label={`Entrar no setor ${sector.name}`} data-sector-tone={tone} className="lf-sector-reference-card">
              <span className="lf-sector-reference-identity"><FactoryIllustration tone={tone} /><span><strong>{sector.name}{state.defaultSectorId === sector.id && <span className="ml-2 inline-flex items-center gap-1 rounded-full bg-amber-100 px-2 py-0.5 align-middle text-[11px] font-semibold text-amber-800"><Star aria-hidden="true" className="size-3 fill-current" />Padrão</span>}</strong>{sectorDescription && <span className="lf-sector-reference-description">{sectorDescription}</span>}</span></span>
              <span className="lf-sector-reference-cells"><LayoutGrid aria-hidden="true" /><span><strong>{cells.length} {cells.length === 1 ? 'célula' : 'células'}</strong>{cellNames ? <span>{cellNames}.</span> : !cells.length && <span>Nenhuma célula vinculada ao setor.</span>}</span></span>
              <span className="lf-sector-reference-enter">{selected ? 'Abrindo seu painel…' : 'Entrar neste setor'}{selected ? <Loader2 className="size-5 animate-spin" aria-hidden="true" /> : <ArrowRight className="size-5" aria-hidden="true" />}</span>
            </button>;
          })}
        </div> : <div className="rounded-2xl border border-dashed border-border bg-card p-8 text-center"><Building2 className="mx-auto mb-3 size-8 text-muted-foreground" aria-hidden="true" /><p className="font-semibold">Nenhum setor autorizado</p><p className="mt-2 text-sm text-muted-foreground">Solicite a liberação ao administrador para começar.</p><button type="button" onClick={refresh} disabled={busy} className="mt-4 inline-flex min-h-11 items-center gap-2 rounded-lg border border-border px-4 text-sm font-semibold disabled:opacity-60"><RefreshCw className={`size-4 ${refreshing ? 'animate-spin' : ''}`} aria-hidden="true" />Atualizar setores</button></div>}
      {sectors.length > 1 && state.setDefaultSector && <label className="mt-4 flex min-h-11 cursor-pointer items-center justify-center gap-2 text-sm text-muted-foreground">
        <input type="checkbox" className="size-4 accent-primary" checked={makeDefault} disabled={busy} onChange={(event) => setMakeDefault(event.target.checked)} />
        Abrir sempre no setor que eu escolher agora (setor padrão do meu perfil)
      </label>}
      {state.switching && <p role="status" className="mt-4 flex items-center justify-center gap-2 text-sm text-muted-foreground"><Loader2 className="size-4 animate-spin" aria-hidden="true" />Confirmando acesso ao setor…</p>}
      <footer className="lf-sector-reference-footer"><p><Info aria-hidden="true" />Você verá os dados do setor selecionado e poderá trocar de setor a qualquer momento pelo menu.</p>{canConfigure && <Link to="/setores"><Settings aria-hidden="true" />Configurar setores e autorizações</Link>}</footer>
    </section>
  </main>;
}
