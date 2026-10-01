import { useEffect, useState } from 'react';
import { getSectorAccessStatus, getSectors } from '@/lib/sectorService';

export default function SectorAccessFields({ value = [], onChange, disabled = false, onReady, onOptions }) {
  const [state, setState] = useState({ loading: true, error: '', options: [] });
  useEffect(() => {
    let alive = true;
    onReady?.(false);
    // Check authority without retrieving every account/operator from getSectorOptions.
    getSectorAccessStatus().then(async (access) => {
      if (access.can_manage !== true) throw new Error('SECTOR_ADMIN_REQUIRED');
      const sectors = await getSectors();
      if (alive) { setState({ loading: false, error: '', options: sectors }); onReady?.(true); onOptions?.(sectors); }
    }).catch(() => {
      if (alive) { setState({ loading: false, error: 'Não foi possível validar as autorizações.', options: [] }); onReady?.(false); }
    });
    return () => { alive = false; };
  }, [onReady, onOptions]);
  return <fieldset disabled={disabled || state.loading || Boolean(state.error)} className="space-y-3 rounded-xl border border-border p-4">
    <legend className="px-1 text-sm font-semibold">Setores autorizados</legend>
    <p className="text-xs text-muted-foreground">Estas permissões são as mesmas de Setores → Pessoas autorizadas. Vínculo de equipe não concede acesso.</p>
    {state.loading && <p role="status">Validando setores…</p>}
    {state.error && <p role="alert" className="text-sm text-destructive">{state.error}</p>}
    <div className="flex flex-wrap gap-4">{state.options.map((sector) => <label key={sector.id} className="flex items-center gap-2 text-sm">
      <input type="checkbox" checked={value.includes(sector.id)} disabled={!sector.active && !value.includes(sector.id)}
        onChange={(event) => onChange(event.target.checked ? [...new Set([...value, sector.id])] : value.filter((id) => id !== sector.id))} />
      {sector.name}{!sector.active ? ' (inativo)' : ''}
    </label>)}</div>
    {!state.loading && !state.error && !state.options.length && <p className="text-sm">Cadastre os setores antes de autorizar uma conta.</p>}
  </fieldset>;
}
