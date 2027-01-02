import { useEffect, useRef, useState } from 'react';
import { ChevronRight, Loader2, ScanBarcode, Search, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { buildCollectionPieceSearch, PIECE_SEARCH_SCOPES } from '@/lib/collectionPieceSearch';
import { mobilePieceMeasures } from '@/lib/mobilePieceRecognition.mjs';
import { MOBILE_PIECE_SEARCH_MAX_OFFSET, searchMobilePieces } from '@/lib/mobilePieceSearchService';
import { pieceStatusLabel } from '@/lib/lotIntegrityLabels';
import { withLabelDeadline } from '@/lib/savedPieceLabelSelection';
import { getWorkspaceContext } from '@/lib/sectorWorkspaceRuntime.mjs';
import { cn } from '@/lib/utils';
import './collectionPieceSearch.css';

const PAGE_SIZE = 20;
const STATUS_TONES = {
  completed: 'green', approved: 'green', finished: 'green', ready: 'green', packed: 'green', shipped: 'green', separated: 'green', rework_approved: 'green',
  rejected: 'red', cancelled: 'red', canceled: 'red', blocked: 'amber', rework: 'purple', rework_pending: 'purple', rework_in_progress: 'purple',
  replacement_requested: 'amber', replacement_in_production: 'amber', replaced: 'purple', in_progress: 'blue', in_production: 'blue',
};

/** Campo que abre a consulta; não recebe digitação para nunca disputar o foco com o leitor. */
export function CollectionPieceSearchField({ onOpen, className }) {
  return <button type="button" className={cn('lf-piece-search-field', className)} aria-label="Consultar peça" aria-haspopup="dialog" onClick={onOpen}>
    <Search aria-hidden="true" /><span>Consultar peça</span><small>lote, pedido, medidas, modelo…</small>
  </button>;
}

function PieceResult({ piece, onOpen }) {
  const machining = [...new Set([piece.machining_side_a, piece.machining_side_b, piece.machining_code].filter(Boolean))].join(' · ');
  const code = piece.traceability_code || piece.piece_uid;
  const name = piece.piece_name || piece.description || 'Peça sem nome';
  return <li><button type="button" className="lf-piece-result" onClick={() => onOpen(piece.id)} aria-label={`Abrir detalhes de ${name}, código ${code || 'não informado'}`}>
    <span className="lf-piece-result-name"><strong>{name}</strong><small>{mobilePieceMeasures(piece) || 'Medidas não informadas'}</small></span>
    <span><small>Lote · Pedido</small>{[piece.general_lot_code, piece.order_number].filter(Boolean).join(' · ') || '—'}</span>
    <span><small>Usinagem</small>{machining || '—'}</span>
    <span><small>Código de barras</small>{code || '—'}</span>
    <span className="lf-piece-result-status" data-tone={STATUS_TONES[piece.status] || 'neutral'}>{pieceStatusLabel(piece.status)}</span>
    <ChevronRight aria-hidden="true" />
  </button></li>;
}

// Nasce a cada abertura: o leitor sempre encontra a busca em "Tudo", sem sobra da consulta anterior.
function PieceSearchContent({ inputRef, onOpenPiece, lotCode }) {
  const [scope, setScope] = useState('all');
  const [text, setText] = useState('');
  const [onlyLot, setOnlyLot] = useState(false);
  const [request, setRequest] = useState(null);
  const [result, setResult] = useState({ rows: [], hasMore: false });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const controllerRef = useRef(null);
  const active = PIECE_SEARCH_SCOPES.find(item => item.key === scope);

  useEffect(() => () => controllerRef.current?.abort(), []);

  const reset = () => { controllerRef.current?.abort(); setBusy(false); setRequest(null); setResult({ rows: [], hasMore: false }); setError(''); };
  const run = async (next, offset) => {
    controllerRef.current?.abort();
    const controller = new AbortController();
    controllerRef.current = controller;
    setBusy(true); setError(''); setRequest(next);
    if (!offset) setResult({ rows: [], hasMore: false });
    try {
      const data = await withLabelDeadline(
        signal => searchMobilePieces({ ...next, limit: PAGE_SIZE, offset, sectorId: getWorkspaceContext()?.id }, signal),
        { signal: controller.signal, timeoutMs: 12_000, timeoutMessage: 'A consulta demorou mais de 12 segundos. Informe o lote ou o pedido para restringir a busca.' },
      );
      if (controller.signal.aborted) return;
      setResult(current => {
        const known = new Set(offset ? current.rows.map(row => row.id) : []);
        return { rows: [...(offset ? current.rows : []), ...data.rows.filter(row => !known.has(row.id))], hasMore: data.has_more, offset };
      });
      // Código exato ou peça única: abre o detalhamento direto, sem um clique a mais.
      const single = data.exact_piece_id || (data.rows.length === 1 && !data.has_more ? data.rows[0].id : null);
      if (!offset && single) onOpenPiece(single);
    } catch (cause) {
      if (!controller.signal.aborted) setError(cause?.message || 'Não foi possível consultar as peças.');
    } finally {
      if (controllerRef.current === controller) setBusy(false);
    }
  };
  const search = (nextScope, lot) => {
    // Próxima bipagem no mesmo campo substitui o código anterior em vez de emendar nele.
    if (document.activeElement === inputRef.current) inputRef.current?.select();
    try {
      void run(buildCollectionPieceSearch({ scope: nextScope, text, lot }), 0);
    } catch (cause) { reset(); setError(cause.message); inputRef.current?.focus(); }
  };
  const searchEverything = () => { setScope('all'); setOnlyLot(false); search('all', ''); };
  const changeScope = next => { setScope(next); reset(); inputRef.current?.focus(); };
  // Bipagem com o foco ainda em um resultado: a primeira tecla já vai para o campo.
  const redirectScan = event => {
    if (event.key.length === 1 && event.key !== ' ' && !event.ctrlKey && !event.metaKey && !event.altKey) inputRef.current?.focus();
  };
  const nextOffset = (result.offset || 0) + PAGE_SIZE;
  const { rows, hasMore } = result;

  return <>
    <form role="search" aria-label="Consultar peça" onSubmit={event => { event.preventDefault(); search(scope, onlyLot ? lotCode : ''); }}>
      <div role="group" aria-label="Procurar por" className="lf-piece-search-scopes">
        {PIECE_SEARCH_SCOPES.map(item => <button key={item.key} type="button" aria-pressed={scope === item.key} onClick={() => changeScope(item.key)}>{item.label}</button>)}
      </div>
      <div className="lf-piece-search-input">
        {scope === 'traceability' ? <ScanBarcode aria-hidden="true" /> : <Search aria-hidden="true" />}
        <input ref={inputRef} type="text" aria-label={`Procurar por ${active.label.toLowerCase()}`} placeholder={active.placeholder} value={text} maxLength={scope === 'all' ? 120 : 80}
          autoComplete="off" autoCapitalize="off" spellCheck={false} enterKeyHint="search" onFocus={event => event.target.select()} onChange={event => setText(event.target.value)} />
        {text && <button type="button" aria-label="Limpar busca" onClick={() => { setText(''); reset(); inputRef.current?.focus(); }}><X aria-hidden="true" /></button>}
        <Button type="submit" disabled={busy}>{busy ? <Loader2 aria-hidden="true" className="animate-spin" /> : <Search aria-hidden="true" />}Buscar</Button>
      </div>
      {lotCode && scope !== 'lot' && <label className="lf-piece-search-lot">
        <input type="checkbox" checked={onlyLot} onChange={event => { setOnlyLot(event.target.checked); reset(); }} />Somente no lote em coleta ({lotCode})
      </label>}
    </form>
    <div className="lf-piece-search-results" aria-busy={busy} onKeyDown={redirectScan}>
      {error ? <p role="alert" className="lf-piece-search-message">{error}</p>
        : busy && !rows.length ? <p role="status" className="lf-piece-search-message">Consultando as peças do setor…</p>
          : !request ? <p className="lf-piece-search-message">Digite e aperte Enter. Se houver uma peça só, o detalhamento abre direto.</p>
            : !rows.length ? <div className="lf-piece-search-message">
              <p role="status"><strong>Nenhuma peça encontrada.</strong> Confira o que foi digitado{scope === 'all' && !onlyLot ? '.' : ' ou procure em todos os campos e lotes.'}</p>
              {(scope !== 'all' || onlyLot) && <Button type="button" variant="outline" onClick={searchEverything}>Procurar em tudo</Button>}
            </div>
              : <>
                <p role="status" className="lf-piece-search-count">{rows.length === 1 ? '1 peça encontrada' : `${rows.length} peças${hasMore ? ' exibidas, há mais' : ' encontradas'}`}</p>
                <ul aria-label="Peças encontradas">{rows.map(piece => <PieceResult key={piece.id} piece={piece} onOpen={onOpenPiece} />)}</ul>
                {hasMore && (nextOffset <= MOBILE_PIECE_SEARCH_MAX_OFFSET
                  ? <Button type="button" variant="outline" disabled={busy} onClick={() => run(request, nextOffset)}>{busy && <Loader2 aria-hidden="true" className="animate-spin" />}Carregar mais peças</Button>
                  : <p className="lf-piece-search-message">Há mais peças. Informe o lote ou o pedido para restringir.</p>)}
              </>}
    </div>
  </>;
}

/**
 * Consulta de peças da Coleta e do Modo Foco. A bipagem fica pausada enquanto a janela
 * está aberta; `onOpenPiece` abre o detalhamento de Lotes e Pedidos por cima dela.
 */
export default function CollectionPieceSearch({ open, onOpenChange, onOpenPiece, onReturnToScanner, lotCode }) {
  const inputRef = useRef(null);
  return <Dialog open={open} onOpenChange={onOpenChange}>
    <DialogContent className="lf-station-surface lf-piece-search" onOpenAutoFocus={event => { event.preventDefault(); inputRef.current?.focus(); }}
      onCloseAutoFocus={onReturnToScanner}>
      <DialogHeader>
        <DialogTitle>Consultar peça</DialogTitle>
        <DialogDescription>A bipagem fica pausada enquanto esta janela estiver aberta.</DialogDescription>
      </DialogHeader>
      <PieceSearchContent inputRef={inputRef} onOpenPiece={onOpenPiece} lotCode={lotCode} />
    </DialogContent>
  </Dialog>;
}
