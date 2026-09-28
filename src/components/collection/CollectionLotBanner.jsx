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
  clientLotProgress,
  cellStats,
  focus = false,
}) {
  const scoped = cellStats?.metrics_scope === 'cell_recorded_volume_v1';
  const progress = scoped ? calculateProgressFallback(cellStats) : clientLotProgress ?? generalLot?.progress_percent ?? calculateProgressFallback(cellStats);
  const progressKnown = progress != null && Number.isFinite(Number(progress));
  return (
    <section
      data-testid="collection-lot-banner"
      className={`rounded-2xl border-2 border-emerald-600 bg-gradient-to-r from-emerald-950 via-emerald-900 to-emerald-800 px-5 py-4 text-white shadow-lg ${focus ? 'sm:px-6 sm:py-4' : ''}`}
    >
      <div className="grid gap-4 sm:grid-cols-[1.2fr_1fr_auto] sm:items-center">
        <div>
          <p className="text-[11px] font-extrabold uppercase tracking-widest text-emerald-200">Lote Geral</p>
          <p className="mt-1 break-all font-mono text-3xl font-black leading-tight sm:text-4xl">
            {generalLot?.general_lot_code || 'Aguardando identificação'}
          </p>
        </div>
        <div className="border-emerald-500/40 sm:border-l sm:pl-5">
          <p className="text-[11px] font-bold uppercase tracking-wider text-emerald-200">Pedido</p>
          <p className="mt-1 break-all font-mono text-2xl font-extrabold">{clientLotCode || 'Aguardando leitura'}</p>
          {customerName && <p className="mt-1 text-xs font-medium text-emerald-100">{customerName}</p>}
        </div>
        <div className="rounded-xl border border-white/15 bg-white/10 px-4 py-3 sm:text-right">
          <p className="text-[10px] font-bold uppercase tracking-wider text-emerald-100">Atendimento do Pedido</p>
          <p className="mt-1 text-2xl font-black tabular-nums">
            {progressKnown ? `${Number(progress).toLocaleString('pt-BR', { maximumFractionDigits: 1 })}%` : '—'}
          </p>
          <p className="mt-0.5 text-[10px] font-semibold text-emerald-100/85">por célula produtiva</p>
        </div>
      </div>
    </section>
  );
}
