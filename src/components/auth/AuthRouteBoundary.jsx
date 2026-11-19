import { Navigate, useLocation } from 'react-router-dom';
import { useAuth } from '@/lib/AuthContext';
import UserNotRegisteredError from '@/components/UserNotRegisteredError';

const publicPaths = new Set(['/login', '/register', '/forgot-password', '/reset-password', '/guia-montagem']);

export default function AuthRouteBoundary({ children }) {
  const { isLoadingAuth, authError, checkUserAuth, logout } = useAuth();
  const { pathname } = useLocation();
  // A background retry or a submitted credential must not unmount the form.
  // Private pages still pass through this boundary and ProtectedRoute/RBAC.
  if (publicPaths.has(pathname.replace(/\/+$/, '') || '/')) return children;
  if (isLoadingAuth) return <div className="fixed inset-0 flex items-center justify-center" role="status" aria-label="Validando acesso">
    <div className="w-8 h-8 border-4 border-slate-200 border-t-slate-800 rounded-full animate-spin" />
  </div>;
  if (authError?.type === 'user_not_registered') return <UserNotRegisteredError />;
  if (authError?.type === 'auth_unavailable') return <main className="min-h-screen flex items-center justify-center bg-background p-6">
    <section className="max-w-md space-y-4 rounded-xl border bg-card p-6 text-card-foreground" role="alert">
      <h1 className="text-xl font-semibold">Reconectando sua sessão</h1>
      <p className="text-sm text-muted-foreground">Não foi possível validar a conexão agora. Sua página será reaberta assim que a conexão voltar.</p>
      <div className="flex flex-wrap gap-3">
        <button type="button" onClick={checkUserAuth} className="rounded-lg bg-primary px-4 py-2 text-sm font-medium text-primary-foreground">Tentar novamente</button>
        <button type="button" onClick={() => logout()} className="rounded-lg border px-4 py-2 text-sm font-medium">Sair do sistema</button>
      </div>
    </section>
  </main>;
  if (authError?.type === 'auth_required') return <Navigate to="/login" replace />;
  return children;
}
