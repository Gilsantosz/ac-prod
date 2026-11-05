import { Navigate, useLocation } from 'react-router-dom';
import { useAuth } from '@/lib/AuthContext';
import UserNotRegisteredError from '@/components/UserNotRegisteredError';

const publicPaths = new Set(['/login', '/register', '/forgot-password', '/reset-password', '/guia-montagem']);

export default function AuthRouteBoundary({ children }) {
  const { isLoadingAuth, authError } = useAuth();
  const { pathname } = useLocation();
  // A background retry or a submitted credential must not unmount the form.
  // Private pages still pass through this boundary and ProtectedRoute/RBAC.
  if (publicPaths.has(pathname.replace(/\/+$/, '') || '/')) return children;
  if (isLoadingAuth) return <div className="fixed inset-0 flex items-center justify-center" role="status" aria-label="Validando acesso">
    <div className="w-8 h-8 border-4 border-slate-200 border-t-slate-800 rounded-full animate-spin" />
  </div>;
  if (authError?.type === 'user_not_registered') return <UserNotRegisteredError />;
  if (authError?.type === 'auth_required') return <Navigate to="/login" replace />;
  return children;
}
