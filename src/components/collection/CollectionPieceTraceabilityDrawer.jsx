import { useEffect, useRef, useState } from 'react';
import { User, Layers, RefreshCw, AlertTriangle, AlertOctagon, Copy, ClipboardCheck, Tag } from 'lucide-react';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { cn } from '@/lib/utils';
import { getPieceTraceability } from '@/lib/collectionService';
import { formatPieceOrientingHeader } from '@/lib/pieceFormat';
import PieceProductionFlow from './PieceProductionFlow';

export default function CollectionPieceTraceabilityDrawer({
  open,
  onOpenChange,
  pieceCode,
  canReject = false,
  onReject
}) {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const [copied, setCopied] = useState(false);
  const requestRef = useRef(null);

  const fetchTraceability = async () => {
    if (!open || !pieceCode) return;
    requestRef.current?.abort();
    const controller = new AbortController();
    requestRef.current = controller;
    setData(null);
    setLoading(true);
    setError(null);
    try {
      const res = await getPieceTraceability(pieceCode, { signal: controller.signal });
      if (controller.signal.aborted || requestRef.current !== controller) return;
      setData(res);
    } catch (e) {
      if (controller.signal.aborted || requestRef.current !== controller) return;
      console.error(e);
      setError('Não foi possível carregar a rastreabilidade desta peça.');
    } finally {
      if (requestRef.current === controller && !controller.signal.aborted) setLoading(false);
    }
  };

  useEffect(() => {
    if (open && pieceCode) {
      fetchTraceability();
    }
    return () => { requestRef.current?.abort(); requestRef.current = null; };
  }, [open, pieceCode]);

  const handleCopyCode = () => {
    if (!pieceCode) return;
    navigator.clipboard.writeText(pieceCode);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const isRejected = data?.piece?.status === 'rejected';
  const isBlocked = data?.piece?.status === 'blocked';
  const isRework = data?.piece?.status === 'rework';

  const getStatusBadge = (status) => {
    if (status === 'rejected') return <Badge className="bg-rose-500 text-white border-0 text-[10px]">REPROVADA</Badge>;
    if (status === 'blocked') return <Badge className="bg-amber-500 text-white border-0 text-[10px]">BLOQUEADA</Badge>;
    if (status === 'rework') return <Badge className="bg-purple-500 text-white border-0 text-[10px]">RETRABALHO</Badge>;
    if (status === 'approved' || status === 'active') return <Badge className="bg-emerald-500 text-white border-0 text-[10px]">APROVADA</Badge>;
    return <Badge variant="outline" className="text-[10px]">{status}</Badge>;
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="w-[95vw] sm:max-w-3xl p-6 bg-card border border-border/60 rounded-2xl shadow-2xl overflow-y-auto max-h-[90vh]">
        
        {/* Cabeçalho */}
        <DialogHeader className="border-b border-border/40 pb-4 flex flex-row items-start justify-between">
          <div className="space-y-1">
            <DialogTitle className="text-base font-extrabold flex items-center gap-2">
              <Layers className="w-5 h-5 text-emerald-500" />
              Histórico de Rastreabilidade MES
            </DialogTitle>
            <DialogDescription className="text-xs text-muted-foreground">
              Acompanhe a linha do tempo, movimentações físicas, operadores e postos da peça.
            </DialogDescription>
          </div>
        </DialogHeader>

        {/* Loading / Erros */}
        {loading && (
          <div className="flex flex-col items-center justify-center py-20 text-muted-foreground">
            <RefreshCw className="w-8 h-8 animate-spin mb-3 text-emerald-500" />
            <p className="text-xs">Carregando histórico completo...</p>
          </div>
        )}

        {error && (
          <div className="flex flex-col items-center justify-center py-20 text-rose-500 space-y-2">
            <AlertTriangle className="w-10 h-10" />
            <p className="text-sm font-bold">{error}</p>
            <Button size="sm" variant="outline" onClick={fetchTraceability}>Tentar novamente</Button>
          </div>
        )}

        {/* Conteúdo Principal */}
        {!loading && !error && data && (
          <div className="space-y-6 my-4 text-xs">

            {/* Identificação & Orientação Técnica Completa da Peça */}
            <div className="bg-[#00522d]/10 dark:bg-[#00522d]/25 border border-[#00522d]/30 p-3.5 rounded-xl text-xs text-foreground leading-relaxed flex items-start justify-between gap-3 shadow-xs">
              <div className="flex items-start gap-2.5">
                <Tag className="w-4 h-4 text-[#2d9c4a] shrink-0 mt-0.5" />
                <div>
                  <span className="text-[10px] uppercase tracking-wider font-extrabold text-[#2d9c4a] block mb-0.5">
                    Identificação & Orientação Técnica da Peça
                  </span>
                  <p className="font-mono text-xs text-foreground font-extrabold select-all leading-snug">
                    {formatPieceOrientingHeader(data.piece, data.route)}
                  </p>
                </div>
              </div>
            </div>
            
            {/* Info Box */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 p-4 rounded-xl bg-secondary/35 border border-border/40">
              <div className="space-y-2">
                <div>
                  <span className="text-[10px] text-muted-foreground uppercase font-bold tracking-wider">Peça / Código</span>
                  <div className="flex items-center gap-1.5 mt-0.5">
                    <span className="font-extrabold text-foreground font-mono text-xs">{data.piece.piece_name}</span>
                    <span className="text-muted-foreground font-mono text-[10px]">({data.piece.piece_uid || data.piece.id})</span>
                    <button
                      onClick={handleCopyCode}
                      className="p-1 hover:bg-secondary rounded text-muted-foreground transition-colors"
                      title="Copiar Código"
                    >
                      {copied ? <ClipboardCheck className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
                    </button>
                  </div>
                </div>
                <div>
                  <span className="text-[10px] text-muted-foreground uppercase font-bold tracking-wider">Lote / Ambiente</span>
                  <p className="font-bold text-foreground mt-0.5">
                    {data.piece.production_lots?.lot_code || 'LOTE-PCP'}
                    {data.piece.environment && <span className="text-muted-foreground font-normal text-[11px] ml-1.5">· {data.piece.environment}</span>}
                  </p>
                </div>
              </div>

              <div className="space-y-2">
                <div>
                  <span className="text-[10px] text-muted-foreground uppercase font-bold tracking-wider">Pedido / Cliente</span>
                  <p className="font-bold text-foreground mt-0.5">
                    #{data.piece.production_lots?.production_orders?.order_code || 'PED-PCP'} · 
                    <span className="text-muted-foreground font-normal ml-1">
                      {data.piece.production_lots?.production_orders?.customer_name || data.piece.production_lots?.customer_name || 'Móvel Planejado'}
                    </span>
                  </p>
                </div>
                <div className="flex justify-between items-center">
                  <div>
                    <span className="text-[10px] text-muted-foreground uppercase font-bold tracking-wider block">Status</span>
                    <div className="mt-1">{getStatusBadge(data.piece.status)}</div>
                  </div>
                </div>
              </div>
            </div>

            {/* Medidas e Materiais do PCP */}
            <div className="space-y-2">
              <span className="text-[10px] text-muted-foreground uppercase font-bold tracking-wider block">Detalhes Físicos (PCP Retaguarda)</span>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 bg-secondary/10 p-3 rounded-xl border border-border/20 text-center">
                <div>
                  <p className="text-muted-foreground text-[10px]">Material</p>
                  <p className="font-bold text-foreground mt-0.5">{data.piece.material || 'MDF'}</p>
                </div>
                <div>
                  <p className="text-muted-foreground text-[10px]">Cor</p>
                  <p className="font-bold text-foreground mt-0.5">{data.piece.color || 'Padrão'}</p>
                </div>
                <div>
                  <p className="text-muted-foreground text-[10px]">Dimensões (LxC)</p>
                  <p className="font-bold text-foreground mt-0.5">
                    {data.piece.width || 0} x {data.piece.length || data.piece.height || 0} mm
                  </p>
                </div>
                <div>
                  <p className="text-muted-foreground text-[10px]">Espessura</p>
                  <p className="font-bold text-foreground mt-0.5">{data.piece.thickness || 15} mm</p>
                </div>
              </div>
            </div>

            {/* Rota */}
            <div className="space-y-2">
              <span className="text-[10px] text-muted-foreground uppercase font-bold tracking-wider block">Fluxo da Rota</span>
              <PieceProductionFlow
                route={data.route || []}
                currentStage={data.piece.current_stage}
                completedSteps={data.readings.filter(r => r.status === 'approved').map(r => r.step_name)}
                status={data.piece.status}
              />
            </div>

            {/* Timeline de Eventos */}
            <div className="space-y-3">
              <span className="text-[10px] text-muted-foreground uppercase font-bold tracking-wider block">Linha do Tempo de Coleta</span>
              
              {data.readings.length === 0 ? (
                <div className="text-center py-6 border border-dashed border-border/40 rounded-xl text-muted-foreground">
                  Nenhum registro de leitura ou movimentação encontrado para esta peça.
                </div>
              ) : (
                <div className="relative border-l border-border/80 pl-4 ml-2 space-y-4">
                  {data.readings.map((reading, idx) => {
                    const isReadRejected = reading.status === 'rejected';
                    const isReadBlocked = reading.status === 'blocked' || reading.status === 'duplicated';
                    const isReadReversed = reading.status === 'reversed';

                    return (
                      <div key={reading.id || idx} className="relative">
                        {/* Indicador de Timeline */}
                        <span className={cn(
                          "absolute -left-[21px] top-1 w-3 h-3 rounded-full border bg-card flex items-center justify-center",
                          isReadRejected ? "border-rose-500 text-rose-500" :
                          isReadBlocked ? "border-amber-500 text-amber-500" :
                          isReadReversed ? "border-slate-400 text-slate-400" : "border-emerald-500 text-emerald-500"
                        )}>
                          <span className={cn(
                            "w-1.5 h-1.5 rounded-full",
                            isReadRejected ? "bg-rose-500" :
                            isReadBlocked ? "bg-amber-500" :
                            isReadReversed ? "bg-slate-400" : "bg-emerald-500"
                          )} />
                        </span>

                        <div className="bg-secondary/25 border border-border/30 rounded-xl p-3 space-y-1">
                          <div className="flex justify-between items-center">
                            <p className="font-extrabold text-foreground">
                              Célula: {reading.cell_name} <span className="text-muted-foreground font-normal">· {reading.step_name}</span>
                            </p>
                            <span className="text-[10px] text-muted-foreground font-mono">
                              {reading.hour}
                            </span>
                          </div>
                          
                          <div className="flex justify-between items-center text-[10px] text-muted-foreground">
                            <span>Status: 
                              <strong className={cn(
                                "ml-1",
                                isReadRejected ? "text-rose-600" :
                                isReadBlocked ? "text-amber-600" :
                                isReadReversed ? "text-slate-500 line-through" : "text-emerald-600"
                              )}>
                                {isReadReversed ? 'ESTORNADA' : reading.status?.toUpperCase()}
                              </strong>
                            </span>
                            <span className="flex items-center gap-1">
                              <User className="w-3 h-3 text-muted-foreground" /> {reading.operator_name || reading.operator || 'Operador'}
                            </span>
                          </div>

                          {reading.notes && (
                            <p className="text-[10px] text-muted-foreground bg-secondary/50 p-2 rounded-lg mt-1 border border-border/30 italic">
                              {reading.notes}
                            </p>
                          )}

                          <span className="text-[9px] text-muted-foreground block text-right mt-1">
                            {new Date(reading.created_at).toLocaleDateString('pt-BR')}
                          </span>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

          </div>
        )}

        <DialogFooter className="gap-2 border-t border-border/40 pt-4">
          {canReject && !isRejected && data?.piece && (
            <Button
              type="button"
              onClick={() => {
                onReject(data.piece);
                onOpenChange(false);
              }}
              variant="destructive"
              className="h-10 rounded-xl text-white font-bold gap-1.5"
            >
              <AlertOctagon className="w-4 h-4" /> Reprovar Peça
            </Button>
          )}
          <Button
            type="button"
            variant="outline"
            onClick={() => onOpenChange(false)}
            className="h-10 rounded-xl border-border/60 font-bold ml-auto"
          >
            Fechar
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
