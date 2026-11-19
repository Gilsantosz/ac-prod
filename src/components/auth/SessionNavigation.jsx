import { useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '@/lib/AuthContext';
import { readSessionNavigation, saveSessionNavigation } from '@/lib/sessionNavigation';

export default function SessionNavigation({ children }) {
  const { user, isAuthenticated, isLoadingAuth, authChecked, authError } = useAuth();
  const location = useLocation();
  const navigate = useNavigate();
  const [bootResolved, setBootResolved] = useState(false);
  const lastSaved = useRef(null);
  const path = `${location.pathname}${location.search}${location.hash}`;
  const launchedAtRoot = useRef(path === '/' || path === '/ac-prod' || path === '/ac-prod/').current;
  const ready = authChecked && !isLoadingAuth && !authError;
  const target = ready && isAuthenticated && !bootResolved && launchedAtRoot
    ? readSessionNavigation(user) : null;

  useEffect(() => {
    if (!ready) return;
    setBootResolved(true);
    if (target && target !== path) {
      navigate(target, { replace: true });
      return;
    }
    if (!isAuthenticated) {
      lastSaved.current = null;
    } else if (lastSaved.current?.userId !== user?.id || lastSaved.current?.path !== path) {
      saveSessionNavigation(user, path);
      lastSaved.current = { userId: user?.id, path };
    }
  }, [ready, target, path, user, isAuthenticated, navigate]);

  // Resolve startup before mounting the dashboard/sector workspace. Later
  // navigation (including an explicit Home click or browser Back) stays normal.
  if (target && target !== path) return null;
  return children;
}
