import { useEffect, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { useAuth } from '@/lib/AuthContext';
import { canUserViewRoute } from '@/config/appRoutes';
import { clearShiftCenterTrail, readShiftCenterTrail, SHIFT_CENTER_PATH } from '@/lib/shiftCenterNavigation';
import ShiftCenterShortcuts from './ShiftCenterShortcuts';
import '@/styles/shift-center.css';

/** Mantém os atalhos da central no topo das páginas abertas a partir dela. */
export default function ShiftCenterTrail() {
  const { pathname } = useLocation();
  const { user } = useAuth();
  const [active, setActive] = useState(() => readShiftCenterTrail(user?.id));
  useEffect(() => { setActive(readShiftCenterTrail(user?.id)); }, [pathname, user?.id]);
  if (!active || !user || pathname === SHIFT_CENTER_PATH || !canUserViewRoute(user, SHIFT_CENTER_PATH)) return null;
  return (
    <div className="lf-shift-trail">
      <ShiftCenterShortcuts user={user} pathname={pathname} variant="trail" onClose={() => { clearShiftCenterTrail(); setActive(false); }} />
    </div>
  );
}
