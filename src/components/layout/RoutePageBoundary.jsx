import { Component, Suspense } from 'react';
import { Link, useLocation } from 'react-router-dom';

class PageErrorBoundary extends Component {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  componentDidCatch(error) { console.error('[LeoFlow] Falha ao abrir página:', error); }
  render() {
    if (!this.state.failed) return this.props.children;
    return <section role="alert" className="m-4 space-y-3 rounded-xl border border-border bg-card p-5 text-sm">
      <h1 className="font-semibold">Não foi possível carregar esta página</h1>
      <p>Acesse outra página pelo menu ou recarregue para tentar novamente.</p>
      <div className="flex flex-wrap gap-3">
        <button type="button" onClick={() => window.location.reload()} className="rounded-lg border px-3 py-2 font-medium">Recarregar página</button>
        <Link to="/" className="rounded-lg border px-3 py-2 font-medium">Ir para o painel</Link>
      </div>
    </section>;
  }
}

// Only the routed page waits for its module. Navigation and the authenticated
// workspace stay mounted and usable while another page's code is downloading.
export default function RoutePageBoundary({ children }) {
  const { pathname } = useLocation();
  return <PageErrorBoundary key={pathname}>
    <Suspense fallback={<div role="status" aria-live="polite" aria-busy="true" className="p-6 text-sm text-muted-foreground">Carregando página…</div>}>
      {children}
    </Suspense>
  </PageErrorBoundary>;
}
