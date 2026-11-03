import { DismissibleDetails } from '@/components/ui/dismissible-details';
/** Native disclosure keeps every consultation action reachable by keyboard and touch. */
export default function ConsultationActionMenu({ label = 'Mais ações da seleção', children, className = '' }) {
  return <DismissibleDetails className={`block1-action-menu ${className}`} onKeyDown={event => {
    if (event.key === 'Escape') {
      event.currentTarget.open = false;
      event.currentTarget.querySelector('summary')?.focus();
      event.stopPropagation();
    }
  }}>
    <summary role="button" aria-label={label} title={label}>•••</summary>
    <div className="block1-action-menu-content">{children}</div>
  </DismissibleDetails>;
}
