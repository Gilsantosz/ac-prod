import { lazy, Suspense, useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Button } from '@/components/ui/button';
import { usePageAccess } from '@/hooks/usePageAccess';
import { assemblyWorkspace } from '@/lib/pieceAssemblyService';
import { pieceBoxDimensions } from '@/lib/pieceAssemblyModel.mjs';
import AssemblyEditor from './AssemblyEditor';
const PieceScene = lazy(() => import('./PieceScene'));

export function AssemblyView({ piece, document, onDetails, external = false }) {
  const [selected, setSelected] = useState(piece.id);
  const [mode, setMode] = useState(document?.validated ? 'assembled' : 'isolated');
  const [separation, setSeparation] = useState(200);
  const [transparent, setTransparent] = useState(false);
  const single = useMemo(() => [{ piece, position: [0, 0, 0], rotation: [0, 0, 0], location: '' }], [piece]);
  const parts = document?.validated ? document.parts : single;
  const current = parts.find(part => part.piece.id === selected) || parts[0];
  if (!current || !pieceBoxDimensions(current.piece)) return <p role="status" className="p-4 text-sm">Medidas válidas não disponíveis para gerar o 3D desta ocorrência. Consulte o detalhamento e confira o cadastro.</p>;
  return <section className="grid min-w-0 gap-4 lg:grid-cols-[minmax(0,1fr)_240px]" aria-label="Visualização 3D da peça">
    <div className="space-y-3 min-w-0">
      <div className="flex flex-wrap gap-2">
        <Button variant={mode === 'isolated' ? 'default' : 'outline'} size="sm" onClick={() => setMode('isolated')}>Ver peça isolada</Button>
        {document?.validated && <><Button variant={mode === 'assembled' ? 'default' : 'outline'} size="sm" onClick={() => setMode('assembled')}>Montada</Button><Button variant={mode === 'exploded' ? 'default' : 'outline'} size="sm" onClick={() => setMode('exploded')}>Explodida</Button></>}
      </div>
      {mode === 'exploded' && <label className="block text-sm">Separação da vista explodida · {separation} mm<input aria-label="Separação da vista explodida" type="range" min="0" max="1500" step="10" value={separation} onChange={e => setSeparation(Number(e.target.value))} className="block w-full" /></label>}
      {document?.validated && mode !== 'isolated' && <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={transparent} onChange={e => setTransparent(e.target.checked)} />Outras peças transparentes</label>}
      <Suspense fallback={<p role="status">Preparando visualização 3D…</p>}><PieceScene parts={parts} selectedId={current.piece.id} onSelect={setSelected} isolated={mode === 'isolated'} transparent={transparent} separation={mode === 'exploded' ? separation : 0} /></Suspense>
    </div>
    <aside className="space-y-3 rounded-xl border border-border p-3 min-w-0">
      <p className="text-xs font-semibold text-primary">▣ Peça selecionada · contorno azul</p>
      <h3 className="font-bold break-words">{current.piece.piece_name || 'Peça'}</h3>
      <p className="font-mono text-sm break-all">{current.piece.traceability_code || 'Sem código físico'}</p>
      <p className="text-sm">{pieceBoxDimensions(current.piece).join(' × ')} mm</p>
      <p className="text-sm">{current.piece.material || 'Material não informado'}</p>
      <p className="text-xs text-muted-foreground">Geometria simplificada pelas medidas. Material aproximado. Confira recortes e operações no desenho original.</p>
      {document?.validated ? <><p className="text-sm font-semibold">{document.name} · {document.environment}</p><p className="text-sm">{current.location}</p><p className="text-xs text-muted-foreground">Montagem validada · versão {document.version}{document.validated_at && ` · ${new Date(document.validated_at).toLocaleDateString('pt-BR')}`}</p></> : <p role="status" className="text-sm text-amber-700 dark:text-amber-300">Posição no móvel ainda não cadastrada{document ? ' ou com validação pendente' : ''}.</p>}
      {document?.validated && <label className="block text-sm">Selecionar ocorrência<select aria-label="Selecionar ocorrência" className="block w-full rounded-md border border-border bg-background p-2 text-sm" value={current.piece.id} onChange={e => setSelected(e.target.value)}>{parts.map(part => <option key={part.piece.id} value={part.piece.id}>{part.piece.traceability_code || part.piece.id} · {part.piece.piece_name}</option>)}</select></label>}
      {onDetails && <Button size="sm" variant="outline" onClick={() => onDetails(current.piece)}>Detalhes da peça</Button>}
      {external && <p className="text-xs text-muted-foreground">As instruções correspondem à versão autorizada deste módulo.</p>}
    </aside>
  </section>;
}

export default function PieceAssemblyPanel({ piece, sector, onDetails }) {
  const { canEdit } = usePageAccess('/pcp');
  const client = useQueryClient();
  const [editor, setEditor] = useState(false);
  const queryKey = ['piece-assembly', sector?.accountId, sector?.id, sector?.generation, piece.id];
  const query = useQuery({ queryKey, queryFn: ({ signal }) => assemblyWorkspace('piece', { piece_id: piece.id }, sector, signal), retry: false, staleTime: 30000 });
  return <div className="space-y-3 min-w-0">
    {query.isPending && <p role="status" className="text-sm">Conferindo vínculo de montagem…</p>}
    {query.error && <p role="alert" className="text-sm">{query.error.message} <Button variant="link" onClick={() => query.refetch()}>Tentar novamente</Button></p>}
    {editor ? <AssemblyEditor piece={piece} document={query.data} sector={sector} onSaved={data => {
      client.setQueryData(queryKey, data);
      // Every occurrence can resolve to the same module. Refresh them together after a revision.
      void client.invalidateQueries({ queryKey: ['piece-assembly', sector?.accountId, sector?.id, sector?.generation] });
    }} onClose={() => setEditor(false)} /> : <>
      <AssemblyView key={`${piece.id}:${query.data?.id}:${query.data?.version}`} piece={piece} document={query.error ? null : query.data} onDetails={onDetails} />
      {canEdit && !query.isPending && !query.error && <Button variant="outline" onClick={() => setEditor(true)}>Cadastrar / importar e validar montagem</Button>}
    </>}
  </div>;
}
