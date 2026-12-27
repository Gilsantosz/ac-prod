import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ChevronDown, Loader2, Scissors } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { formatNumber } from "@/lib/capacityEngineService";
import { chosenLots, fetchLotPlans, loadCutPlan } from "@/lib/capacityLots";

const percent = (value, digits = 0) => (value == null || !Number.isFinite(Number(value)) ? "—" : `${formatNumber(Number(value) * 100, digits)}%`);
const sum = (rows, field) => rows.reduce((total, row) => total + Number(row?.[field] ?? 0), 0);

/** Área das chapas novas de um resumo de corte (o banco guarda por material). */
function totals(plans) {
  const materials = plans.flatMap((plan) => plan.cut?.materials ?? []);
  const sheetArea = materials.reduce((total, m) => total + Number(m.sheets) * Number(m.sheet_m2), 0);
  const cut = materials.filter((m) => !m.from_offcut);
  return { sheets: sum(materials, "sheets"), pieces: sum(cut, "pieces"), yield: sheetArea ? sum(cut, "area_m2") / sheetArea : null,
    offcut: sheetArea ? sum(materials, "offcut_m2") / sheetArea : null, scrap: sheetArea ? sum(materials, "scrap_m2") / sheetArea : null };
}

/** Plano de corte dos lotes da conta: chapas, aproveitamento, sobra que volta para o estoque e perda. */
export default function LotCutPlan({ board, scopeKey, batches }) {
  const [open, setOpen] = useState(false);
  const [drawing, setDrawing] = useState(null);
  const lots = chosenLots(board);
  const sheets = lots.reduce((total, lot) => total + Number(lot.sheets ?? 0), 0);
  // O detalhe por material só é lido quando a pessoa abre.
  const plans = useQuery({
    queryKey: ["capacity-engine", "lot-plans", ...scopeKey, lots.map((lot) => `${lot.batch_id}:${lot.sheets}`).join()],
    queryFn: ({ signal }) => fetchLotPlans({ batches, signal }),
    enabled: open && lots.some((lot) => lot.sheets != null),
    staleTime: 300000,
  });
  if (!lots.length) return null;
  const rows = plans.data ?? [];
  const all = totals(rows);
  return (
    <section aria-label="Plano de corte dos lotes" className="capacity-cut">
      <button type="button" className="capacity-cut-toggle" aria-expanded={open} onClick={() => setOpen((value) => !value)}>
        <Scissors className="size-4" aria-hidden="true" />
        <strong>Plano de corte</strong>
        <span>{sheets ? `${formatNumber(sheets)} chapas para ${formatNumber(lots.length)} ${lots.length === 1 ? "lote" : "lotes"}` : "ainda não calculado"}</span>
        <ChevronDown className={`size-4 ${open ? "rotate-180" : ""}`} aria-hidden="true" />
      </button>
      {open && (plans.isLoading ? <p role="status" className="p-3 text-sm text-muted-foreground">Carregando o plano de corte…</p>
        : plans.error ? <p role="alert" className="p-3 text-sm text-destructive">{plans.error.message}</p>
          : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="text-left text-muted-foreground"><tr><th className="p-2">Lote</th><th className="p-2">Peças</th><th className="p-2">Chapas</th><th className="p-2">Peças por chapa</th><th className="p-2">Aproveitamento</th><th className="p-2">Sobra para estoque</th><th className="p-2">Perda</th><th className="p-2"><span className="sr-only">Ações</span></th></tr></thead>
                <tbody>
                  {rows.map((plan) => { const t = totals([plan]); return (
                    <tr key={plan.batch_id} className="border-t border-border tabular-nums">
                      <td className="p-2 font-medium">{plan.code}</td><td className="p-2">{formatNumber(plan.route_load?.cut)}</td><td className="p-2">{plan.cut ? formatNumber(t.sheets) : "—"}</td>
                      <td className="p-2">{t.sheets ? formatNumber(t.pieces / t.sheets, 1) : "—"}</td><td className="p-2">{percent(t.yield)}</td><td className="p-2">{percent(t.offcut)}</td><td className="p-2">{percent(t.scrap)}</td>
                      <td className="p-2 text-right"><Button size="sm" variant="outline" onClick={() => setDrawing(plan)}>Ver chapas</Button></td>
                    </tr>); })}
                </tbody>
                {rows.length > 1 && <tfoot><tr className="border-t border-border font-semibold tabular-nums"><td className="p-2">Total</td><td className="p-2">{formatNumber(rows.reduce((n, plan) => n + Number(plan.route_load?.cut ?? 0), 0))}</td><td className="p-2">{formatNumber(all.sheets)}</td>
                  <td className="p-2">{all.sheets ? formatNumber(all.pieces / all.sheets, 1) : "—"}</td><td className="p-2">{percent(all.yield)}</td><td className="p-2">{percent(all.offcut)}</td><td className="p-2">{percent(all.scrap)}</td><td /></tr></tfoot>}
              </table>
              <p className="p-2 text-xs text-muted-foreground">Cálculo de planejamento com serra, refilo e sentido do veio. O plano que vai para a seccionadora continua sendo o do Promob.</p>
            </div>
          ))}
      {drawing && <CutDrawing plan={drawing} scopeKey={scopeKey} onClose={() => setDrawing(null)} />}
    </section>
  );
}

const SHEETS_PER_PAGE = 6;
function CutDrawing({ plan, scopeKey, onClose }) {
  const [key, setKey] = useState("");
  const [shown, setShown] = useState(SHEETS_PER_PAGE);
  const drawing = useQuery({
    queryKey: ["capacity-engine", "cut-drawing", ...scopeKey, plan.batch_id, plan.computed_at],
    queryFn: ({ signal }) => loadCutPlan({ batchId: plan.batch_id, signal }),
    staleTime: Infinity, gcTime: 60000,
  });
  const materials = (drawing.data?.materials ?? []).map((m) => ({ ...m, key: `${m.material}|${m.thickness}` }));
  const current = materials.find((m) => m.key === key) ?? materials.find((m) => m.layouts.length);
  return (
    <Dialog open onOpenChange={(value) => { if (!value) onClose(); }}>
      <DialogContent className="sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>Chapas do lote {plan.code}</DialogTitle>
          <DialogDescription>Peças em azul e sobra aproveitável em verde. O restante é serra, refilo e retalho.</DialogDescription>
        </DialogHeader>
        {drawing.isLoading && <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="size-4 animate-spin" />Montando as chapas…</p>}
        {drawing.error && <p role="alert" className="text-sm text-destructive">{drawing.error.message}</p>}
        {current && (
          <>
            <label className="text-sm"><span className="block text-muted-foreground">Material</span>
              <select className="h-9 w-full rounded-md border border-border bg-background px-2 text-sm" value={current.key} onChange={(event) => { setKey(event.target.value); setShown(SHEETS_PER_PAGE); }}>
                {materials.map((m) => <option key={m.key} value={m.key}>{m.material} · {m.stockOffcut ? "sai de sobra" : `${formatNumber(m.sheets)} ${m.sheets === 1 ? "chapa" : "chapas"}`}</option>)}
              </select>
            </label>
            <p className="text-sm">{formatNumber(current.pieces)} {current.pieces === 1 ? "peça" : "peças"} · {formatNumber(current.sheets)} {current.sheets === 1 ? "chapa" : "chapas"} · {percent(current.yield)} de aproveitamento · {current.grain ? "respeita o sentido do veio" : "cor lisa, a peça pode girar"}{current.crossed > 0 ? ` · ${formatNumber(current.crossed)} só ${current.crossed === 1 ? "cabe atravessada" : "cabem atravessadas"}` : ""}{current.oversized > 0 ? ` · ${formatNumber(current.oversized)} maior que a chapa` : ""}</p>
            <ol className="capacity-sheets">
              {current.layouts.slice(0, shown).map((sheet, index) => <li key={index}><SheetDrawing sheet={sheet} format={current.sheet} trim={drawing.data.settings.trim} /><small>Chapa {index + 1} · {percent(sheet.used / (current.sheet.length * current.sheet.width))}</small></li>)}
            </ol>
            {current.layouts.length > shown && <Button variant="outline" onClick={() => setShown((value) => value + SHEETS_PER_PAGE)}>Mostrar mais chapas</Button>}
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}

function SheetDrawing({ sheet, format, trim }) {
  return (
    <svg viewBox={`0 0 ${format.length} ${format.width}`} role="img" aria-label={`Chapa de ${format.length} por ${format.width} mm com ${sheet.placed.length} peças`} className="capacity-sheet">
      <rect width={format.length} height={format.width} className="capacity-sheet-board" />
      <g transform={`translate(${trim} ${trim})`}>
        {sheet.offcuts.map((f, i) => <rect key={`s${i}`} x={f.x} y={f.y} width={f.length} height={f.width} className="capacity-sheet-offcut" />)}
        {sheet.placed.map((p, i) => (
          <g key={i}>
            <rect x={p.x} y={p.y} width={p.length} height={p.width} className="capacity-sheet-piece" />
            {p.length >= 330 && p.width >= 90 && <text x={p.x + p.length / 2} y={p.y + p.width / 2} fontSize="58" textAnchor="middle" dominantBaseline="central">{formatNumber(p.turned ? p.width : p.length)} × {formatNumber(p.turned ? p.length : p.width)}</text>}
          </g>
        ))}
      </g>
    </svg>
  );
}
