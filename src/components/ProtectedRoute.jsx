import { useEffect } from 'react';
import { Link, Navigate, Outlet, useLocation } from 'react-router-dom';
import { useAuth } from '@/lib/AuthContext';
import UserNotRegisteredError from '@/components/UserNotRegisteredError';
import { Lock, ShieldAlert, ArrowLeft, LogOut } from 'lucide-react';
import { canUserViewRoute, getDefaultLandingPage, getRouteAccess, isRouteOnStandby, permissionLabels, resolveLandingPath } from '@/config/appRoutes';


const DefaultFallback = () => (
  <div className="fixed inset-0 flex items-center justify-center bg-slate-950/20 backdrop-blur-sm">
    <div className="w-8 h-8 border-4 border-slate-200 border-t-slate-800 rounded-full animate-spin"></div>
  </div>
);

export default function ProtectedRoute({ fallback = <DefaultFallback />, unauthenticatedElement }) {
  const { user, isAuthenticated, isLoadingAuth, authChecked, authError, checkUserAuth, logout } = useAuth();
  const location = useLocation();

  useEffect(() => {
    if (!authChecked && !isLoadingAuth) {
      checkUserAuth();
    }
  }, [authChecked, isLoadingAuth, checkUserAuth]);

  if (isLoadingAuth || !authChecked) {
    return fallback;
  }

  if (authError) {
    if (authError.type === 'user_not_registered') {
      return <UserNotRegisteredError />;
    }
    return unauthenticatedElement;
  }

  if (!isAuthenticated) {
    return unauthenticatedElement;
  }

  const path = location.pathname;
  const standby = isRouteOnStandby(path);
  if (standby || !canUserViewRoute(user, path)) {
    const landingPage = getDefaultLandingPage(user);
    const access = getRouteAccess(path);
    if (landingPage && (standby || access.path === '/' || access.path === resolveLandingPath(user?.default_page))) {
      return <Navigate to={landingPage} replace />;
    }

    const requiredPermissionLabel = `Permissão requerida: ${permissionLabels[access.viewPermission] || access.viewPermission || 'acesso à página'}`;
    return (
      <div className="min-h-screen bg-slate-950 flex items-center justify-center p-4 relative overflow-hidden">
        {/* Efeito de luz ambiente de fundo */}
        <div className="absolute w-[300px] h-[300px] rounded-full bg-amber-500/10 blur-[100px] -top-10 -right-10 pointer-events-none" />
        <div className="absolute w-[300px] h-[300px] rounded-full bg-blue-500/5 blur-[100px] -bottom-10 -left-10 pointer-events-none" />

        <div className="w-full max-w-md bg-slate-900/60 backdrop-blur-xl border border-slate-800/80 rounded-2xl p-8 text-center space-y-6 shadow-2xl relative z-10">
          {/* Cadeado Brilhante */}
          <div className="mx-auto w-16 h-16 rounded-2xl bg-amber-500/10 flex items-center justify-center border border-amber-500/20 shadow-[0_0_20px_rgba(245,158,11,0.08)] relative overflow-hidden">
            <div className="absolute inset-0 bg-gradient-to-tr from-amber-500/20 to-transparent" />
            <Lock className="w-7 h-7 text-amber-500 animate-pulse relative z-10" />
          </div>

          <div className="space-y-2">
            <h2 className="text-xl font-bold text-slate-100">{landingPage ? 'Acesso Restrito' : 'Nenhuma página liberada'}</h2>
            <p className="text-sm text-slate-400 leading-relaxed">
              {landingPage ? 'Sua conta atual não possui privilégios necessários para acessar esta página.' : 'Peça ao administrador para liberar uma página para sua conta.'}
            </p>
          </div>

          {landingPage && requiredPermissionLabel && (
            <div className="bg-slate-950/80 border border-slate-800/60 px-4 py-3 rounded-xl text-left space-y-1.5">
              <span className="text-[10px] text-slate-500 font-semibold uppercase tracking-wider block">Permissão Requerida</span>
              <span className="text-sm text-amber-400 font-medium flex items-center gap-2">
                <ShieldAlert className="w-4 h-4 shrink-0" />
                {requiredPermissionLabel}
              </span>
            </div>
          )}

          <div className="flex flex-col gap-2.5 pt-2">
            {landingPage && <Link
              to={landingPage}
              className="w-full bg-primary hover:bg-primary/90 text-primary-foreground font-medium text-sm py-2.5 rounded-xl transition-all flex items-center justify-center gap-2 shadow-lg shadow-primary/10 hover:translate-y-[-1px] active:translate-y-0"
            >
              <ArrowLeft className="w-4 h-4" /> Ir para a página inicial
            </Link>}
            <button
              onClick={() => logout()}
              className="w-full border border-slate-850 hover:bg-slate-800/40 text-slate-400 hover:text-slate-350 font-medium text-sm py-2.5 rounded-xl transition-all flex items-center justify-center gap-2 hover:translate-y-[-1px] active:translate-y-0"
            >
              <LogOut className="w-4 h-4" /> Entrar com Outra Conta
            </button>
          </div>
        </div>
      </div>
    );
  }

  return <Outlet />;
}
