import { useMemo, useState } from "react";
import { Layers, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { formatNumber } from "@/lib/capacityEngineService";
import { chosenLots, openLots, saveLotScope } from "@/lib/capacityLots";

const plural = (count, one, many) => `${formatNumber(count)} ${count === 1 ? one : many}`;
const day = (iso) => (iso ? `${iso.slice(8, 10)}/${iso.slice(5, 7)}` : "");

/** Lotes que entram na conta da Capacidade: automático (todos os abertos) ou os escolhidos, um ou vários. */
export default function LotScopePicker({ board, preview, onPreview, canManage, onSaved, progress }) {
  const [open, setOpen] = useState(false);
  const chosen = chosenLots(board);
  const mode = preview ? "preview" : board?.lots?.mode ?? "auto";
  const pieces = chosen.reduce((sum, lot) => sum + Number(lot.pieces || 0), 0);
  const label = mode === "auto" ? "Automático" : mode === "preview" ? "Simulação" : "Escolhidos";
  return (
    <div className="capacity-lots">
      <span className="block text-sm text-muted-foreground">Lotes no cálculo</span>
      <div className="flex flex-wrap items-center gap-2">
        <Button type="button" variant="outline" className="h-9 max-w-full" onClick={() => setOpen(true)} aria-haspopup="dialog">
          <Layers className="size-4" aria-hidden="true" />
          <span className="truncate">{label} · {plural(chosen.length, "lote", "lotes")}{pieces ? ` · ${plural(pieces, "peça", "peças")}` : ""}</span>
        </Button>
        {preview && <Button type="button" size="sm" variant="ghost" onClick={() => onPreview(null)}>Sair da simulação</Button>}
        {progress && <span role="status" className="inline-flex items-center gap-1 text-xs text-muted-foreground"><Loader2 className="size-3 animate-spin" aria-hidden="true" />Montando plano de corte, lote {progress.done + 1} de {progress.total}</span>}
      </div>
      {open && <LotScopeDialog board={board} preview={preview} canManage={canManage} onClose={() => setOpen(false)}
        onPreview={(ids) => { onPreview(ids); setOpen(false); }} onSaved={() => { onPreview(null); setOpen(false); onSaved?.(); }} />}
    </div>
  );
}

function LotScopeDialog({ board, preview, canManage, onClose, onPreview, onSaved }) {
  const lots = useMemo(() => {
    const byId = new Map([...openLots(board), ...chosenLots(board)].map((lot) => [lot.batch_id, lot]));
    return [...byId.values()];
  }, [board]);
  const [mode, setMode] = useState(preview || board?.lots?.mode === "manual" ? "manual" : "auto");
  const [ids, setIds] = useState(() => new Set(preview ?? chosenLots(board).map((lot) => lot.batch_id)));
  const [busy, setBusy] = useState(false);
  const selected = mode === "auto" ? lots.filter((lot) => lot.open) : lots.filter((lot) => ids.has(lot.batch_id));
  const total = (field) => selected.reduce((sum, lot) => sum + Number(lot[field] || 0), 0);
  const toggle = (id) => setIds((current) => { const next = new Set(current); if (!next.delete(id)) next.add(id); return next; });
  async function save() {
    setBusy(true);
    try {
      await saveLotScope({ mode, batches: mode === "manual" ? selected.map((lot) => lot.batch_id) : [] });
      toast.success(mode === "auto" ? "A Capacidade usa todos os lotes abertos." : `A Capacidade usa ${plural(selected.length, "lote", "lotes")}.`);
      onSaved();
    } catch (error) { toast.error(error.message); setBusy(false); }
  }
  return (
    <Dialog open onOpenChange={(value) => { if (!value && !busy) onClose(); }}>
      <DialogContent className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>Lotes no cálculo</DialogTitle>
          <DialogDescription>A necessidade de cada etapa sai do roteiro das peças destes lotes. As metas cadastradas não mudam.</DialogDescription>
        </DialogHeader>
        <fieldset className="grid gap-2 sm:grid-cols-2">
          <legend className="sr-only">Como escolher os lotes</legend>
          {[["auto", "Automático", "Todos os lotes abertos. Lote importado entra sozinho e lote concluído sai."], ["manual", "Escolher lotes", "Um ou mais lotes, os que você marcar."]].map(([value, title, text]) => (
            <label key={value} className="capacity-lot-mode" data-checked={mode === value}>
              <input type="radio" name="lot-mode" value={value} checked={mode === value} onChange={() => setMode(value)} />
              <span><strong>{title}</strong><small>{text}</small></span>
            </label>
          ))}
        </fieldset>
        <ul className="capacity-lot-list" aria-label="Lotes abertos">
          {lots.map((lot) => {
            const checked = mode === "auto" ? lot.open : ids.has(lot.batch_id);
            return (
              <li key={lot.batch_id}>
                <label data-disabled={mode === "auto"}>
                  <input type="checkbox" checked={checked} disabled={mode === "auto"} onChange={() => toggle(lot.batch_id)} />
                  <strong>{lot.code}</strong>
                  <span>{plural(Number(lot.pieces), "peça", "peças")}{Number(lot.pending) < Number(lot.pieces) ? ` · faltam ${formatNumber(lot.pending)}` : ""}</span>
                  <span>{lot.sheets != null ? plural(Number(lot.sheets), "chapa", "chapas") : ""}</span>
                  <small>{lot.open ? `importado ${day(lot.imported_on)}` : "encerrado"}</small>
                </label>
              </li>
            );
          })}
          {!lots.length && <li className="p-3 text-sm text-muted-foreground">Nenhum lote aberto. Importe um lote no PCP para calcular a Capacidade por ele.</li>}
        </ul>
        <p className="text-sm" aria-live="polite"><strong>{plural(selected.length, "lote", "lotes")}</strong> · {plural(total("pieces"), "peça", "peças")}{total("pending") < total("pieces") ? ` · faltam ${formatNumber(total("pending"))}` : ""}</p>
        <DialogFooter className="gap-2">
          <Button type="button" variant="outline" disabled={busy || !selected.length} onClick={() => onPreview(selected.map((lot) => lot.batch_id))}>Só simular</Button>
          {canManage && <Button type="button" disabled={busy || !selected.length} onClick={save}>{busy && <Loader2 className="size-4 animate-spin" />}Usar no setor</Button>}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
