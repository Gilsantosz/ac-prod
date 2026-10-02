import { useEffect, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Button } from '@/components/ui/button';
import SectorAccessFields from './SectorAccessFields';
import { getProfileSectorAccess, saveProfileSectorAccess } from '@/lib/sectorAccessEditorService';

export default function ProfileSectorAccessEditor({ profileId, onSaved }) {
  const queryClient = useQueryClient();
  const sequence = useRef(0);
  const [refresh, setRefresh] = useState(0);
  const [optionsReady, setOptionsReady] = useState(false);
  const [state, setState] = useState({ ownerId: profileId, loading: true, saving: false, ids: [], revision: '', error: '', saved: false, globalAdmin: false });
  useEffect(() => {
    const current = ++sequence.current;
    setOptionsReady(false);
    setState({ ownerId: profileId, loading: true, saving: false, ids: [], revision: '', error: '', saved: false, globalAdmin: false });
    if (profileId) getProfileSectorAccess(profileId).then((result) => {
      if (sequence.current !== current) return;
      setState({ ownerId: profileId, loading: false, saving: false, ids: result.sector_ids, revision: result.revision,
        error: '', saved: false, globalAdmin: result.global_admin });
    }).catch((error) => {
      if (sequence.current === current) setState((value) => ({ ...value, loading: false, error: error.message }));
    });
    return () => { ++sequence.current; };
  }, [profileId, refresh]);
  const save = async () => {
    if (!profileId || state.ownerId !== profileId || state.loading || state.saving || !state.revision) return;
    const current = sequence.current;
    setState((value) => ({ ...value, saving: true, error: '', saved: false }));
    try {
      const result = await saveProfileSectorAccess(profileId, state.ids, state.revision);
      // Other authorization consumers must refresh even if this editor was unmounted during the save.
      await Promise.all(['sectors', 'sector-options', 'users', 'me'].map((key) => queryClient.invalidateQueries({ queryKey: [key] })));
      if (sequence.current !== current) return;
      setState((value) => ({ ...value, saving: false, ids: result.sector_ids, revision: result.revision, saved: true }));
      onSaved?.(result);
    } catch (error) {
      if (sequence.current === current) setState((value) => ({ ...value, saving: false, error: error.message, saved: false }));
    }
  };
  if (!profileId) return <p className="text-sm text-muted-foreground">Selecione uma conta para revisar os setores autorizados.</p>;
  // Props can change one render before the effect resets state. Never show the previous account's grants.
  if (state.ownerId !== profileId) return <p role="status">Carregando autorizações…</p>;
  return <section className="space-y-3" aria-label="Autorizações por setor da conta">
    {state.loading && <p role="status">Carregando autorizações…</p>}
    {state.globalAdmin && <p className="text-sm text-muted-foreground">Administradores mantêm autoridade sobre todos os setores. O setor ativo da navegação deve limitar os dados mostrados, sem remover essa autoridade.</p>}
    <SectorAccessFields key={profileId + ':' + refresh} value={state.ids} onReady={setOptionsReady}
      disabled={state.loading || state.saving || !state.revision}
      onChange={(ids) => setState((value) => ({ ...value, ids, saved: false }))} />
    {state.error && <p role="alert" className="text-sm text-destructive">{state.error}</p>}
    {state.saved && <p role="status" className="text-sm">Autorizações salvas e sincronizadas com o cadastro de Setores.</p>}
    <div className="flex gap-2">
      <Button type="button" disabled={state.loading || state.saving || !optionsReady || !state.revision} onClick={save}>
        {state.saving ? 'Salvando…' : 'Salvar autorizações'}
      </Button>
      <Button type="button" variant="outline" disabled={state.saving} onClick={() => setRefresh((value) => value + 1)}>Atualizar</Button>
    </div>
  </section>;
}
