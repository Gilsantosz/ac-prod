import { useEffect, useState } from 'react';
import { useAuth } from '@/lib/AuthContext';
import ProfileSectorAccessEditor from './ProfileSectorAccessEditor';

/** Account page entry point. The SQL function, not this visual guard, checks administrative authority. */
export default function AccountSectorAccessPanel({ users = [], focusProfileId }) {
  const { user } = useAuth();
  const [selected, setSelected] = useState('');
  useEffect(() => { if (focusProfileId) setSelected(focusProfileId); }, [focusProfileId]);
  if (user?.role !== 'admin' || user.active === false) return null;
  return <section className="space-y-4 rounded-2xl border border-border bg-card p-4 sm:p-6">
    <div><h2 className="text-lg font-semibold">Autorizações por setor</h2>
      <p className="text-sm text-muted-foreground">Edite aqui os mesmos vínculos de Setores → Pessoas autorizadas. Permissões de páginas e de operação continuam sendo verificadas separadamente.</p></div>
    <label className="block space-y-2"><span className="text-sm font-medium">Conta do sistema</span>
      <select className="h-10 w-full rounded-lg border border-input bg-background px-3 text-sm"
        aria-label="Conta para editar setores autorizados" value={selected} onChange={(event) => setSelected(event.target.value)}>
        <option value="">Selecione uma conta</option>
        {users.map((profile) => <option key={profile.id} value={profile.id}>
          {profile.name || profile.email || 'Conta sem nome'}{profile.active === false ? ' (inativa)' : ''}
        </option>)}
      </select>
    </label>
    <ProfileSectorAccessEditor key={selected || 'none'} profileId={selected} />
  </section>;
}
