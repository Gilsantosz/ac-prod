import { useQuery } from '@tanstack/react-query';
import { Layers3 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { constructionFamily } from '@/lib/pieceConstructionModel.mjs';
import { loadPieceConstruction } from '@/lib/pieceConstructionService';

const dimensions = value => value?.every(n => n > 0) ? value.map(n => n.toLocaleString('pt-BR', { maximumFractionDigits: 2 })).join(' × ') + ' mm' : 'Não informadas';

export default function PieceConstructionDetails({ piece, sector, fallbackPiece, replacementOrderId }) {
  const family = constructionFamily(piece);
  const sourcePiece = { ...piece, pcp_import_batch_id: piece.pcp_import_batch_id || fallbackPiece?.pcp_import_batch_id };
  const enabled = Boolean(family && sector?.id && sourcePiece.pcp_import_batch_id && !replacementOrderId);
  const query = useQuery({
    queryKey: ['piece-construction', sector?.accountId, sector?.id, sector?.generation, piece.id,
      sourcePiece.pcp_import_batch_id, piece.source_import_id, piece.source_row, piece.updated_at],
    queryFn: ({ signal }) => loadPieceConstruction(sourcePiece, sector, signal), enabled, retry: false, staleTime: 30000,
  });
  if (!family || replacementOrderId) return null;
  const result = query.data;
  return <section className="piece-reference-panel mt-3" aria-label="Conjunto montado e componentes separados">
    <h4><Layers3 aria-hidden="true" />Conjunto e componentes</h4>
    {query.isFetching && <p role="status" className="piece-reference-source">Conferindo a composição no PCP…</p>}
    {query.isError ? <div className="piece-reference-source"><p role="status">{query.error.message}</p><Button variant="link" size="sm" onClick={() => query.refetch()}>Tentar novamente</Button></div>
      : result ? <>
        <div className="grid gap-2 rounded-lg bg-muted/40 p-3 text-sm sm:grid-cols-2"><div><span className="text-muted-foreground">Este registro</span><p className="font-semibold">{result.role}</p></div><div><span className="text-muted-foreground">Composição {result.label}</span><p className="font-semibold">{result.expected}</p></div></div>
        {result.role === 'Produto montado' && <p className="piece-reference-source">Medidas do produto: <strong>{dimensions(result.dimensions)}</strong></p>}
        {result.ambiguous && <p className="mt-2 text-sm text-amber-800 dark:text-amber-200">Há {result.groups.length} conjuntos compatíveis. As medidas repetidas não confirmam qual pertence a este produto.</p>}
        {result.match === 'dimensions' && <p className="piece-reference-source">Correspondência por medidas no mesmo pedido. Confira o vínculo antes de utilizar os códigos de outro componente.</p>}
        {!result.groups.length && <p className="piece-reference-source">Nenhum conjunto foi identificado com os dados disponíveis. Confira a origem dos componentes no PCP.</p>}
        {result.groups.map(group => <details key={group.key} open={result.groups.length === 1} className="mt-3 rounded-lg border border-border/60 p-3">
          <summary className="cursor-pointer text-sm font-semibold">Referência {group.reference} · {group.complete ? 'Composição identificada' : 'Composição a conferir'}</summary>
          {group.mounted.map(product => <div key={product.row} className="mt-3 rounded-lg bg-muted/40 p-3 text-sm"><strong>Produto montado</strong><p className="break-all">{product.item} · {dimensions(product.dimensions)}</p></div>)}
          {!group.mounted.length && <p className="piece-reference-source">Conjunto {result.label}: {group.thickness} mm de espessura prevista. Medida final e código do produto dependem da origem do produto montado.</p>}
          <h5 className="mt-3 text-sm font-semibold">Componentes separados</h5>
          <div className="mt-2 grid gap-2 sm:grid-cols-2">{group.components.map(component => <div key={component.row} className="min-w-0 rounded-lg border border-border/60 p-3 text-sm">
            <p className="break-all font-semibold">{component.item || 'Item não informado'}</p><p>{dimensions(component.dimensions)} · Qtd. {component.quantity ?? 'Não informada'}</p>
            <p className="mt-1 break-words text-xs text-muted-foreground">{component.name}</p>
            {component.barcode && <p className="mt-1 break-all text-xs">{/^(MARCENARIA|PCP-SEM-ETIQUETA)-/.test(component.barcode) ? 'Identificação interna' : 'Rastreabilidade'}: {component.barcode}</p>}
            <p className="mt-1 break-all text-xs">Usinagem A: {component.programA || 'Não informada'}{component.programB && <> · B: {component.programB}</>}</p>
          </div>)}</div>
          {group.structure && <p className="piece-reference-source">Estrutura de {group.structure} mm indicada no material do produto, com duas capas de 6 mm. A estrutura não tem um corte individual separado nestes registros.</p>}
          {group.missing && <p className="mt-2 text-sm text-amber-800 dark:text-amber-200">{group.missing}</p>}
        </details>)}
        <p className="piece-reference-source">A composição identificada não comprova a conclusão física da montagem. Consulte o roteiro e os registros de produção.</p>
      </> : !query.isFetching && <p className="piece-reference-source">Origem PCP insuficiente para identificar o conjunto e seus componentes.</p>}
  </section>;
}
