import { useEffect, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus, Pencil, CheckCircle2, AlertTriangle, ShieldAlert, X, RefreshCw, Search, Layers, Circle } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { useAuth } from '@/lib/AuthContext';
import { useSectorWorkspace } from '@/components/sectors/SectorWorkspace';
import { getDefectCatalog, saveDefectInCatalog, SIX_M_CATEGORIES } from '@/lib/qualityService';
import { toast } from 'sonner';

export const QUALITY_SEVERITIES = {
  low: { label: 'Baixa', tone: 'green' }, medium: { label: 'Média', tone: 'amber' },
  high: { label: 'Alta', tone: 'red' }, critical: { label: 'Crítica', tone: 'red' },
};

export function nextDefectCode(defects) {
  const largest = defects.reduce((max, defect) => {
    const match = /^DEF-(\d+)$/i.exec(String(defect.code || ''));
    return match ? Math.max(max, Number(match[1])) : max;
  }, 0);
  return `DEF-${String(largest + 1).padStart(3, '0')}`;
}

export default function QualityDefectCatalogTab({ userPermissions = {} }) {
  const { user } = useAuth();
  const { context } = useSectorWorkspace();
  const queryClient = useQueryClient();
  const [category, setCategory] = useState('all');
  const [search, setSearch] = useState('');
  const [currentDefect, setCurrentDefect] = useState(null);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState('');
  const saveLock = useRef(false), nameInput = useRef(null), editorTrigger = useRef(null);
  const { data: defects = [], isPending: loading, error, isFetching, refetch } = useQuery({
    queryKey: ['quality-defect-catalog', context?.id, context?.generation, user?.id, user?.permission_version],
    queryFn: () => getDefectCatalog({ activeOnly: false }), retry: false,
    staleTime: 30_000, refetchOnWindowFocus: false,
  });
  const selectedId = currentDefect?.id;
  const editorOpen = Boolean(currentDefect);
  useEffect(() => { if (editorOpen) nameInput.current?.focus(); }, [selectedId, editorOpen]);
  const closeEditor = () => {
    if (saveLock.current) return;
    setCurrentDefect(null); setSaveError(''); editorTrigger.current?.focus();
  };
  const openEditor = (defect, event) => {
    editorTrigger.current = event.currentTarget;
    setSaveError('');
    setCurrentDefect(defect ? { ...defect } : {
      code: nextDefectCode(defects), name: '', description: '', category: 'Geral',
      six_m_category: category === 'all' ? 'Método' : category,
      default_severity: 'medium', display_order: Math.max(0, ...defects.map(item => Number(item.display_order) || 0)) + 1, active: true,
    });
  };
  const setField = (field, value) => setCurrentDefect(current => ({ ...current, [field]: value }));
  const handleSave = async event => {
    event.preventDefault();
    if (saveLock.current || !userPermissions.manage_quality) return;
    saveLock.current = true; setSaving(true); setSaveError('');
    try {
      await saveDefectInCatalog(currentDefect);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['quality-defect-catalog'] }),
        queryClient.invalidateQueries({ queryKey: ['quality-metrics'] }),
      ]);
      setCurrentDefect(null); editorTrigger.current?.focus();
      toast.success('Defeito salvo no catálogo.');
    } catch (failure) {
      const message = failure.code === '23505'
        ? 'Este código já está cadastrado. Atualize o catálogo ou escolha outro código.'
        : failure.message || 'Não foi possível salvar o defeito.';
      setSaveError(message); toast.error(message);
    } finally { saveLock.current = false; setSaving(false); }
  };
  const term = search.trim().toLocaleLowerCase('pt-BR');
  const visible = defects.filter(defect =>
    (category === 'all' || defect.six_m_category === category) &&
    (!term || [defect.code, defect.name, defect.description].some(value => String(value || '').toLocaleLowerCase('pt-BR').includes(term)))
  );
  return <section className="quality-catalog" aria-label="Catálogo de defeitos 6M">
    <div className="quality-catalog-toolbar">
      <p>Defeitos de qualidade organizados por categoria 6M. Cadastre, edite e mantenha o catálogo atualizado.</p>
      <div className="quality-catalog-actions">
        <label className="quality-search"><Search aria-hidden="true" /><Input aria-label="Buscar no catálogo de defeitos" value={search} onChange={event => setSearch(event.target.value)} placeholder="Buscar código ou defeito..." /></label>
        <Button variant="outline" aria-label="Atualizar catálogo" disabled={isFetching} onClick={() => refetch()}><RefreshCw className={isFetching ? 'animate-spin' : ''} /></Button>
        {userPermissions.manage_quality && <Button onClick={event => openEditor(null, event)} disabled={loading || Boolean(error) || saving}><Plus className="h-4 w-4" /> Novo Defeito</Button>}
      </div>
    </div>
    <div className="quality-category-tabs" role="group" aria-label="Categorias 6M">
      {['all', ...SIX_M_CATEGORIES].map(value => <button key={value} type="button" aria-pressed={category === value} onClick={() => setCategory(value)}>
        {value === 'all' ? 'Todos' : value}<span>{value === 'all' ? defects.length : defects.filter(defect => defect.six_m_category === value).length}</span>
      </button>)}
    </div>
    {loading ? <p role="status" className="quality-empty"><RefreshCw className="animate-spin" /> Carregando catálogo de defeitos...</p>
      : error ? <div role="alert" className="quality-error"><AlertTriangle /><div><strong>Não foi possível carregar o catálogo</strong><p>{error.message}</p></div><Button variant="outline" onClick={() => refetch()}>Tentar novamente</Button></div>
      : <div className={`quality-catalog-workspace ${currentDefect ? 'has-editor' : ''}`}>
        <div className="quality-defect-grid">
          {!visible.length && <div className="quality-empty"><Layers /><p>{defects.length ? 'Nenhum defeito corresponde aos filtros.' : 'Nenhum defeito cadastrado. Use Novo Defeito para começar.'}</p></div>}
          {visible.map(defect => {
            const severity = QUALITY_SEVERITIES[defect.default_severity] || { label: 'Não definida', tone: 'muted' };
            return <article key={defect.id} className="quality-defect-card" data-selected={Boolean(currentDefect?.id && currentDefect.id === defect.id)}>
              <div className="quality-defect-card-heading"><div><span className="quality-defect-code">{defect.code}</span><h3>{defect.name}</h3></div>
                {userPermissions.manage_quality && <Button variant="outline" size="icon" aria-label={`Editar defeito ${defect.name}`} aria-pressed={Boolean(currentDefect?.id && currentDefect.id === defect.id)} disabled={saving} onClick={event => openEditor(defect, event)}><Pencil className="h-4 w-4" /></Button>}
              </div>
              <p className="quality-defect-category">{defect.six_m_category || 'Categoria não definida'}</p>
              <div className="quality-defect-badges"><span className="quality-pill" data-tone={severity.tone}><AlertTriangle />{severity.label}</span><span className="quality-pill" data-tone={defect.active !== false ? 'green' : 'muted'}><Circle fill="currentColor" />{defect.active !== false ? 'Ativo' : 'Inativo'}</span></div>
            </article>;
          })}
        </div>
        {currentDefect && <aside className="quality-defect-editor" aria-labelledby="quality-defect-editor-title" onKeyDown={event => { if (event.key === 'Escape') closeEditor(); }}>
          <header><div><h2 id="quality-defect-editor-title">{currentDefect.id ? 'Editar defeito' : 'Novo defeito'}</h2><p>As alterações serão usadas nos próximos registros de qualidade.</p></div><Button variant="ghost" size="icon" disabled={saving} aria-label="Fechar editor de defeito" onClick={closeEditor}><X /></Button></header>
          <form onSubmit={handleSave}>
            <fieldset disabled={saving}>
              <div className="quality-editor-fields">
                <div><Label htmlFor="def-code">Código *</Label><Input id="def-code" value={currentDefect.code || ''} onChange={event => setField('code', event.target.value)} maxLength={80} required /></div>
                <div><Label htmlFor="def-sixm">Categoria 6M *</Label><select id="def-sixm" value={currentDefect.six_m_category || 'Método'} onChange={event => setField('six_m_category', event.target.value)}>{SIX_M_CATEGORIES.map(value => <option key={value}>{value}</option>)}</select></div>
                <div className="quality-editor-full"><Label htmlFor="def-name">Nome do Defeito *</Label><Input ref={nameInput} id="def-name" value={currentDefect.name || ''} onChange={event => setField('name', event.target.value)} maxLength={200} required /></div>
                <div><Label htmlFor="def-sev">Severidade Padrão *</Label><select id="def-sev" value={currentDefect.default_severity || 'medium'} onChange={event => setField('default_severity', event.target.value)}>{Object.entries(QUALITY_SEVERITIES).map(([value, severity]) => <option key={value} value={value}>{severity.label}</option>)}</select></div>
                <div><Label htmlFor="def-order">Ordem de Exibição *</Label><Input id="def-order" type="number" min="0" step="1" value={currentDefect.display_order ?? 0} onChange={event => setField('display_order', event.target.value)} required /></div>
                <div className="quality-editor-full"><Label htmlFor="def-description">Descrição e orientação para identificação</Label><Textarea id="def-description" value={currentDefect.description || ''} onChange={event => setField('description', event.target.value)} rows={4} maxLength={4000} placeholder="Descreva os sinais que ajudam a reconhecer este defeito." /></div>
              </div>
              <label className="quality-active-toggle"><input type="checkbox" role="switch" checked={currentDefect.active !== false} onChange={event => setField('active', event.target.checked)} /><span aria-hidden="true" /><span>Ativo no catálogo</span></label>
            </fieldset>
            {saveError && <p role="alert" className="quality-save-error">{saveError}</p>}
            <footer><Button type="button" variant="outline" disabled={saving} onClick={closeEditor}>Cancelar</Button><Button type="submit" disabled={saving}>{saving ? <RefreshCw className="h-4 w-4 animate-spin" /> : <CheckCircle2 className="h-4 w-4" />}{saving ? 'Salvando...' : 'Salvar Defeito'}</Button></footer>
          </form>
        </aside>}
      </div>}
    {!userPermissions.manage_quality && <p className="quality-readonly"><ShieldAlert /> Você tem acesso de consulta ao catálogo.</p>}
  </section>;
}
