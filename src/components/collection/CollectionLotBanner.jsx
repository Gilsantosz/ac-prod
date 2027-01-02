function clampPercent(value) {
  if (!Number.isFinite(value)) return null;
  return Math.max(0, Math.min(100, value));
}

function calculateProgressFallback(cellStats) {
  const expected = Number(cellStats?.expected);
  const approved = Number(cellStats?.approved);
  if (!Number.isFinite(expected) || expected <= 0 || !Number.isFinite(approved)) return null;
  return clampPercent((approved / expected) * 100);
}

export default function CollectionLotBanner({
  generalLot,
  clientLotCode,
  customerName,
  load,
  clientLotProgress,
  cellStats,
  focus = false,
  compact = false,
}) {
  const scoped = cellStats?.metrics_scope === 'cell_recorded_volume_v1';
  const progress = scoped ? calculateProgressFallback(cellStats) : clientLotProgress ?? generalLot?.progress_percent ?? calculateProgressFallback(cellStats);
  const progressKnown = progress != null && Number.isFinite(Number(progress));
  return (
    <section
      data-testid="collection-lot-banner"
      className={`lf-lot-banner rounded-xl border border-border/60 border-l-4 border-l-emerald-600 bg-secondary/15 px-5 py-3 text-foreground ${focus ? 'sm:px-6 sm:py-4' : ''} ${compact ? 'lf-lot-compact' : ''}`}
    >
      <div data-load={Boolean(load)} className={`grid gap-4 sm:items-center ${load ? 'sm:grid-cols-[1.2fr_1fr_.7fr_auto]' : 'sm:grid-cols-[1.2fr_1fr_auto]'}`}>
        <div>
          <p className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground">{compact ? 'Lote geral' : 'Lote'}</p>
          <p data-empty={!generalLot?.general_lot_code} className="mt-1 break-all font-mono text-2xl font-black leading-tight text-emerald-700 dark:text-emerald-300 sm:text-3xl">
            {generalLot?.general_lot_code || 'Aguardando identificação'}
          </p>
        </div>
        <div className="border-border sm:border-l sm:pl-5">
          <p className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground">Pedido</p>
          <p data-empty={!clientLotCode} className="mt-1 break-all font-mono text-2xl font-extrabold">{clientLotCode || 'Aguardando leitura'}</p>
          {customerName && <p className="mt-1 text-xs font-medium text-muted-foreground">{customerName}</p>}
        </div>
        {load && <div className="border-border sm:border-l sm:pl-5">
          <p className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground">Carga</p>
          <p data-empty={!load.code} className="mt-1 break-all font-mono text-2xl font-extrabold">{load.code || load.text}</p>
        </div>}
        <div className="border-border px-4 sm:border-l sm:text-right">
          <p className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">{compact ? 'Atendimento do pedido na célula' : 'Atendimento do Pedido'}</p>
          <p className="mt-1 text-2xl font-black tabular-nums">
            {progressKnown ? `${Number(progress).toLocaleString('pt-BR', { maximumFractionDigits: 1 })}%` : '—'}
          </p>
          {compact ? <div className="lf-collection-lot-progress" aria-hidden="true"><i style={{ width: `${progressKnown ? clampPercent(Number(progress)) : 0}%` }} /></div> :
            <p className="mt-0.5 text-[10px] font-semibold text-muted-foreground">por célula produtiva</p>}
        </div>
      </div>
    </section>
  );
}
