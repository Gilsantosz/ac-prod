import { useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { assemblyDraft, assemblySavePayload } from '@/lib/pieceAssemblyModel.mjs';
import { assemblyWorkspace } from '@/lib/pieceAssemblyService';
import { searchMobilePieces } from '@/lib/mobilePieceSearchService';

export default function AssemblyEditor({ piece, document, sector, onSaved, onClose }) {
  const [draft, setDraft] = useState(() => assemblyDraft(piece, document));
  const [dirty, setDirty] = useState(!document);
  const [query, setQuery] = useState('');
  const [choices, setChoices] = useState([]);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [share, setShare] = useState('');
  const file = useRef(null);
  const update = patch => { setDraft(value => ({ ...value, ...patch, validated: false })); setShare(''); setDirty(true); };
  const updatePart = (index, patch) => update({ parts: draft.parts.map((part, i) => i === index ? { ...part, ...patch } : part) });
  async function action(kind) {
    setBusy(true); setMessage(''); setShare('');
    try {
      const payload = kind === 'save' ? assemblySavePayload(draft) : { id: draft.id, version: draft.version };
      const result = await assemblyWorkspace(kind, payload, sector);
      if (kind === 'share') {
        const url = new URL(`${import.meta.env.BASE_URL}guia-montagem`, window.location.origin);
        url.hash = new URLSearchParams({ acesso: result.token }).toString();
        setShare(url.href); setMessage('Acesso autorizado por sete dias. Compartilhe somente com o responsável por esta montagem.');
      } else {
        setDraft(assemblyDraft(piece, result)); onSaved(result); setDirty(false);
        setMessage(kind === 'validate' ? 'Montagem validada.' : kind === 'revoke' ? 'Todos os acessos externos desta montagem foram revogados.' : 'Rascunho salvo. Confira a montagem e valide para liberar o guia.');
      }
    } catch (error) { setMessage(error.message); }
    finally { setBusy(false); }
  }
  async function find() {
    setBusy(true); setMessage('');
    try {
      const result = await searchMobilePieces({ query: query.trim(), filters: {}, limit: 20, offset: 0, sectorId: sector.id });
      setChoices(result.rows || []);
    } catch (error) { setMessage(error.message); }
    finally { setBusy(false); }
  }
  async function importFile(event) {
    const chosen = event.target.files?.[0]; event.target.value = '';
    if (!chosen) return;
    try {
      if (chosen.size > 2 * 1024 * 1024) throw new Error('O JSON deve ter até 2 MB.');
      const data = JSON.parse(await chosen.text());
      const payload = assemblySavePayload({ ...data, id: draft.id, version: draft.version });
      update({ ...payload, parts: payload.parts.map(part => ({ ...part, piece: { id: part.piece_id, piece_name: part.piece_id } })) });
      setMessage('Composição importada como rascunho. O servidor conferirá cada ocorrência, pedido, setor e medida ao salvar.');
    } catch (error) { setMessage(error.message); }
  }
  function exportFile() {
    try {
      const data = assemblySavePayload(draft);
      const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }));
      const link = window.document.createElement('a'); link.href = url; link.download = 'composicao-montagem.json'; link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (error) { setMessage(error.message); }
  }
  return <section className="space-y-3 rounded-xl border border-border p-3" aria-label="Cadastro de montagem">
    <div className="flex flex-wrap items-center justify-between gap-2"><h3 className="font-bold">Composição do módulo · Rascunho</h3><Button size="sm" variant="outline" onClick={onClose}>Voltar ao 3D</Button></div>
    <p className="text-xs text-muted-foreground">X para a direita, Y para cima e Z para a frente. Olhando o móvel de frente, a posição é o centro da peça, em mm. Rotações XYZ em graus. Confira a origem e todas as posições antes de validar.</p>
    <div className="grid gap-3 sm:grid-cols-3">
      <label className="text-sm">Nome do módulo<Input disabled={busy} value={draft.name} maxLength={120} onChange={e => update({ name: e.target.value })} /></label>
      <label className="text-sm">Ambiente autorizado<Input disabled={busy} value={draft.environment} maxLength={200} onChange={e => update({ environment: e.target.value })} /></label>
      <label className="text-sm">Origem da montagem<Input disabled={busy} value={draft.source} maxLength={500} placeholder="Projeto ou medição conferida pelo responsável" onChange={e => update({ source: e.target.value })} /></label>
    </div>
    <fieldset disabled={busy} className="space-y-3 min-w-0">
      <legend className="sr-only">Ocorrências e coordenadas</legend>
      {draft.parts.map((part, index) => <div className="rounded-lg border border-border p-3 space-y-2" key={part.piece_id}>
        <div className="flex justify-between gap-2"><strong className="text-sm break-all">{part.piece?.piece_name || part.piece_id} · {part.piece?.traceability_code || part.piece_id}</strong><Button size="sm" variant="outline" disabled={draft.parts.length === 1} onClick={() => update({ parts: draft.parts.filter((_, i) => i !== index) })}>Remover</Button></div>
        <div className="grid grid-cols-3 gap-2 sm:grid-cols-6">{[['position', 'X (mm)'], ['position', 'Y (mm)'], ['position', 'Z (mm)'], ['rotation', 'Rot. X (°)'], ['rotation', 'Rot. Y (°)'], ['rotation', 'Rot. Z (°)']].map(([key, label], axis) => <label className="min-w-0 text-xs" key={label}>{label}<Input type="number" step="any" value={part[key][axis % 3]} onChange={e => updatePart(index, { [key]: part[key].map((v, j) => j === axis % 3 ? Number(e.target.value) : v) })} /></label>)}</div>
        <label className="block text-sm">Localização conferida<Input value={part.location} maxLength={300} placeholder="Ex.: lado direito, olhando o móvel de frente" onChange={e => updatePart(index, { location: e.target.value })} /></label>
      </div>)}
      <div className="flex flex-wrap items-end gap-2"><label className="grow text-sm">Adicionar ocorrência por etiqueta ou referência<Input value={query} onChange={e => setQuery(e.target.value)} /></label><Button variant="outline" disabled={!query.trim()} onClick={find}>Buscar peça</Button></div>
      {choices.map(candidate => <Button key={candidate.id} variant="outline" className="h-auto max-w-full whitespace-normal text-left" disabled={draft.parts.some(part => part.piece_id === candidate.id)} onClick={() => { update({ parts: [...draft.parts, { piece: candidate, piece_id: candidate.id, position: [0, 0, 0], rotation: [0, 0, 0], location: '' }] }); setChoices([]); }}>{candidate.piece_name} · {candidate.traceability_code || 'Sem código físico'} · Pedido {candidate.order_number}</Button>)}
      <input ref={file} type="file" accept=".json,application/json" className="sr-only" aria-label="Arquivo de composição" onChange={importFile} />
      <div className="flex flex-wrap gap-2"><Button variant="outline" onClick={() => file.current?.click()}>Importar composição JSON</Button><Button variant="outline" onClick={exportFile}>Exportar composição JSON</Button><Button onClick={() => action('save')}>Salvar rascunho</Button>
        <Button variant="outline" disabled={!draft.id || dirty || draft.validated} onClick={() => action('validate')}>Validar versão salva</Button>
        <Button variant="outline" disabled={dirty || !draft.validated} onClick={() => action('share')}>Gerar acesso ao guia</Button>
        <Button variant="outline" disabled={!draft.id} onClick={() => action('revoke')}>Revogar acessos</Button></div>
    </fieldset>
    {busy && <p role="status">Conferindo montagem…</p>}
    {message && <p role="status" className="text-sm">{message}</p>}
    {share && <label className="block text-sm">Link autorizado do guia<Input readOnly value={share} onFocus={e => e.target.select()} /></label>}
  </section>;
}
