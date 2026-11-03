import { ChevronLeft, ChevronRight } from 'lucide-react';
import { Button } from '@/components/ui/button';
export default function ReferencePager({
  count,
  page,
  pageSize,
  onPageChange,
  onPageSizeChange,
  label = 'registros',
  disabled = false
}) {
  const pages = Math.max(1, Math.ceil(count / pageSize));
  const current = Math.min(Math.max(1, page), pages);
  const first = Math.max(1, Math.min(current - 1, pages - 2));
  return <footer className="b3-reference-pager" aria-label={`Paginação de ${label}`}>
    <span role="status">{count ? (current - 1) * pageSize + 1 : 0}–{Math.min(current * pageSize, count)} de {count} {label}</span>
    <div className="b3-pager-controls"><Button variant="outline" size="icon" aria-label={`Página anterior de ${label}`} disabled={disabled || current === 1} onClick={() => onPageChange(current - 1)}><ChevronLeft className="size-4" /></Button>
      {Array.from({
        length: Math.min(3, pages)
      }, (_, index) => first + index).map(value => <Button key={value} variant={value === current ? 'default' : 'outline'} aria-label={`Página ${value} de ${label}`} aria-current={value === current ? 'page' : undefined} disabled={disabled} onClick={() => onPageChange(value)}>{value}</Button>)}
      <Button variant="outline" size="icon" aria-label={`Próxima página de ${label}`} disabled={disabled || current === pages} onClick={() => onPageChange(current + 1)}><ChevronRight className="size-4" /></Button>
    </div>
    {onPageSizeChange && <label>Exibir <select aria-label={`Quantidade de ${label} por página`} disabled={disabled} value={pageSize} onChange={event => onPageSizeChange(Number(event.target.value))}>{[10, 20, 50].map(value => <option key={value} value={value}>{value}</option>)}</select></label>}
  </footer>;
}
