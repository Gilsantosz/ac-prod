import { ChevronLeft, ChevronRight } from 'lucide-react';

export const LOG_VIEW_SIZE = 10;
export const batchForLogPage = (page, batchSize) => Math.floor(page * LOG_VIEW_SIZE / batchSize);

// The API returns a bounded batch and a sentinel, not an expensive audit count.
// Only offer pages supported by that response. A terminal batch gives an exact total.
export function logPageSlice(result, page, batchSize) {
  const start = batchForLogPage(page, batchSize) * batchSize;
  const all = result?.rows || [];
  const offset = page * LOG_VIEW_SIZE - start;
  const end = start + all.length;
  return { rows: all.slice(offset, offset + LOG_VIEW_SIZE),
    total: result && !result.hasMore && (all.length || !start) ? end : null,
    knownPages: Math.max(page + 1, Math.ceil((end + (result?.hasMore ? 1 : 0)) / LOG_VIEW_SIZE)),
  };
}

export function formatRecordDate(value) {
  const time = new Date(value);
  if (!value || Number.isNaN(time.getTime())) return '—';
  return `${time.toLocaleDateString('pt-BR')}  ${time.toLocaleTimeString('pt-BR', {hour:'2-digit',minute:'2-digit'})}`;
}

export function RecordsPager({ page, pageSize, length, total, knownPages, onPage, disabled, noun = 'registros', prev = 'Anterior', next = 'Próxima', textArrows = false }) {
  const pages = Math.max(1, knownPages || 1);
  const windowStart = Math.max(0, Math.min(page - 2, pages - 5));
  const indices = [...new Set([0, ...Array.from({length: Math.min(5, pages)}, (_, i) => windowStart + i), pages - 1])].sort((a, b) => a-b);
  return <nav className="records-pager" aria-label={`Paginação de ${noun}`}>
    <span aria-live="polite">{length ? `Exibindo ${page * pageSize + 1}–${page * pageSize + length}${total != null ? ` de ${total}` : ''} ${noun}` : `Nenhum registro nesta página`}</span>
    <div className="records-pages">
      <button type="button" disabled={disabled || page === 0} aria-label={prev} onClick={() => onPage(page-1)}><ChevronLeft />{textArrows && <span>{prev}</span>}</button>
      {indices.map((index, i) => <span className="records-page-item" key={index}>{i > 0 && index - indices[i-1] > 1 && <span aria-hidden="true">…</span>}
        <button type="button" aria-label={`Página ${index+1}`} aria-current={page === index ? 'page' : undefined} disabled={disabled} onClick={() => onPage(index)}>{index+1}</button></span>)}
      <button type="button" disabled={disabled || page >= pages - 1} aria-label={next} onClick={() => onPage(page+1)}>{textArrows && <span>{next}</span>}<ChevronRight /></button>
    </div>
  </nav>;
}
