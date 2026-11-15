import { useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { pieceBoxDimensions } from '@/lib/pieceAssemblyModel.mjs';
import { technicalOperationIssues, transformTechnicalSource } from '@/lib/pieceTechnicalModel.mjs';
import { technicalWorkspace } from '@/lib/pieceTechnicalService';
import PieceReferenceLibrary from './PieceReferenceLibrary';

const selectClass = 'block h-9 w-full min-w-0 rounded-md border border-input bg-background px-2 text-sm';
const fieldClass = 'block min-w-0 space-y-1 text-sm';
const sourceText = value => typeof value === 'string' ? value : value?.label || value?.description || value?.name || value?.manual || '';
const hasSource = value => typeof value === 'string' ? !!value.trim() : !!(value?.file_id || value?.hash || value?.label || value?.name || value?.manual);
const numberOrNull = value => value.trim() === '' ? null : Number.isFinite(Number(value)) ? Number(value) : null;
const clone = value => JSON.parse(JSON.stringify(value));
const catalogData = data => ({ ...data, files: Array.isArray(data?.files) ? data.files : [], materials: Array.isArray(data?.materials) ? data.materials : [] });

function technicalDraft(piece, input) {
  const data = input?.document ? { ...input.document, revision: input.revision ?? input.document.revision,
    validation: input.validation || input.document.validation, references: input.references || input.document.references } : input || {};
  return {
    schema_version: 1, ...clone(data), revision: Number(data.revision || 0),
    validation: { validated: false, ...data.validation },
    frame: { units: 'mm', origin: 'lower-left-A', face_a: 'positive-z', face_b: 'negative-z', confirmed: false, source: '', ...data.frame },
    operations: Array.isArray(data.operations) ? clone(data.operations) : [],
    annotations: [...(Array.isArray(data.annotations) ? clone(data.annotations) : []), ...(piece.drawing_reconstruction?.annotations || []),
      ...(piece.drawing_reference_evidence || []).flatMap(reference => reference.operations.map(op => ({ ...op, label: `${reference.name} · ${op.type} · coordenadas nativas` }))),
      ...(piece.drawing_reconstruction?.profile ? [{ ...piece.drawing_reconstruction.profile, label: 'Contorno do desenho', face: null }] : [])].filter((a, i, all) => all.findIndex(other => other.id === a.id) === i),
    material: { state: piece.material ? 'approximate' : 'missing', name: piece.material || '', base_color: null, roughness: null,
      texture_file_id: null, texture_width_mm: null, texture_height_mm: null, texture_source: '', texture_authorized: false,
      grain_axis_degrees: null, source: '', ...data.material, aliases: Array.isArray(data.material?.aliases) ? data.material.aliases.filter(alias => typeof alias === 'string') : [] },
    grain: { state: 'unknown', mode: 'unknown', angle_degrees: null, source: '', ...data.grain },
    edges: Array.isArray(data.edges) ? clone(data.edges) : [],
    references: Array.isArray(data.references) ? clone(data.references) : [],
  };
}

function checkedImport(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value) || value.schema_version !== 1) throw new Error('Use um documento técnico JSON na versão 1.');
  if (!Array.isArray(value.operations) || value.operations.length > 128 || value.operations.some(op => !op || typeof op !== 'object' || !['hole', 'slot', 'pocket', 'profile'].includes(op.type))) throw new Error('Confira a lista de operações técnicas (até 128).');
  if (value.edges && (!Array.isArray(value.edges) || value.edges.length > 4 || value.edges.some(edge => !edge || typeof edge !== 'object' || !['X-', 'X+', 'Y-', 'Y+'].includes(edge.side)))) throw new Error('Confira os quatro lados de bordo.');
  if (value.annotations && (!Array.isArray(value.annotations) || value.annotations.some(annotation => !annotation || typeof annotation !== 'object'))) throw new Error('Confira as anotações do desenho.');
  for (const key of ['frame', 'material', 'grain']) if (value[key] && (typeof value[key] !== 'object' || Array.isArray(value[key]))) throw new Error(`Confira o campo ${key} do documento técnico.`);
  return value;
}

function Parameter({ label, name, value, confirmed, disabled, onChange, onConfirm, unit = 'mm', hideConfirmation = false }) {
  return <div className="space-y-1"><label className={fieldClass}>{label}{unit && ` (${unit})`}<Input type="number" step="any" value={value ?? ''} disabled={disabled} onChange={event => onChange(numberOrNull(event.target.value))} /></label>
    {!hideConfirmation && <label className="flex items-center gap-2 text-xs"><input type="checkbox" aria-label={`Confirmar ${name || label}`} checked={!!confirmed} disabled={disabled || value == null || !Number.isFinite(Number(value))} onChange={event => onConfirm(event.target.checked)} />Conferido na fonte</label>}</div>;
}

export default function PieceTechnicalEditor({ piece, document: input, sector, onSaved, onClose }) {
  const [draft, setDraft] = useState(() => technicalDraft(piece, input));
  const [dirty, setDirty] = useState(false);
  const [tab, setTab] = useState('operations');
  const [catalog, setCatalog] = useState({ files: [], materials: [] });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [json, setJson] = useState('');
  const [transform, setTransform] = useState({ source_origin: '', rotation_degrees: 0, mirror_x: false, mirror_y: false });
  const file = useRef(null), mounted = useRef(true), loadedPiece = useRef(piece.id);
  const batchId = piece.pcp_import_batch_id || piece.batch_id;
  const dimensions = pieceBoxDimensions(piece);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  useEffect(() => {
    if (loadedPiece.current === piece.id) return;
    loadedPiece.current = piece.id; setDraft(technicalDraft(piece, input)); setDirty(false); setError(''); setMessage(''); setJson('');
  }, [piece, input]);
  useEffect(() => {
    const controller = new AbortController();
    technicalWorkspace('catalog', { batch_id: batchId, query: '' }, sector, controller.signal).then(data => {
      if (!controller.signal.aborted) setCatalog(catalogData(data));
    }).catch(cause => { if (!controller.signal.aborted) setError(cause.message); });
    return () => controller.abort();
  }, [batchId, sector]);

  const update = patch => { setDraft(value => ({ ...value, ...patch, validation: { ...value.validation, validated: false } })); setDirty(true); setMessage(''); };
  const updateOperation = (index, patch) => update({ operations: draft.operations.map((op, i) => i === index ? { ...op, ...patch } : op) });
  function parameter(index, key, value) {
    const op = draft.operations[index];
    const flag = ['x', 'y'].includes(key) ? 'position' : key;
    updateOperation(index, { [key]: value, state: 'pending', confirmed: { ...op.confirmed, [flag]: false } });
  }
  function confirm(index, key, value) {
    const op = draft.operations[index];
    updateOperation(index, { state: 'pending', confirmed: { ...op.confirmed, [key]: value } });
  }
  function updateMaterial(patch) { update({ material: { ...draft.material, ...patch, state: patch.state || 'approximate' } }); }
  function updateGrain(patch) { update({ grain: { ...draft.grain, ...patch, state: patch.state || 'unknown' } }); }
  function addOperation(annotation) {
    const linear = annotation?.type === 'linear_mark';
    const type = linear ? 'slot' : ['hole','slot','pocket','profile'].includes(annotation?.type) ? annotation.type : 'hole';
    update({ operations: [...draft.operations, { ...annotation, id: crypto.randomUUID(), type, face: annotation?.face || '',
      subtype: linear ? 'crease' : annotation?.subtype, section: annotation?.section ?? null, x: annotation?.x ?? null, y: annotation?.y ?? null,
      diameter: annotation?.diameter ?? null, width: annotation?.width ?? null, depth: annotation?.depth ?? null,
      length: annotation?.length ?? null, through: annotation?.through ?? null, angle: annotation?.angle ?? 0,
      source: annotation?.source ? { ...annotation.source, annotation_id: annotation.id } : '', confirmed: {}, state: 'pending' }] });
  }
  async function action(kind) {
    setBusy(true); setError(''); setMessage('');
    try {
      if (kind === 'validate' && (!draft.frame.confirmed || !hasSource(draft.frame.source))) throw new Error('Confira o referencial e registre sua origem antes de validar a revisão.');
      const payload = kind === 'save' ? { piece_id: piece.id, revision: draft.revision, document: draft }
        : kind === 'material_save' ? { material: draft.material, aliases: draft.material.aliases || [] }
          : { piece_id: piece.id, revision: draft.revision };
      const result = await technicalWorkspace(kind, payload, sector);
      if (!mounted.current || loadedPiece.current !== piece.id) return;
      if (kind === 'material_save') {
        setMessage('Cadastro de material salvo. Vínculos ambíguos continuam sujeitos à conferência. Salve a revisão da peça para manter sua escolha.');
        const data = await technicalWorkspace('catalog', { batch_id: batchId, query: '' }, sector);
        if (mounted.current) setCatalog(catalogData(data));
      } else {
        setDraft(technicalDraft(piece, result)); setDirty(false); setJson(''); onSaved?.(result);
        setMessage(kind === 'validate' ? 'Revisão técnica validada pelo servidor. Materiais, veio e montagem mantêm seus próprios estados.' : 'Rascunho salvo. Confira o original e valide a revisão salva.');
      }
    } catch (cause) { if (mounted.current) setError(cause.message); }
    finally { if (mounted.current) setBusy(false); }
  }
  async function reload() {
    setBusy(true); setError('');
    try {
      const result = await technicalWorkspace('piece', { piece_id: piece.id }, sector);
      if (mounted.current) { setDraft(technicalDraft(piece, result)); setDirty(false); setJson(''); setMessage('Revisão atual carregada.'); onSaved?.(result); }
    } catch (cause) { if (mounted.current) setError(cause.message); }
    finally { if (mounted.current) setBusy(false); }
  }
  async function importFile(event) {
    const chosen = event.target.files?.[0]; event.target.value = '';
    if (!chosen) return;
    try {
      if (chosen.size > 2 * 1024 * 1024) throw new Error('O documento deve ter até 2 MB.');
      const data = checkedImport(JSON.parse(await chosen.text()));
      const imported = technicalDraft(piece, data);
      imported.revision = draft.revision; imported.validation = { validated: false };
      imported.operations = imported.operations.map(op => ({ ...op, state: 'pending', confirmed: {} }));
      imported.frame.confirmed = false;
      imported.material.state = imported.material.name ? 'approximate' : 'missing';
      imported.grain.state = 'unknown'; imported.edges = imported.edges.map(edge => ({ ...edge, state: 'pending' }));
      update(imported); setJson(''); setMessage('Documento importado como rascunho. Confira origem, face e parâmetros antes da validação.');
    } catch (cause) { setError(cause.message); }
  }
  function exportFile() {
    const url = URL.createObjectURL(new Blob([JSON.stringify(draft, null, 2)], { type: 'application/json' }));
    const link = window.document.createElement('a'); link.href = url; link.download = 'referencia-tecnica-peca.json'; link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  function applyJson() {
    try {
      const data = checkedImport(JSON.parse(json));
      update({ ...technicalDraft(piece, data), revision: draft.revision, validation: { validated: false } });
      setError(''); setMessage('JSON aplicado ao rascunho. O servidor conferirá parâmetros, vínculos e revisões ao salvar.');
    } catch (cause) { setError(cause.message); }
  }
  function applyTransform() {
    try {
      update(transformTechnicalSource(draft, dimensions, transform));
      setError(''); setMessage('Transformação aplicada às coordenadas. Confira a posição no desenho e confirme novamente os parâmetros afetados.');
    } catch (cause) { setError(cause.message); }
  }
  const references = [...new Map([...(draft.references || []), ...(catalog.files || [])].filter(item => item?.id).map(item => [item.id, item])).values()];
  const textureFiles = references.filter(item => /image\//.test(item.mime || item.content_type || '') || /\.(bmp|png|jpe?g|webp)$/i.test(item.original_name || item.relative_path || ''));
  const tabs = [['operations', 'Operações'], ['frame', 'Referencial'], ['material', 'Material e veio'], ['edges', 'Bordos'], ['references', 'Referências'], ['json', 'JSON avançado']];
  return <section className="min-w-0 space-y-3 rounded-xl border border-border p-3" aria-label="Conferência técnica da peça">
    <header className="flex flex-wrap items-start justify-between gap-2"><div><h3 className="font-bold">Referência técnica da peça</h3><p className="break-words text-xs text-muted-foreground">{piece.traceability_code || 'Sem etiqueta física'} · {piece.piece_name} · Revisão {draft.revision || 'nova'}</p></div><Button size="sm" variant="outline" disabled={busy} onClick={onClose}>Voltar ao 3D</Button></header>
    <p className="text-sm">Medidas estruturadas · {dimensions?.join(' × ') || 'Medidas indisponíveis'} mm</p>
    <p className="text-xs text-muted-foreground">Diâmetros e profundidades desconhecidos permanecem em branco. Uma marca do desenho pode ser uma anotação; sua espessura gráfica não define uma cavidade. A validação técnica é independente da montagem do móvel.</p>
    <div role="group" aria-label="Seções da referência técnica" className="flex flex-wrap gap-1">{tabs.map(([key, label]) => <Button key={key} size="sm" variant={tab === key ? 'default' : 'outline'} aria-pressed={tab === key} disabled={busy} onClick={() => { setTab(key); if (key === 'json') setJson(JSON.stringify(draft, null, 2)); }}>{label}</Button>)}</div>
    <fieldset disabled={busy} className="min-w-0 space-y-3"><legend className="sr-only">Parâmetros técnicos da ocorrência</legend>
      {tab === 'operations' && <div role="region" aria-label="Operações da peça" className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2"><p className="text-sm">{draft.operations.length} operação(ões) · {draft.annotations.length} anotação(ões)</p><Button variant="outline" size="sm" disabled={draft.operations.length >= 128} onClick={() => addOperation()}>Adicionar operação</Button></div>
        {!draft.operations.length && <p className="rounded-lg bg-secondary/40 p-3 text-sm">Nenhuma usinagem cadastrada. O modelo mantém a geometria pelas medidas. Associe uma fonte técnica ou cadastre uma operação conferida.</p>}
        {draft.operations.map((op, index) => <details key={op.id || index} open className="min-w-0 rounded-lg border border-border p-3">
          <summary className="cursor-pointer text-sm font-semibold">Operação {index + 1} · {op.type === 'hole' ? 'Furo' : op.type === 'slot' ? 'Rasgo' : op.type === 'pocket' ? 'Rebaixo' : 'Contorno'} · {op.state === 'validated' ? 'Parâmetros conferidos' : 'Conferência pendente'}</summary>
          <div className="mt-3 grid gap-3 sm:grid-cols-3">
            <label className={fieldClass}>Tipo<select className={selectClass} value={op.type} onChange={event => updateOperation(index, { type: event.target.value, state: 'pending', confirmed: {} })}><option value="hole">Furo</option><option value="slot">Rasgo</option><option value="pocket">Rebaixo</option><option value="profile">Contorno final</option></select></label>
            <div className="space-y-1"><label className={fieldClass}>Face de entrada<select className={selectClass} value={op.face || ''} onChange={event => parameter(index, 'face', event.target.value)}><option value="">Não confirmada</option><option value="A">Face A (+Z)</option><option value="B">Face B (−Z)</option><option value="X-">Topo X−</option><option value="X+">Topo X+</option><option value="Y-">Topo Y−</option><option value="Y+">Topo Y+</option></select></label><label className="flex items-center gap-2 text-xs"><input type="checkbox" aria-label={`Confirmar face da operação ${index + 1}`} checked={!!op.confirmed?.face} disabled={!op.face} onChange={event => confirm(index, 'face', event.target.checked)} />Face conferida</label></div>
            <label className={fieldClass}>Fonte do arquivo<select className={selectClass} value={typeof op.source === 'object' ? op.source?.file_id || '' : ''} onChange={event => { const reference = references.find(item => item.id === event.target.value); updateOperation(index, { source: reference ? { file_id: reference.id, hash: reference.sha256, revision: reference.revision, label: reference.relative_path || reference.original_name } : '', state: 'pending', confirmed: {} }); }}><option value="">Referência manual</option>{references.map(reference => <option key={reference.id} value={reference.id}>{reference.relative_path || reference.original_name} · r{reference.revision}</option>)}</select></label>
            <Parameter label="Posição X" name={`posição X da operação ${index + 1}`} value={op.x} hideConfirmation onChange={value => parameter(index, 'x', value)} />
            <Parameter label="Posição Y" name={`posição Y da operação ${index + 1}`} value={op.y} hideConfirmation onChange={value => parameter(index, 'y', value)} />
            <Parameter label="Profundidade" name={`profundidade da operação ${index + 1}`} value={op.depth} confirmed={op.confirmed?.depth} onChange={value => parameter(index, 'depth', value)} onConfirm={value => confirm(index, 'depth', value)} />
            {op.type === 'hole' ? <Parameter label="Diâmetro" name={`diâmetro da operação ${index + 1}`} value={op.diameter} confirmed={op.confirmed?.diameter} onChange={value => parameter(index, 'diameter', value)} onConfirm={value => confirm(index, 'diameter', value)} /> : <>
              <Parameter label="Largura" name={`largura da operação ${index + 1}`} value={op.width} confirmed={op.confirmed?.width} onChange={value => parameter(index, 'width', value)} onConfirm={value => confirm(index, 'width', value)} />
              <Parameter label="Comprimento" name={`comprimento da operação ${index + 1}`} value={op.length} confirmed={op.confirmed?.length} onChange={value => parameter(index, 'length', value)} onConfirm={value => confirm(index, 'length', value)} />
              <div className="space-y-1"><label className={fieldClass}>Extremidade<select className={selectClass} value={op.end_style || ''} onChange={event => parameter(index, 'end_style', event.target.value || null)}><option value="">Não informada</option><option value="square">Quadrada</option><option value="round">Redonda</option></select></label><label className="flex items-center gap-2 text-xs"><input type="checkbox" aria-label={`Confirmar extremidade da operação ${index + 1}`} disabled={!op.end_style} checked={!!op.confirmed?.end_style} onChange={event => confirm(index, 'end_style', event.target.checked)} />Perfil conferido</label></div>
              <Parameter label="Ângulo" unit="graus" name={`ângulo da operação ${index + 1}`} value={op.angle} confirmed={op.confirmed?.angle} onChange={value => parameter(index, 'angle', value)} onConfirm={value => confirm(index, 'angle', value)} />
            </>}
          </div>
          {(!op.source || typeof op.source === 'string') && <label className={`${fieldClass} mt-3`}>Origem e revisão da operação<Input value={sourceText(op.source)} maxLength={500} placeholder="Desenho cotado, medição ou regra técnica conferida" onChange={event => updateOperation(index, { source: event.target.value, confirmed: {}, state: 'pending' })} /></label>}
          {op.source?.hash && <p className="mt-2 break-all text-xs text-muted-foreground">Fonte · {op.source.label || op.source.name || op.source.file_id} · SHA-256 {op.source.hash}</p>}
          {Array.isArray(op.path) && op.path.length > 0 && <div className="mt-2 space-y-1"><p className="text-xs">Trajeto com {op.path.length} ponto(s). Edite e confira as coordenadas no JSON avançado.</p><label className="flex items-center gap-2 text-xs"><input type="checkbox" checked={!!op.confirmed?.path} aria-label={`Confirmar trajeto da operação ${index + 1}`} onChange={event => confirm(index, 'path', event.target.checked)} />Trajeto conferido na fonte</label></div>}
          {op.segments && <label className="mt-2 flex items-center gap-2 text-xs"><input type="checkbox" checked={!!op.confirmed?.curves} onChange={event => confirm(index, 'curves', event.target.checked)} />Linhas, arcos e raios conferidos na fonte (edite no JSON avançado).</label>}
          {op.roundover && <label className="mt-2 flex items-center gap-2 text-xs"><input type="checkbox" checked={!!op.confirmed?.roundover} onChange={event => confirm(index, 'roundover', event.target.checked)} />Seção circular e raio de arredondamento na espessura conferidos.</label>}
          {op.type === 'slot' && <div className="mt-2 space-y-2"><label className={fieldClass}>Seção do sulco<select className={selectClass} value={op.section || ''} onChange={event => parameter(index, 'section', event.target.value || null)}><option value="">Pendente</option><option value="rectangular">Retangular</option><option value="v">Em V, extremidades retas</option></select></label><label className="flex items-center gap-2 text-xs"><input type="checkbox" checked={!!op.confirmed?.section} disabled={!op.section} onChange={event => confirm(index, 'section', event.target.checked)} />Seção conferida na referência</label></div>}
          {op.type === 'profile' && <label className="mt-2 flex items-center gap-2 text-xs"><input type="checkbox" checked={op.purpose === 'final_outline' && !!op.confirmed?.profile} onChange={event => updateOperation(index, { purpose: event.target.checked ? 'final_outline' : null, state: 'pending', confirmed: { ...op.confirmed, profile: event.target.checked } })} />Este contorno representa o perfil final da peça.</label>}
          <div className="mt-3 flex flex-wrap items-center gap-3">
            <label className="flex items-center gap-2 text-xs"><input type="checkbox" aria-label={`Confirmar posição da operação ${index + 1}`} disabled={op.x == null || op.y == null} checked={!!op.confirmed?.position} onChange={event => confirm(index, 'position', event.target.checked)} />Posição XY conferida</label>
            <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={!!op.through} onChange={event => parameter(index, 'through', event.target.checked)} />Passante</label>
            <label className="flex items-center gap-2 text-xs"><input type="checkbox" aria-label={`Confirmar tipo cego ou passante da operação ${index + 1}`} checked={!!op.confirmed?.through} onChange={event => confirm(index, 'through', event.target.checked)} />Tipo cego/passante conferido</label>
            {op.type === 'slot' && <label className="flex items-center gap-2 text-xs"><input type="checkbox" aria-label={`Confirmar sobrecurso da operação ${index + 1}`} checked={!!op.confirmed?.overrun} onChange={event => confirm(index, 'overrun', event.target.checked)} />Sobrecurso além da face documentado e conferido</label>}
            <Button size="sm" variant="outline" disabled={technicalOperationIssues(op, dimensions).length > 0} onClick={() => updateOperation(index, { state: 'validated' })}>Concluir conferência da operação</Button>
            <Button size="sm" variant="outline" onClick={() => update({ operations: draft.operations.filter((_, i) => i !== index) })}>Remover operação</Button>
          </div>
          {technicalOperationIssues(op, dimensions).length > 0 && <details className="mt-2 text-xs text-muted-foreground"><summary className="cursor-pointer">Conferências pendentes desta operação</summary><ul className="mt-1 list-disc space-y-1 pl-4">{technicalOperationIssues(op, dimensions).map(issue => <li key={issue}>{issue}</li>)}</ul></details>}
        </details>)}
        {draft.annotations.length > 0 && <details className="rounded-lg border border-border p-3"><summary className="cursor-pointer text-sm font-semibold">Marcações do desenho · parâmetros técnicos pendentes</summary><div className="mt-2 space-y-2">{draft.annotations.map((annotation, index) => <div key={annotation.id || index} className="flex flex-wrap items-center justify-between gap-2 rounded-md bg-secondary/40 p-2"><p className="text-xs">{annotation.label || `Marcação ${index + 1}`} · X {annotation.x ?? '—'} / Y {annotation.y ?? '—'} mm</p><Button size="sm" variant="outline" onClick={() => addOperation(annotation)}>Cadastrar parâmetros da marcação</Button></div>)}</div></details>}
      </div>}
      {tab === 'frame' && <div role="region" aria-label="Referencial técnico" className="space-y-3">
        <p className="rounded-lg bg-secondary/40 p-3 text-sm">Convenção desta referência: milímetros, origem no canto inferior esquerdo da face A, X para a direita, Y para cima e Z na espessura. A face A fica em +Z; a face B em −Z. Confira a correspondência com o exportador e registre a transformação antes de confirmar.</p>
        <p className="text-sm text-amber-700 dark:text-amber-300">A face B pode exigir uma transformação própria. Girar a câmera não espelha a peça nem confirma a convenção da máquina.</p>
        <div className="space-y-3 rounded-lg border border-border p-3"><h4 className="text-sm font-semibold">Transformação das coordenadas da fonte</h4><div className="grid gap-3 sm:grid-cols-2"><label className={fieldClass}>Origem da fonte<select className={selectClass} value={transform.source_origin} onChange={event => setTransform(value => ({ ...value, source_origin: event.target.value }))}><option value="">Escolha após conferir a fonte</option><option value="top-left">Canto superior esquerdo</option><option value="bottom-left">Canto inferior esquerdo</option></select></label><label className={fieldClass}>Rotação da fonte<select className={selectClass} value={transform.rotation_degrees} onChange={event => setTransform(value => ({ ...value, rotation_degrees: Number(event.target.value) }))}>{[0, 90, 180, 270].map(value => <option key={value} value={value}>{value}°</option>)}</select></label></div><div className="flex flex-wrap gap-3"><label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={transform.mirror_x} onChange={event => setTransform(value => ({ ...value, mirror_x: event.target.checked }))} />Espelhar coordenada X</label><label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={transform.mirror_y} onChange={event => setTransform(value => ({ ...value, mirror_y: event.target.checked }))} />Espelhar coordenada Y</label></div><p className="text-xs text-muted-foreground">A transformação altera as coordenadas e trajetos das faces A/B do rascunho. Valores nativos e fonte são preservados. Confira a face de cada operação antes de aplicar.</p><Button size="sm" variant="outline" disabled={!dimensions || !transform.source_origin} onClick={applyTransform}>Aplicar transformação à fonte</Button></div>
        {draft.frame.dimension_conflict && <p role="alert" className="rounded-lg border border-amber-500/30 p-3 text-sm">As medidas após a transformação divergem das medidas estruturadas. Confira a orientação antes de validar.</p>}
        <label className={fieldClass}>Origem e transformação conferidas<textarea className="min-h-24 w-full rounded-md border border-input bg-background p-2" maxLength={1000} value={sourceText(draft.frame.source)} placeholder="Fonte, revisão, origem da máquina e transformação aplicada às coordenadas" onChange={event => update({ frame: { ...draft.frame, source: event.target.value, confirmed: false } })} /></label>
        <label className="flex items-start gap-2 text-sm"><input type="checkbox" className="mt-1" checked={!!draft.frame.confirmed} disabled={!hasSource(draft.frame.source) || !!draft.frame.dimension_conflict} onChange={event => update({ frame: { ...draft.frame, confirmed: event.target.checked } })} />Conferi unidade, origem, eixos, faces e a transformação para esta ocorrência.</label>
      </div>}
      {tab === 'material' && <div role="region" aria-label="Material, aparência e veio" className="space-y-4">
        <label className={fieldClass}>Material cadastrado<select className={selectClass} value={draft.material.id || ''} onChange={event => { const material = catalog.materials.find(item => item.id === event.target.value); if (material) update({ material: clone(material) }); }}><option value="">Cadastro da ocorrência</option>{catalog.materials.map(material => <option key={material.id} value={material.id}>{material.name || material.description} · r{material.revision ?? '—'}</option>)}</select></label>
        <div className="grid gap-3 sm:grid-cols-2">
          {[["name", 'Descrição completa do material'], ['code', 'Código do material'], ['manufacturer', 'Fabricante'], ['pattern', 'Padrão'], ['line', 'Linha'], ['finish', 'Acabamento']].map(([key, label]) => <label className={fieldClass} key={key}>{label}<Input value={draft.material[key] || ''} maxLength={500} onChange={event => updateMaterial({ [key]: event.target.value })} /></label>)}
          <label className={fieldClass}>Cor base aproximada<input className="h-9 w-full rounded-md border border-input bg-background p-1" type="color" value={/^#[a-f0-9]{6}$/i.test(draft.material.base_color || '') ? draft.material.base_color : '#d1d5db'} onChange={event => updateMaterial({ base_color: event.target.value })} /></label>
          <label className={fieldClass}>Rugosidade (0 a 1)<Input type="number" min="0" max="1" step="0.01" value={draft.material.roughness ?? ''} onChange={event => updateMaterial({ roughness: numberOrNull(event.target.value) })} /></label>
          <label className={fieldClass}>Amostra de aparência<select className={selectClass} value={draft.material.texture_file_id || ''} onChange={event => updateMaterial({ texture_file_id: event.target.value || null, texture_authorized: false })}><option value="">Amostra não cadastrada</option>{textureFiles.map(reference => <option key={reference.id} value={reference.id}>{reference.relative_path || reference.original_name} · r{reference.revision}</option>)}</select></label>
          <label className={fieldClass}>Origem da aparência<Input value={draft.material.texture_source || ''} maxLength={500} placeholder="Fornecedor, amostra real ou referência autorizada" onChange={event => updateMaterial({ texture_source: event.target.value })} /></label>
          <label className={fieldClass}>Origem do cadastro de material<Input value={sourceText(draft.material.source)} maxLength={500} placeholder="Cadastro ou amostra técnica conferidos" onChange={event => updateMaterial({ source: event.target.value })} /></label>
          <label className={fieldClass}>Largura física da amostra (mm)<Input type="number" step="any" min="0" value={draft.material.texture_width_mm ?? ''} onChange={event => updateMaterial({ texture_width_mm: numberOrNull(event.target.value) })} /></label>
          <label className={fieldClass}>Altura física da amostra (mm)<Input type="number" step="any" min="0" value={draft.material.texture_height_mm ?? ''} onChange={event => updateMaterial({ texture_height_mm: numberOrNull(event.target.value) })} /></label>
          <label className={fieldClass}>Eixo do veio na imagem (graus)<Input type="number" step="any" value={draft.material.grain_axis_degrees ?? ''} onChange={event => updateMaterial({ grain_axis_degrees: numberOrNull(event.target.value) })} /></label>
        </div>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={!!draft.material.texture_authorized} disabled={!draft.material.texture_file_id || !draft.material.texture_source} onChange={event => updateMaterial({ texture_authorized: event.target.checked })} />Uso da amostra autorizado pela origem indicada.</label>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={draft.material.state === 'validated'} disabled={!draft.material.name || !hasSource(draft.material.source) || (!draft.material.texture_file_id && !/^#[a-f0-9]{6}$/i.test(draft.material.base_color || '')) || (!!draft.material.texture_file_id && (!draft.material.texture_source || !draft.material.texture_authorized || !(draft.material.texture_width_mm > 0) || !(draft.material.texture_height_mm > 0) || draft.material.grain_axis_degrees == null))} onChange={event => updateMaterial({ state: event.target.checked ? 'validated' : 'approximate' })} />Material e aparência conferidos para este cadastro.</label>
        <label className={fieldClass}>Aliases exatos conferidos · um por linha<textarea className="min-h-20 w-full rounded-md border border-input bg-background p-2" value={(draft.material.aliases || []).join('\n')} onChange={event => updateMaterial({ aliases: event.target.value.split('\n').filter(value => value.trim()) })} /></label>
        <p className="text-xs text-muted-foreground">Qualificadores como 2F, EW e Ultra permanecem na identidade do material. Cor de tela é uma aproximação. A amostra e o sentido do veio têm conferências independentes.</p>
        <Button size="sm" variant="outline" onClick={() => void action('material_save')}>Salvar na biblioteca de materiais</Button>
        <fieldset className="space-y-3 rounded-lg border border-border p-3"><legend className="px-1 font-semibold">Sentido do veio desta ocorrência</legend>
          <div className="grid gap-3 sm:grid-cols-3"><label className={fieldClass}>Direção<select className={selectClass} value={draft.grain.mode} onChange={event => updateGrain({ mode: event.target.value, angle_degrees: event.target.value === 'longitudinal' ? 0 : event.target.value === 'transverse' ? 90 : null })}><option value="unknown">Não informado</option><option value="none">Sem veio</option><option value="longitudinal">Longitudinal (X)</option><option value="transverse">Transversal (Y)</option><option value="angle">Ângulo informado</option></select></label>
            <label className={fieldClass}>Ângulo na peça (graus)<Input type="number" step="any" disabled={draft.grain.mode !== 'angle'} value={draft.grain.angle_degrees ?? ''} onChange={event => updateGrain({ angle_degrees: numberOrNull(event.target.value) })} /></label>
            <label className={fieldClass}>Origem da direção<Input value={sourceText(draft.grain.source)} maxLength={500} onChange={event => updateGrain({ source: event.target.value })} placeholder="Exportação, legenda ou conferência técnica" /></label></div>
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={draft.grain.state === 'validated'} disabled={draft.grain.mode === 'unknown' || !hasSource(draft.grain.source) || (draft.grain.mode === 'angle' && draft.grain.angle_degrees == null)} onChange={event => updateGrain({ state: event.target.checked ? 'validated' : 'unknown' })} />Sentido conferido para esta peça.</label>
        </fieldset>
      </div>}
      {tab === 'edges' && <div role="region" aria-label="Bordos da peça" className="space-y-3">
        <p className="text-sm">B1 é uma referência de bordo conforme a legenda da fonte. Seu número não determina automaticamente espessura, cor ou material da fita.</p>
        {['X-', 'X+', 'Y-', 'Y+'].map(side => { const edge = draft.edges.find(item => item.side === side); const patch = value => update({ edges: draft.edges.map(item => item.side === side ? { ...item, ...value, state: value.state || 'pending' } : item) }); return <div key={side} className="space-y-2 rounded-lg border border-border p-3"><label className="flex items-center gap-2 text-sm font-semibold"><input type="checkbox" checked={!!edge} onChange={event => update({ edges: event.target.checked ? [...draft.edges, { side, state: 'pending', source: '', material: {}, width_mm: null, thickness_mm: null }] : draft.edges.filter(item => item.side !== side) })} />Bordo {side}</label>{edge && <>
          <div className="grid gap-3 sm:grid-cols-3"><label className={fieldClass}>Origem do bordo {side}<Input value={sourceText(edge.source)} onChange={event => patch({ source: event.target.value })} /></label><label className={fieldClass}>Largura da fita {side} (mm)<Input type="number" step="any" value={edge.width_mm ?? ''} onChange={event => patch({ width_mm: numberOrNull(event.target.value) })} /></label><label className={fieldClass}>Espessura da fita {side} (mm)<Input type="number" step="any" value={edge.thickness_mm ?? ''} onChange={event => patch({ thickness_mm: numberOrNull(event.target.value) })} /></label><label className={fieldClass}>Material da fita {side}<Input value={edge.material?.name || ''} onChange={event => patch({ material: { ...edge.material, name: event.target.value } })} /></label><label className={fieldClass}>Cor da fita {side}<input type="color" className="h-9 w-full rounded-md border border-input p-1" value={/^#[a-f0-9]{6}$/i.test(edge.material?.base_color || '') ? edge.material.base_color : '#d1d5db'} onChange={event => patch({ material: { ...edge.material, base_color: event.target.value } })} /></label></div>
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={edge.state === 'validated'} disabled={!hasSource(edge.source) || !(edge.width_mm > 0) || !(edge.thickness_mm > 0)} onChange={event => patch({ state: event.target.checked ? 'validated' : 'pending' })} />Lado, material e dimensões de bordo conferidos.</label>
        </>}</div>; })}
      </div>}
      {tab === 'references' && <div role="region" aria-label="Fontes da peça">{dirty ? <p className="rounded-lg bg-secondary/40 p-3 text-sm">Salve o rascunho antes de aplicar propostas de uma referência. A biblioteca permanece disponível pelo acesso de referências do 3D.</p> : <PieceReferenceLibrary piece={piece} sector={sector} onChanged={result => { if (result?.schema_version === 1 || result?.document?.schema_version === 1) { setDraft(technicalDraft(piece, result)); setDirty(false); onSaved?.(result); } }} />}</div>}
      {tab === 'json' && <div role="region" aria-label="Documento técnico JSON" className="space-y-2"><p className="text-xs text-muted-foreground">Use coordenadas em mm e a ocorrência física atual. Perfis, trajetos e materiais por face podem ser conferidos neste documento. O servidor verifica o escopo e a revisão ao salvar.</p><textarea aria-label="JSON técnico editável" spellCheck={false} className="min-h-80 w-full rounded-md border border-input bg-background p-3 font-mono text-xs" value={json} onChange={event => setJson(event.target.value)} /><Button variant="outline" onClick={applyJson}>Aplicar JSON ao rascunho</Button></div>}
    </fieldset>
    {error && <p role="alert" className="rounded-lg border border-red-500/30 p-3 text-sm">{error}</p>}
    {message && <p role="status" className="rounded-lg border border-blue-500/30 p-3 text-sm">{message}</p>}
    {busy && <p role="status" className="text-sm">Conferindo revisão técnica…</p>}
    <input ref={file} type="file" accept=".json,application/json" className="sr-only" aria-label="Documento técnico para importar" onChange={importFile} />
    <footer className="flex flex-wrap gap-2 border-t border-border pt-3">
      <Button disabled={busy} onClick={() => void action('save')}>Salvar rascunho técnico</Button>
      <Button variant="outline" disabled={busy || dirty || !draft.revision || draft.validation?.validated} onClick={() => void action('validate')}>Validar revisão salva</Button>
      <Button variant="outline" disabled={busy} onClick={() => file.current?.click()}>Importar JSON técnico</Button>
      <Button variant="outline" disabled={busy} onClick={exportFile}>Exportar JSON técnico</Button>
      <Button variant="outline" disabled={busy} onClick={() => void reload()}>Recarregar revisão</Button>
      {dirty && <p className="self-center text-xs text-muted-foreground">Alterações locais ainda não salvas.</p>}
    </footer>
  </section>;
}
