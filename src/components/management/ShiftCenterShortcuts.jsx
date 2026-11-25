import { Link } from 'react-router-dom';
import { ArrowLeft, X } from 'lucide-react';
import { canUserViewRoute } from '@/config/appRoutes';
import VisualIcon from '@/components/ui/VisualIcon';
import { activeShortcut, markShiftCenterTrail, SHIFT_CENTER_PATH, SHIFT_CENTER_SHORTCUTS } from '@/lib/shiftCenterNavigation';

/**
 * Barra de atalhos da Central do Turno. Na central fica no topo; nas páginas
 * abertas a partir dela vira a trilha com "Voltar à Central".
 */
export default function ShiftCenterShortcuts({ user, pathname, variant = 'center', onClose, searchByPath = null }) {
  const items = SHIFT_CENTER_SHORTCUTS.filter(item => canUserViewRoute(user, item.path));
  const active = activeShortcut(pathname);
  const trail = variant === 'trail';
  return (
    <nav aria-label={trail ? 'Conferência da Central do Turno' : 'Atalhos da Central do Turno'}
      className={`lf-shift-shortcuts ${trail ? 'lf-shift-shortcuts--trail' : ''}`}>
      {trail && (
        <Link to={SHIFT_CENTER_PATH} className="lf-shift-shortcut lf-shift-shortcut--back">
          <ArrowLeft aria-hidden="true" className="h-4 w-4" />Voltar à Central
        </Link>
      )}
      <div className="lf-shift-shortcuts-list">
        {items.map(item => (
          <Link key={item.path} to={searchByPath?.[item.path] ? `${item.path}?${searchByPath[item.path]}` : item.path} aria-current={active === item.path ? 'page' : undefined}
            onClick={() => markShiftCenterTrail(user?.id)}
            className={`lf-shift-shortcut ${active === item.path ? 'is-active' : ''}`}>
            <VisualIcon kind={item.kind} category="management" className="size-6 rounded-lg" iconClassName="size-3.5" />{item.label}
          </Link>
        ))}
      </div>
      {trail && onClose && (
        <button type="button" onClick={onClose} className="lf-shift-shortcut-close" aria-label="Fechar atalhos da Central do Turno">
          <X aria-hidden="true" className="h-4 w-4" />
        </button>
      )}
    </nav>
  );
}
