import { useId, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { pieceMachiningText } from '@/lib/pieceMachining.mjs';
import { physicalTraceabilityCode } from '@/lib/pieceTraceability.mjs';

const COMPACT_ROWS = 3;
const PAGE_SIZE = 25;
const number = value => Number(value || 0).toLocaleString('pt-BR');

export default function OrderPieceIdentifiers({ pieces = [], loading = false, error = null, onRetry, onOpenPiece = null }) {
  const [expanded, setExpanded] = useState(false);
  const [page, setPage] = useState(1);
  const rowsId = useId();
  const pageCount = Math.max(1, Math.ceil(pieces.length / PAGE_SIZE));
  const currentPage = Math.min(page, pageCount);
  const offset = expanded ? (currentPage - 1) * PAGE_SIZE : 0;
  const visible = pieces.slice(offset, offset + (expanded ? PAGE_SIZE : COMPACT_ROWS));

  return <Card className="space-y-3 border-border/60 p-4 sm:p-5" aria-label="Identificação das peças do pedido">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div><h5 className="text-sm font-bold">Peças do pedido</h5><p className="mt-1 text-xs text-muted-foreground">Cada linha mostra os códigos da própria peça. Um código de usinagem pode se repetir entre peças diferentes.</p></div>
      {!loading && !error && pieces.length > COMPACT_ROWS && <Button variant="outline" size="sm" aria-expanded={expanded} aria-controls={rowsId}
        onClick={() => { setExpanded(current => !current); setPage(1); }}>{expanded ? 'Recolher peças' : 'Ver mais peças'}</Button>}
    </div>
    {error ? <div role="alert" className="space-y-2 text-sm text-destructive"><p>{error.message || 'Não foi possível carregar os códigos das peças deste pedido.'}</p>
      {onRetry && <Button variant="outline" size="sm" onClick={onRetry}>Tentar carregar peças novamente</Button>}</div>
      : loading ? <p role="status" className="text-sm text-muted-foreground">Carregando códigos das peças do pedido…</p>
        : pieces.length === 0 ? <p className="text-sm text-muted-foreground">Nenhuma peça disponível neste pedido.</p>
          : <>
            <div id={rowsId} className="overflow-x-auto rounded-xl border border-border/50"><table className="w-full text-left text-xs">
              <thead className="bg-secondary/30 text-muted-foreground"><tr><th className="p-3">Peça</th><th className="p-3">Código de usinagem</th><th className="p-3">Código de rastreio</th></tr></thead>
              <tbody>{visible.map(piece => <tr key={piece.id} className="border-t border-border/40 align-top">
                <td className="p-3">{onOpenPiece
                  ? <button type="button" className="break-words text-left font-medium text-primary underline-offset-2 hover:underline" aria-label={`Ver detalhes da peça ${physicalTraceabilityCode(piece) || piece.piece_name || ''}`.trim()} onClick={() => onOpenPiece(piece.id)}>{piece.piece_name || 'Peça sem descrição'}</button>
                  : <p className="break-words font-medium">{piece.piece_name || 'Peça sem descrição'}</p>}{piece.is_replacement && <p className="mt-1 text-[10px] text-muted-foreground">Reposição</p>}</td>
                <td className="break-all p-3 font-mono font-semibold">{pieceMachiningText(piece) || 'Não informado'}</td>
                <td className="break-all p-3 font-mono font-bold">{physicalTraceabilityCode(piece) || 'Não informado'}</td>
              </tr>)}</tbody>
            </table></div>
            <div className="flex flex-wrap items-center justify-between gap-3 text-xs text-muted-foreground"><span>Exibindo {number(offset + 1)}–{number(offset + visible.length)} de {number(pieces.length)} peças cadastradas</span>
              {expanded && pageCount > 1 && <div className="flex items-center gap-2"><Button variant="outline" size="sm" disabled={currentPage <= 1} onClick={() => setPage(currentPage - 1)}>Peças anteriores</Button>
                <span>Página {number(currentPage)} de {number(pageCount)}</span><Button variant="outline" size="sm" disabled={currentPage >= pageCount} onClick={() => setPage(currentPage + 1)}>Próximas peças</Button></div>}
            </div>
          </>}
  </Card>;
}
