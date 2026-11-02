import { useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, Building2, Factory, Grid2X2, Info, Loader2, RefreshCw, Settings2 } from 'lucide-react';
import '@/styles/operations-reference.css';
import '@/styles/people-reference-v3.css';
import LeoLogo from '@/components/ui/LeoLogo';

export default function SectorSelectionScreen({ state, canConfigure }) {
  const [selectedId, setSelectedId] = useState(null);
  const [refreshing, setRefreshing] = useState(false);
  const [actionError, setActionError] = useState('');
  const busy = state.loading || state.switching || refreshing || Boolean(selectedId);
  const sectors = state.sectors || [];
  const selectSector = async (id) => {
    if (busy) return;
    setActionError('');
    setSelectedId(id);
    try { await state.changeSector(id); }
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
      <div className="lf-sector-reference-brand"><LeoLogo size="lg" /><span>Flow</span></div>
      <header className="lf-sector-reference-heading"><h1 id="sector-selection-title">Escolha o setor de trabalho</h1><p id="sector-selection-description">Selecione um setor para abrir seu painel de produção.</p></header>
      {(state.error || actionError) && <div role="alert" className="mb-5 rounded-xl border border-destructive/25 bg-destructive/5 p-4 text-sm text-destructive">{actionError || state.error}</div>}
      {state.loading ? <div role="status" className="flex min-h-36 items-center justify-center gap-3 text-sm text-muted-foreground"><Loader2 className="size-7 animate-spin text-primary" aria-hidden="true" />Carregando seus setores…</div> : sectors.length ?
        <div className="lf-sector-reference-grid" aria-label="Setores disponíveis" aria-busy={busy}>
          {sectors.map((sector, index) => {
            const selected = selectedId === sector.id;
            const cells = (sector.cells || []).filter(cell => cell.active !== false);
            const tone = /\bcs\b|central de servi/i.test(`${sector.code || ''} ${sector.name || ''}`) ? 'blue' : /\blsm\b|sob medida/i.test(`${sector.code || ''} ${sector.name || ''}`) ? 'green' : index % 2 ? 'blue' : 'green';
            return <button key={sector.id} type="button" onClick={() => selectSector(sector.id)} disabled={busy} aria-label={`Entrar no setor ${sector.name}`} data-sector-tone={tone} className="lf-sector-selection-card lf-sector-reference-card">
              <span className="lf-sector-reference-identity"><span className="lf-sector-reference-factory"><Factory aria-hidden="true" /></span><span><strong>{sector.name}</strong>{sector.description && <span className="lf-sector-reference-description">{sector.description}</span>}</span></span>
              <span className="lf-sector-reference-cells"><Grid2X2 aria-hidden="true" /><span><strong>{cells.length} {cells.length === 1 ? 'célula' : 'células'}</strong><span>{cells.length ? cells.map(cell => cell.name || cell.cell_name).filter(Boolean).join(', ') + '.' : 'Nenhuma célula vinculada ao setor.'}</span></span></span>
              <span className="lf-sector-enter">{selected ? 'Abrindo seu painel…' : 'Entrar neste setor'}{selected ? <Loader2 className="size-5 animate-spin" aria-hidden="true" /> : <ArrowRight className="size-5" aria-hidden="true" />}</span>
            </button>;
          })}
        </div> : <div className="rounded-2xl border border-dashed border-border bg-card p-8 text-center"><Building2 className="mx-auto mb-3 size-8 text-muted-foreground" aria-hidden="true" /><p className="font-semibold">Nenhum setor autorizado</p><p className="mt-2 text-sm text-muted-foreground">Solicite a liberação ao administrador para começar.</p><button type="button" onClick={refresh} disabled={busy} className="mt-4 inline-flex min-h-11 items-center gap-2 rounded-lg border border-border px-4 text-sm font-semibold disabled:opacity-60"><RefreshCw className={`size-4 ${refreshing ? 'animate-spin' : ''}`} aria-hidden="true" />Atualizar setores</button></div>}
      {state.switching && <p role="status" className="mt-4 flex items-center justify-center gap-2 text-sm text-muted-foreground"><Loader2 className="size-4 animate-spin" aria-hidden="true" />Confirmando acesso ao setor…</p>}
      <footer className="lf-sector-reference-footer"><p><Info aria-hidden="true" />Você verá os dados do setor selecionado e poderá trocar de setor a qualquer momento pelo menu.</p>{canConfigure && <Link to="/setores"><Settings2 aria-hidden="true" />Configurar setores e autorizações</Link>}</footer>
    </section>
  </main>;
}
