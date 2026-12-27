import { useDeferredValue, useMemo, useRef, useState, useEffect } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ChevronLeft, ChevronRight, FileDown, Printer, RefreshCw, RotateCcw, ArrowUpRight } from 'lucide-react';
import { Link } from 'react-router-dom';
import { canUserViewRoute } from '@/config/appRoutes';
import { canRequestConsultationReplacements, requestConsultationReplacements } from '@/lib/consultationReplacementService';
import { invalidateExternalPackagingQueries } from '@/lib/externalPackagingInvalidation.mjs';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from '@/components/ui/dialog';
import { useAuth } from '@/lib/AuthContext';
import { useSectorWorkspace } from '@/components/sectors/SectorWorkspace';
import { loadOrderConsultation } from '@/lib/orderConsultationService';
import { isConsultationTarget, KIND_LABELS } from '@/lib/orderConsultationModel.mjs';
import { exportOrderConsultationPdf } from '@/lib/exportOrderConsultation';
import { exportPieceLabels } from '@/lib/exportPieceLabels';
import { buildSelectedConsultationInput } from '@/lib/consultationDocumentSelection.mjs';
import ConsultationPieceDetailContent from '@/components/consultation/ConsultationPieceDetailContent';
import { physicalTraceabilityCode } from '@/lib/pieceTraceability.mjs';

const PAGE_SIZE = 50;
const dialogClass = 'flex max-h-[calc(100dvh-2rem)] max-w-[1120px] flex-col gap-3 overflow-hidden p-4 sm:p-5';

// Mounted only after an explicit alert click. The canonical read and view are
// shared with consultation, while navigation and the underlying alert stay put.
export default function MesAlertFullDetailDialog({ target, onClose, clientLotId = null, returnFocus = null, pieceDialogClassName = null, pieceActions = Boolean(pieceDialogClassName), pieceExtra = null }) {
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const { context: sector } = useSectorWorkspace() || {};
  const [pieceId, setPieceId] = useState(null);
  const [search, setSearch] = useState('');
  const searchValue = useDeferredValue(search.trim().toLocaleLowerCase('pt-BR'));
  const [page, setPage] = useState(0);
  const [exporting, setExporting] = useState(false);
  const [feedback, setFeedback] = useState(null);
  const [replacementDraft, setReplacementDraft] = useState(null);
  const [replacementReason, setReplacementReason] = useState('Peça faltante identificada na consulta');
  const [replacementBusy, setReplacementBusy] = useState(false);
  const [refreshScope, setRefreshScope] = useState(null);
  const replacementLock = useRef(false);
  const lock = useRef(false);
  const active = useRef(true);
  const actionScope = useRef(null);
  useEffect(() => { active.current = true; return () => { active.current = false; }; }, []);
  const permitted = Boolean(user?.id && user.active !== false && sector?.id && isConsultationTarget(target?.kind, target?.id));
  const detail = useQuery({
    queryKey: ['mes-alert-full-detail', user?.id, user?.permission_version, sector?.id, sector?.generation, target?.kind, target?.id, clientLotId],
    enabled: permitted,
    queryFn: async ({ signal }) => {
      if (clientLotId && target.kind === 'lot' && target.id !== clientLotId) throw new Error('Este lote não pertence ao pedido do alerta aberto.');
      const snapshot = await loadOrderConsultation(target, sector.id, signal);
      if (snapshot?.sector_id !== sector.id || typeof snapshot.found !== 'boolean'
        || snapshot.found && (snapshot.target?.kind !== target.kind || snapshot.target?.id !== target.id || !Array.isArray(snapshot.rows)
          || target.kind === 'piece' && (snapshot.rows.length !== 1 || snapshot.rows[0].id !== target.id)
          || clientLotId && snapshot.rows.some(row => row.lot_id !== clientLotId))) {
        throw new Error('Não foi possível confirmar os detalhes deste alerta no setor e pedido atuais.');
      }
      return snapshot;
    },
    retry: false, staleTime: 15_000, gcTime: 120_000,
    refetchOnWindowFocus: false, refetchOnReconnect: false,
    meta: { manualRecoveryOnError: true, minRefreshIntervalMs: 10_000 },
  });
  const snapshot = permitted && !detail.isError && detail.data?.sector_id === sector?.id ? detail.data : null;
  const rows = snapshot?.found ? snapshot.rows : [];
  const selectedPiece = rows.find(row => row.id === (target?.kind === 'piece' ? target.id : pieceId));
  const filtered = useMemo(() => rows.filter(row => !searchValue || [row.traceability_code, row.machining_code, row.piece_name, row.order_number]
    .some(value => String(value || '').toLocaleLowerCase('pt-BR').includes(searchValue))), [rows, searchValue]);
  const lastPage = Math.max(0, Math.ceil(filtered.length / PAGE_SIZE) - 1);
  const currentPage = Math.min(page, lastPage);
  actionScope.current = `${user?.id}:${user?.permission_version}:${sector?.id}:${sector?.generation}:${target?.kind}:${target?.id}:${selectedPiece?.id}`;
  const replacementPermission = useQuery({
    queryKey: ['consultation-replacement-permission', sector?.id, sector?.generation, user?.id, user?.permission_version],
    queryFn: ({ signal }) => canRequestConsultationReplacements(sector, signal),
    enabled: Boolean(pieceActions && selectedPiece && permitted && canUserViewRoute(user, '/reposicao')),
    retry: false, staleTime: 0, refetchOnWindowFocus: false,
  });
  const needsRefresh = refreshScope === actionScope.current;
  const canExport = Boolean(selectedPiece && snapshot && !detail.isFetching && !exporting && !replacementBusy && !needsRefresh);
  const canReplace = canExport && pieceActions && replacementPermission.data === true && !replacementPermission.isFetching && !replacementPermission.isError
    && canUserViewRoute(user, '/reposicao') && !snapshot.target?.production_closed
    && !selectedPiece.is_documented_missing && selectedPiece.quantity === 1;
  const draftIsCurrent = replacementDraft?.scope === actionScope.current;
  const refreshSnapshot = async scope => {
    try {
      const refreshed = await detail.refetch({ throwOnError: true });
      if (active.current && scope === actionScope.current && !refreshed.isError) setRefreshScope(null);
    } catch { /* Keep actions fenced until the canonical snapshot can be confirmed. */ }
  };
  const openReplacement = () => {
    if (!canReplace || replacementLock.current) return;
    setReplacementReason('Peça faltante identificada na consulta');
    setReplacementDraft({ scope: actionScope.current, pieceId: selectedPiece.id });
    setFeedback(null);
  };
  const sendReplacement = async event => {
    event.preventDefault();
    if (!canReplace || !draftIsCurrent || replacementLock.current || !replacementReason.trim()) return;
    const scope = actionScope.current, piece = selectedPiece;
    replacementLock.current = true; setReplacementBusy(true); setFeedback(null); setRefreshScope(scope);
    try {
      const result = await requestConsultationReplacements({ sector, kind: 'piece', targetId: piece.id,
        pieceIds: [piece.id], reason: replacementReason });
      if (!active.current || scope !== actionScope.current) return;
      setReplacementDraft(null);
      setFeedback({ message: Number.isSafeInteger(result.requested_count) && Number.isSafeInteger(result.existing_count)
        ? `${result.requested_count} reposição(ões) solicitada(s). ${result.existing_count} já estava(m) em reposição e foi(ram) mantida(s).`
        : 'Solicitação de reposição confirmada. Confira o andamento em Reposição.' });
      void invalidateExternalPackagingQueries(queryClient);
    } catch (error) {
      if (active.current && scope === actionScope.current) {
        setFeedback({ error: true, message: error.message || 'Não foi possível confirmar a solicitação. Atualize antes de tentar novamente.' });
      }
    } finally {
      replacementLock.current = false;
      if (active.current) {
        setReplacementBusy(false);
        if (scope === actionScope.current) void refreshSnapshot(scope);
      }
    }
  };
  const choosePiece = value => { setPieceId(value); setFeedback(null); };
  const generate = async (kind, print) => {
    if (!canExport || lock.current) return;
    const scope = actionScope.current;
    lock.current = true; setExporting(true); setFeedback(null);
    try {
      const input = buildSelectedConsultationInput({ snapshot, sector, filters: {
        category: 'all', status: 'all', population: selectedPiece.is_replacement ? 'replacement' : 'original',
      } }, rows, [selectedPiece.id]);
      const result = kind === 'labels'
        ? await exportPieceLabels(input, { start: 1, end: 1, print, feedOrientation: 'wide' })
        : await exportOrderConsultationPdf(input, { print });
      if (active.current && scope === actionScope.current) setFeedback({ message: kind === 'labels'
        ? `Etiqueta 105 × 90 mm. ${result.printed ? 'PDF aberto para impressão em tamanho real / 100%.' : 'Download concluído.'}`
        : result.printed ? 'Relatório aberto para impressão.' : 'Download do relatório concluído.' });
    } catch (error) {
      if (active.current && scope === actionScope.current) setFeedback({ error: true, message: error?.message || 'Não foi possível gerar o documento. Tente novamente.' });
    } finally { lock.current = false; if (active.current) setExporting(false); }
  };
  return <Dialog open onOpenChange={open => { if (!open && !replacementBusy) onClose(); }}>
    <DialogContent onEscapeKeyDown={event => { if (replacementBusy) event.preventDefault(); }} onPointerDownOutside={event => { if (replacementBusy) event.preventDefault(); }} className={selectedPiece && pieceDialogClassName ? pieceDialogClassName : dialogClass} onCloseAutoFocus={event => { if (returnFocus?.isConnected) { event.preventDefault(); returnFocus.focus(); } }}>
      {selectedPiece ? <ConsultationPieceDetailContent piece={selectedPiece} sector={sector} extraPanels={pieceExtra ? pieceExtra(selectedPiece) : null}
        feedback={feedback && <p role={feedback.error ? 'alert' : 'status'} className={feedback.error ? 'text-xs text-destructive' : 'text-xs text-muted-foreground'}>{feedback.message}</p>}>
        {pieceActions && draftIsCurrent && <form className="piece-reference-replacement-confirmation" onSubmit={sendReplacement} aria-label="Confirmar reposição desta peça">
          <p>Enviar a peça {physicalTraceabilityCode(selectedPiece) || selectedPiece.id} para o fluxo de Reposição. Solicitações abertas serão mantidas.</p>
          <label>Motivo da reposição<Input aria-label="Motivo da reposição" maxLength={1000} value={replacementReason} disabled={replacementBusy} onChange={event => setReplacementReason(event.target.value)} /></label>
          <Button type="button" variant="outline" disabled={replacementBusy} onClick={() => setReplacementDraft(null)}>Voltar</Button><Button type="submit" disabled={!canReplace || !replacementReason.trim() || replacementBusy}>Confirmar envio para reposição</Button>
        </form>}
        {needsRefresh && !replacementBusy && <p role="status" className="shrink-0 text-xs">Atualize os dados antes de continuar.<Button variant="outline" size="sm" onClick={() => refreshSnapshot(actionScope.current)}>Atualizar dados da peça</Button></p>}
        <DialogFooter className={pieceActions ? "piece-reference-footer shrink-0" : "shrink-0 flex-wrap gap-2 border-t border-border/60 pt-3 sm:space-x-0"}>
          {target.kind !== 'piece' && <Button variant="outline" disabled={exporting || replacementBusy} onClick={() => choosePiece(null)}>Voltar às peças do alerta</Button>}
          <Button variant={pieceActions ? 'outline' : undefined} disabled={!canExport || selectedPiece.is_replacement || selectedPiece.is_documented_missing} onClick={() => generate('labels', true)} className="gap-2"><Printer className="size-4" />Imprimir etiqueta</Button>
          <Button aria-label="Relatório PDF da peça" variant="outline" disabled={!canExport} onClick={() => generate('pdf', false)} className="gap-2"><FileDown className="size-4" />{pieceActions ? 'Relatório PDF' : 'Relatório PDF da peça'}</Button>
          <Button variant="outline" aria-label="Imprimir relatório da peça" title="Imprimir relatório da peça" disabled={!canExport} onClick={() => generate('pdf', true)} className={pieceActions ? "piece-reference-report-print" : "gap-2"}><Printer className="size-4" /><span className={pieceActions ? "sr-only" : undefined}>Imprimir relatório da peça</span></Button>
          {pieceActions && replacementPermission.data === true && canUserViewRoute(user, '/reposicao') && <Button aria-label="Enviar peça para reposição" variant="outline" disabled={!canReplace} onClick={openReplacement}><RotateCcw />Enviar para reposição</Button>}
          {pieceActions && canUserViewRoute(user, '/rastreabilidade') && (!selectedPiece.is_documented_missing || selectedPiece.physical_identity_available) && <Button asChild variant="outline"><Link aria-label="Abrir na Rastreabilidade" aria-disabled={replacementBusy || undefined} tabIndex={replacementBusy ? -1 : undefined} onClick={event => { if (replacementBusy || replacementLock.current) { event.preventDefault(); return; } onClose(); }} to={`/rastreabilidade?tab=search&q=${encodeURIComponent(selectedPiece.traceability_code || selectedPiece.order_number || '')}`}><ArrowUpRight />Abrir rastreabilidade</Link></Button>}
          <Button variant="outline" className={pieceActions ? "piece-reference-close" : undefined} aria-label={pieceActions ? "Fechar detalhes" : undefined} disabled={replacementBusy} onClick={onClose}>{pieceActions ? 'Fechar' : 'Voltar ao alerta'}</Button>
        </DialogFooter>
      </ConsultationPieceDetailContent> : <>
        <DialogHeader className="shrink-0 pr-8 text-left"><DialogTitle>Detalhamento completo do alerta</DialogTitle><DialogDescription>Consulte as peças e seus detalhes sem sair dos alertas.</DialogDescription></DialogHeader>
        {!permitted ? <p role="alert">Selecione um setor autorizado para consultar os detalhes.</p>
          : detail.isPending ? <p role="status">Carregando detalhamento completo…</p>
            : detail.isError ? <div role="alert" className="space-y-3"><p>{detail.error?.message || 'Não foi possível carregar os detalhes.'}</p><Button variant="outline" onClick={() => detail.refetch()}><RefreshCw className="mr-2 size-4" />Tentar novamente</Button></div>
              : !snapshot?.found ? <p role="status">{snapshot?.production_closed ? 'A produção deste registro já foi encerrada. O histórico do alerta permanece disponível.' : 'Nenhuma peça disponível para detalhamento neste setor.'}</p>
                : <>
                  <p className="shrink-0 text-sm font-semibold">{KIND_LABELS[target.kind]} {snapshot.target.code} · {rows.length.toLocaleString('pt-BR')} registro(s)</p>
                  <Input aria-label="Buscar peça no detalhamento do alerta" placeholder="Rastreabilidade, usinagem, peça ou pedido" value={search} onChange={event => { setSearch(event.target.value); setPage(0); }} />
                  <div className="min-h-0 space-y-2 overflow-y-auto overscroll-contain">
                    {filtered.slice(currentPage * PAGE_SIZE, (currentPage + 1) * PAGE_SIZE).map(piece => <Button key={piece.id} variant="outline" className="h-auto w-full justify-start whitespace-normal py-3 text-left" onClick={() => choosePiece(piece.id)}>
                      <span><strong className="block">{physicalTraceabilityCode(piece) || 'Sem código'} · {piece.piece_name || 'Peça'}</strong><span className="text-xs text-muted-foreground">Pedido {piece.order_number || 'Não informado'}{piece.is_replacement ? ' · Reposição' : ''}</span></span>
                    </Button>)}
                    {!filtered.length && <p className="py-4 text-sm text-muted-foreground">Nenhuma peça encontrada neste filtro.</p>}
                  </div>
                  {lastPage > 0 && <div className="flex shrink-0 items-center justify-between gap-2"><Button variant="outline" aria-label="Peças anteriores" disabled={currentPage === 0} onClick={() => setPage(currentPage - 1)}><ChevronLeft className="size-4" /></Button><p className="text-xs">Página {currentPage + 1} de {lastPage + 1}</p><Button variant="outline" aria-label="Próximas peças" disabled={currentPage === lastPage} onClick={() => setPage(currentPage + 1)}><ChevronRight className="size-4" /></Button></div>}
                </>}
        <DialogFooter className="shrink-0 border-t border-border/60 pt-3"><Button variant="outline" onClick={onClose}>Voltar ao alerta</Button></DialogFooter>
      </>}
    </DialogContent>
  </Dialog>;
}
