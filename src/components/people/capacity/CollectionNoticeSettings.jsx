import { CollectionAbsenceNoticeCard } from "@/components/collection/CollectionAbsenceNotice";
import { NOTICE_KINDS, NOTICE_LIMITS, SENSITIVE_NOTICE_KINDS, normalizeCollectionNotice } from "@/lib/collectionNotices";

const addDays = (iso, days) => {
  const date = new Date(`${iso}T12:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
};
const civilToday = () => new Intl.DateTimeFormat("sv-SE", { timeZone: "America/Sao_Paulo" }).format(new Date());

// Exemplos fictícios só para a prévia: um de cada tipo, em datas que caem na janela escolhida.
const SAMPLE = [
  { kind: "ferias", start: 12, end: 31, status: "confirmada" },
  { kind: "falta_parcial", start: 0, end: 0, status: "confirmada", times: ["14:30", "16:00"] },
  { kind: "falta", start: -2, end: -2, status: "confirmada" },
  { kind: "folga", start: 5, end: 5, status: "previa" },
  { kind: "treinamento", start: 3, end: 3, status: "confirmada" },
  { kind: "atraso", start: -1, end: -1, status: "confirmada", times: ["06:00", "06:40"] },
  { kind: "saida_antecipada", start: -3, end: -3, status: "confirmada", times: ["13:00", "14:45"] },
  { kind: "atestado", start: -4, end: -4, status: "confirmada" },
  { kind: "afastamento", start: 8, end: 15, status: "confirmada" },
];

export function previewNoticeItems(notice, today = civilToday()) {
  const filter = normalizeCollectionNotice(notice);
  return SAMPLE.filter((row) => filter.kinds.includes(row.kind)
    && (row.status === "confirmada" || filter.include_previa)
    && row.end >= -filter.days_back && row.start <= filter.days_ahead)
    .map((row, index) => ({
      id: `exemplo-${index}`,
      kind: row.kind,
      status: row.status,
      all_day: !row.times,
      starts_on: addDays(today, row.start),
      ends_on: addDays(today, row.end),
      starts_time: row.times?.[0] || null,
      ends_time: row.times?.[1] || null,
      current: row.start <= 0 && row.end >= 0,
      today,
    }))
    .sort((a, b) => Number(b.current) - Number(a.current) || a.starts_on.localeCompare(b.starts_on))
    .slice(0, 6);
}

/** O que o colaborador vê na coleta: liga/desliga, tipos, prévias e janela de dias. */
export default function CollectionNoticeSettings({ enabled, notice, onChange, field }) {
  const value = normalizeCollectionNotice(notice);
  const set = (patch) => onChange({ enabled, notice: { ...value, ...patch } });
  const toggleKind = (kind) => set({ kinds: value.kinds.includes(kind) ? value.kinds.filter((item) => item !== kind) : [...value.kinds, kind] });
  const items = enabled ? previewNoticeItems(value) : [];
  return (
    <fieldset className="mt-5 min-w-0 rounded-xl border border-border p-4" aria-label="Aviso de férias e ausências na coleta">
      <legend className="px-1 text-sm font-semibold">Aviso na coleta</legend>
      <label className="flex items-center gap-2 text-sm font-medium">
        <input type="checkbox" checked={enabled} onChange={(event) => onChange({ enabled: event.target.checked, notice: value })} />
        Mostrar ao colaborador as próprias férias e ausências quando ele entrar na coleta
      </label>
      <div className={`mt-3 grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)] ${enabled ? "" : "pointer-events-none opacity-50"}`} aria-disabled={!enabled || undefined}>
        <div className="min-w-0 space-y-3">
          <div>
            <p className="text-xs font-semibold text-muted-foreground">O que mostrar</p>
            <div className="mt-1.5 flex flex-wrap gap-1.5" role="group" aria-label="Tipos mostrados na coleta">
              {NOTICE_KINDS.map(([kind, label]) => (
                <button key={kind} type="button" disabled={!enabled} aria-pressed={value.kinds.includes(kind)} onClick={() => toggleKind(kind)}
                  className={`min-h-8 rounded-md px-2.5 text-xs font-semibold ${value.kinds.includes(kind) ? "bg-blue-600 text-white" : "bg-muted text-muted-foreground"}`}>
                  {label}
                </button>
              ))}
            </div>
            {value.kinds.some((kind) => SENSITIVE_NOTICE_KINDS.has(kind)) && (
              <p className="mt-1.5 text-xs text-amber-700 dark:text-amber-300">Atestado e afastamento aparecem na tela da estação. Se ela é compartilhada, os colegas podem ver.</p>
            )}
          </div>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" disabled={!enabled} checked={value.include_previa} onChange={(event) => set({ include_previa: event.target.checked })} />
            Mostrar também férias e folgas ainda em análise
          </label>
          <div className="grid grid-cols-2 gap-3">
            <label className="text-sm">
              <span className="block text-muted-foreground">Avisar com antecedência de (dias)</span>
              <input type="number" min={NOTICE_LIMITS.days_ahead[0]} max={NOTICE_LIMITS.days_ahead[1]} disabled={!enabled} className={`${field} w-full`} value={notice?.days_ahead ?? value.days_ahead} onChange={(event) => set({ days_ahead: event.target.value })} />
            </label>
            <label className="text-sm">
              <span className="block text-muted-foreground">Mostrar as dos últimos (dias)</span>
              <input type="number" min={NOTICE_LIMITS.days_back[0]} max={NOTICE_LIMITS.days_back[1]} disabled={!enabled} className={`${field} w-full`} value={notice?.days_back ?? value.days_back} onChange={(event) => set({ days_back: event.target.value })} />
            </label>
          </div>
          <p className="text-xs text-muted-foreground">Cada colaborador vê só as próprias ausências (na coleta em equipe, as da equipe). Observações e motivos nunca aparecem.</p>
        </div>
        <div className="min-w-0">
          <p className="mb-1.5 text-xs font-semibold text-muted-foreground">Prévia com exemplos fictícios</p>
          {items.length
            ? <CollectionAbsenceNoticeCard items={items} preview />
            : <p className="rounded-xl border border-dashed border-border p-4 text-sm text-muted-foreground">{enabled ? "Com esse filtro, nenhum aviso aparece." : "O aviso está desligado: o colaborador não vê nada na coleta."}</p>}
        </div>
      </div>
    </fieldset>
  );
}
