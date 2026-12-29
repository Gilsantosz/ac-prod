import ActivityTracker from '@/components/auth/ActivityTracker';
import React from 'react'
import { preflightReady } from '@/preflight'
import { startPwaUpdates } from '@/lib/pwaUpdates'
import { Toaster } from "@/components/ui/toaster"
import { QueryClientProvider } from '@tanstack/react-query'
import { queryClientInstance } from '@/lib/query-client'
import { BrowserRouter as Router, HashRouter, Route, Routes, useLocation, Navigate } from 'react-router-dom';
import CustomTitleBar from '@/components/desktop/CustomTitleBar';
import EnvironmentBanner from '@/components/layout/EnvironmentBanner';
import RoutePageBoundary from '@/components/layout/RoutePageBoundary';

import PageNotFound from './lib/PageNotFound';
import { AuthProvider, useAuth } from '@/lib/AuthContext';
import AuthRouteBoundary from '@/components/auth/AuthRouteBoundary';
import SessionNavigation from '@/components/auth/SessionNavigation';
import ScrollToTop from './components/ScrollToTop';
import ProtectedRoute from '@/components/ProtectedRoute';
import { Toaster as SonnerToaster } from 'sonner';
import AppLayout from '@/components/layout/AppLayout';
import WorkspaceSectionNavigation from '@/components/layout/WorkspaceSectionNavigation';
import { canUserViewRoute } from '@/config/appRoutes';
import KioskLayout from '@/components/layout/KioskLayout';
import { SectorWorkspaceProvider, SectorWorkspaceRoute } from '@/components/sectors/SectorWorkspace';
import { isSupabaseConfigured } from '@/lib/supabaseClient';
import LegacyCapacityRedirect from '@/pages/people/LegacyCapacityRedirect';
import { cellsCatalogUrl } from '@/lib/capacityEngineNavigation';


// Route components are stable module-level declarations. Large page/report
// dependencies are downloaded only for the page being opened.
function lazyPage(load) {
  const Page = React.lazy(load);
  return function DeferredPage(props) {
    return <RoutePageBoundary><Page {...props} /></RoutePageBoundary>;
  };
}

const OperationalReportPreviewPage = lazyPage(() => import('@/pages/OperationalReportPreviewPage'));
const Login = lazyPage(() => import('@/pages/Login'));
const ForgotPassword = lazyPage(() => import('@/pages/ForgotPassword'));
const ResetPassword = lazyPage(() => import('@/pages/ResetPassword'));
const KioskDashboard = lazyPage(() => import('@/pages/KioskDashboard'));
const Dashboard = lazyPage(() => import('@/pages/Dashboard'));
const DailySummary = lazyPage(() => import('@/pages/DailySummary'));
const ShiftControlCenter = lazyPage(() => import('@/pages/ShiftControlCenter'));
const ManualDailyReportPage = lazyPage(() => import('@/pages/ManualDailyReportPage'));
const OEE = lazyPage(() => import('@/pages/OEE'));
const Entry = lazyPage(() => import('@/pages/Entry'));
const Occurrences = lazyPage(() => import('@/pages/Occurrences'));
const CellsAndGoals = lazyPage(() => import('@/pages/CellsAndGoals'));
const Sectors = lazyPage(() => import('@/pages/Sectors'));
const Gamification = lazyPage(() => import('@/pages/Gamification'));
const Reports = lazyPage(() => import('@/pages/Reports'));
const Users = lazyPage(() => import('@/pages/Users'));
const Operators = lazyPage(() => import('@/pages/Operators'));
const PeopleOverview = lazyPage(() => import('@/pages/people/PeopleOverview'));
const VacationPlanning = lazyPage(() => import('@/pages/people/VacationPlanning'));
const PeopleCalendar = lazyPage(() => import('@/pages/people/PeopleCalendar'));
const Absences = lazyPage(() => import('@/pages/people/Absences'));
const CapacityEngine = lazyPage(() => import('@/pages/people/CapacityEngine'));
const PromobIntegration = lazyPage(() => import('@/pages/PromobIntegration'));
const PcpImportHistoryPage = lazyPage(() => import('@/pages/PcpImportHistoryPage'));
const SystemSettings = lazyPage(() => import('@/pages/SystemSettings'));
const AiOperations = lazyPage(() => import('@/pages/AiOperations'));
const ProductionRoutes = lazyPage(() => import('@/pages/ProductionRoutes'));
const CollectionPage = lazyPage(() => import('@/pages/CollectionPage'));
const MesAlertsPage = lazyPage(() => import('@/pages/MesAlertsPage'));
const MesAlertsDashboardPage = lazyPage(() => import('@/pages/MesAlertsDashboardPage'));
const LotIntegrity = lazyPage(() => import('@/pages/LotIntegrity'));
const LotTrackingDashboard = lazyPage(() => import('@/pages/LotTrackingDashboard'));
const JoineryPage = lazyPage(() => import('@/pages/JoineryPage'));
const PackagingLoads = lazyPage(() => import('@/pages/PackagingLoads'));
const ReplacementPage = lazyPage(() => import('@/pages/ReplacementPage'));
const ReplacementStationPage = lazyPage(() => import('@/pages/ReplacementStationPage'));
const QualityPage = lazyPage(() => import('@/pages/QualityPage'));
const Traceability = lazyPage(() => import('@/pages/Traceability'));
const SavedPieceLabels = lazyPage(() => import('@/pages/SavedPieceLabels'));
const PieceAssemblyGuide = lazyPage(() => import('@/pages/PieceAssemblyGuide'));
const MobilePieceConsultation = lazyPage(() => import('@/pages/MobilePieceConsultation'));
const OrderConsultation = lazyPage(() => import('@/pages/OrderConsultation'));

// No app instalado no iPhone a barra de status é translúcida: os avisos descem abaixo do entalhe
// e sobem acima da barra de gestos, sem cobrir o "fechar" de cada aviso.
const toastOffset = base => Object.fromEntries(['top', 'right', 'bottom', 'left']
  .map(side => [side, `calc(${base}px + env(safe-area-inset-${side}, 0px))`]));
const TOAST_OFFSET = toastOffset(24);
const TOAST_MOBILE_OFFSET = toastOffset(16);

// Células, máquinas e metas é uma aba da Capacidade. Quem tem só a permissão de células continua com a página própria.
const CellsCatalogRoute = () => {
  const { user } = useAuth();
  const { search } = useLocation();
  return canUserViewRoute(user, '/capacidade-turno') ? <Navigate to={cellsCatalogUrl(search)} replace /> : <CellsAndGoals />;
};

const AcProdRedirect = () => {
  const location = useLocation();
  const cleanPath = location.pathname.replace(/^\/ac-prod/, '');
  const target = cleanPath === '' ? '/' : cleanPath;
  return <Navigate to={`${target}${location.search}${location.hash}`} replace />;
};

const MissingSupabaseConfiguration = () => (
  <main className="min-h-screen bg-slate-950 text-slate-100 flex items-center justify-center p-5">
    <section className="w-full max-w-2xl rounded-3xl border border-slate-800 bg-slate-900/80 p-6 md:p-9 shadow-2xl">
      <div className="inline-flex rounded-full border border-amber-500/30 bg-amber-500/10 px-3 py-1 text-xs font-bold uppercase tracking-wider text-amber-300">
        Configuração necessária
      </div>
      <h1 className="mt-5 text-2xl md:text-3xl font-bold">O aplicativo abriu corretamente</h1>
      <p className="mt-3 text-sm md:text-base leading-relaxed text-slate-300">
        Falta somente informar a conexão pública do Supabase. Nenhum dado de produção será enviado enquanto essa configuração estiver ausente.
      </p>
      <div className="mt-6 rounded-2xl border border-slate-700 bg-slate-950 p-4 font-mono text-sm text-emerald-300 space-y-2 overflow-x-auto">
        <p>cp .env.example .env</p>
        <p>npm install</p>
        <p>npm run dev</p>
      </div>
      <p className="mt-5 text-sm text-slate-400">
        No arquivo <strong className="text-slate-200">.env</strong>, preencha <strong className="text-slate-200">VITE_SUPABASE_URL</strong> e <strong className="text-slate-200">VITE_SUPABASE_ANON_KEY</strong>. O passo a passo completo está em GUIA_IMPLANTACAO_COLETA_PCP.md.
      </p>
    </section>
  </main>
);




const alertsSections = [['/alertas-mes', 'Alertas MES'], ['/alertas-mes/dashboard', 'Dashboard MES']];
const integritySections = [['/integridade-lote', 'Integridade do lote'], ['/acompanhamento-lotes', 'Acompanhamento']];

// Settings areas always open inside the hub, so its tabs never disappear.
// A standalone page's own `tab` becomes the embedded `backupTab`.
function SettingsTabRedirect({ tab, nestedTabKey }) {
  const location = useLocation();
  const current = new URLSearchParams(location.search);
  const next = new URLSearchParams({ tab });
  for (const [key, value] of current) {
    if (key !== 'tab') next.set(key, value);
    else if (nestedTabKey && value) next.set(nestedTabKey, value);
  }
  return <Navigate to={{ pathname: '/configuracoes', search: `?${next}`, hash: location.hash }} replace />;
}

function StatisticalControlRoute() {
  const { user } = useAuth();
  return canUserViewRoute(user, '/qualidade') ? <QualityPage initialTab="spc" /> : <Navigate to="/qualidade/controle-estatistico/oee" replace />;
}

const AuthenticatedApp = () => {
  return (
    <AuthRouteBoundary><ActivityTracker /><Routes>
      <Route path="/ac-prod/*" element={<AcProdRedirect />} />
      <Route path="/guia-montagem" element={<PieceAssemblyGuide external />} />
      <Route path="/login" element={<Login />} />
      <Route path="/register" element={<Navigate to="/login" replace />} />
      <Route path="/forgot-password" element={<ForgotPassword />} />
      <Route path="/reset-password" element={<ResetPassword />} />
      <Route element={<ProtectedRoute unauthenticatedElement={<Navigate to="/login" replace />} />}>
        <Route element={<SectorWorkspaceRoute />}>
        <Route path="/consulta-mobile/guia" element={<PieceAssemblyGuide />} />
        <Route path="/quiosque" element={
          <KioskLayout>
            <KioskDashboard />
          </KioskLayout>
        } />
        <Route element={<AppLayout />}>
          <Route path="/" element={<Dashboard />} />
          <Route path="/painel" element={<Navigate to="/" replace />} />
          <Route path="/central-turno" element={<ShiftControlCenter />} />
          <Route path="/resumo-diario" element={<DailySummary />} />
          <Route path="/relatorio-producao-manual" element={<ManualDailyReportPage />} />
          <Route path="/oee" element={<OEE />} />
          <Route path="/qualidade/controle-estatistico/oee" element={<OEE />} />
          <Route path="/entrada" element={<Entry />} />
          <Route path="/coleta-rastreabilidade" element={<Navigate to="/entrada?modo=coleta" replace />} />
          <Route path="/ocorrencias" element={<Occurrences />} />
          <Route path="/analise-paradas" element={<Navigate to="/ocorrencias" replace />} />
          <Route path="/analise-tendencia" element={<Navigate to="/relatorios?tab=trend" replace />} />
          <Route path="/automacoes" element={<SettingsTabRedirect tab="alerts" />} />
          <Route path="/celulas-metas" element={<CellsCatalogRoute />} />
          <Route path="/setores" element={<Sectors />} />
          <Route path="/gamificacao" element={<Gamification />} />
          <Route path="/operadores" element={<Operators />} />
          <Route path="/pessoas-capacidade" element={<PeopleOverview />} />
          <Route path="/pessoas-analise" element={<PeopleOverview />} />
          <Route path="/ferias" element={<VacationPlanning />} />
          <Route path="/calendario-pessoas" element={<PeopleCalendar />} />
          <Route path="/ausencias" element={<Absences />} />
          <Route path="/capacidade-pessoas" element={<LegacyCapacityRedirect />} />
          <Route path="/capacidade-turno" element={<CapacityEngine />} />
          <Route path="/metas" element={<Navigate to="/celulas-metas" replace />} />
          <Route path="/celulas" element={<Navigate to="/celulas-metas" replace />} />
          <Route path="/usuarios" element={<Users />} />
          <Route path="/envio-relatorios" element={<Users reportsOnly />} />
          <Route path="/relatorios" element={<Reports />} />
          <Route path="/ia-operacional" element={<AiOperations />} />
          {/* ── Rotas Rastreabilidade Geral ── */}
          <Route path="/rastreabilidade" element={<Traceability />} />
          <Route path="/consulta-pedidos" element={<OrderConsultation />} />
          <Route path="/consulta-mobile" element={<MobilePieceConsultation />} />
          <Route path="/etiquetas-salvas" element={<SavedPieceLabels />} />
          <Route path="/rastreabilidade/kanban" element={<Navigate to="/rastreabilidade?tab=kanban" replace />} />
          <Route path="/rastreabilidade/buscar" element={<Navigate to="/rastreabilidade?tab=search" replace />} />
          <Route path="/rastreabilidade/historico" element={<Navigate to="/rastreabilidade?tab=timeline" replace />} />
          <Route path="/rastreabilidade/marcenaria" element={<Navigate to="/marcenaria" replace />} />
          <Route path="/rastreabilidade/embalagem" element={<Navigate to="/" replace />} />
          <Route path="/rastreabilidade/expedicao" element={<Navigate to="/" replace />} />
          <Route path="/rastreabilidade/alertas" element={<Navigate to="/alertas-mes" replace />} />

          <Route path="/pcp" element={<PromobIntegration />} />
          <Route path="/pcp/historico" element={<PcpImportHistoryPage />} />
          <Route path="/integracoes/promob/historico" element={<Navigate to="/pcp/historico" replace />} />
          <Route path="/pcp/importar" element={<Navigate to="/pcp?tab=import" replace />} />
          <Route path="/pcp/ordens" element={<Navigate to="/pcp?tab=orders" replace />} />
          <Route path="/pcp/logs" element={<Navigate to="/pcp?tab=logs" replace />} />
          <Route path="/pcp/backups" element={<Navigate to="/pcp?tab=backup" replace />} />
          <Route path="/pcp/configuracoes" element={<Navigate to="/pcp?tab=settings" replace />} />

          <Route path="/coleta" element={<CollectionPage />} />
          <Route path="/baixa-manual" element={<Navigate to="/" replace />} />
          <Route path="/embalagem" element={<Navigate to="/" replace />} />
          <Route path="/expedicao" element={<Navigate to="/" replace />} />
          <Route element={<WorkspaceSectionNavigation label="Áreas de Alertas MES" sections={alertsSections} />}>
            <Route path="/alertas-mes" element={<MesAlertsPage />} />
            <Route path="/alertas-mes/dashboard" element={<MesAlertsDashboardPage />} />
          </Route>
          <Route path="/reposicao" element={<ReplacementPage />} />
          <Route path="/reposicao/posto" element={<ReplacementStationPage />} />
          <Route path="/qualidade/controle-estatistico" element={<StatisticalControlRoute />} />
          <Route path="/qualidade/nao-conformidades" element={<QualityPage initialTab="ncs" />} />
          <Route path="/relatorio-operacional" element={<OperationalReportPreviewPage />} />
          <Route path="/qualidade" element={<QualityPage />} />

          <Route path="/rotas-produtivas" element={<ProductionRoutes />} />
          <Route path="/marcenaria" element={<JoineryPage />} />
          <Route path="/carregamento" element={<PackagingLoads />} />
          <Route path="/embalagem/carregamento" element={<Navigate to="/carregamento" replace />} />
          <Route path="/mes" element={<Navigate to="/" replace />} />
          <Route element={<WorkspaceSectionNavigation label="Áreas de Integridade do lote" sections={integritySections} sharedQueryKeys={['generalLot', 'batchId', 'clientLot', 'pcpReturn']} />}>
            <Route path="/integridade-lote" element={<LotIntegrity />} />
            <Route path="/acompanhamento-lotes" element={<LotTrackingDashboard />} />
          </Route>
          <Route path="/logs-integridade" element={<SettingsTabRedirect tab="integrity-logs" />} />

          <Route path="/integracoes/promob" element={<Navigate to="/pcp" replace />} />
          <Route path="/logs-sistema" element={<SettingsTabRedirect tab="system-logs" />} />
          <Route path="/configuracoes" element={<SystemSettings />} />
          <Route path="/downloads-backups" element={<SettingsTabRedirect tab="backups" nestedTabKey="backupTab" />} />
          <Route path="/backups" element={<SettingsTabRedirect tab="backups" nestedTabKey="backupTab" />} />
          <Route path="/ordens-producao" element={<Navigate to="/pcp?tab=orders" replace />} />
          <Route path="/coleta-codigo-rfid" element={<Navigate to="/coleta" replace />} />
          <Route path="/entrada-manual" element={<Navigate to="/" replace />} />
          <Route path="/lancamento-manual" element={<Navigate to="/" replace />} />
          <Route path="/pcp/manual" element={<Navigate to="/" replace />} />
        </Route>
        </Route>
      </Route>

      <Route path="*" element={<PageNotFound />} />
    </Routes></AuthRouteBoundary>
  );
};


function App() {
  React.useEffect(() => startPwaUpdates({
    baseUrl: import.meta.env.BASE_URL,
    afterPreflight: preflightReady,
    development: import.meta.env.DEV,
  }), []);

  if (!isSupabaseConfigured) {
    return <MissingSupabaseConfiguration />;
  }

  const routerBase = import.meta.env.BASE_URL === '/'
    ? ''
    : import.meta.env.BASE_URL.replace(/\/$/, '');

  const isElectron = typeof window !== 'undefined' && (Boolean(window.leoFlow) || window.location.protocol === 'file:');
  const AppRouter = isElectron ? HashRouter : Router;

  return (
    <>
      <EnvironmentBanner />
      <AuthProvider>
        <QueryClientProvider client={queryClientInstance}>
          <AppRouter {...(!isElectron ? { basename: routerBase } : {})}>
            <CustomTitleBar />
            <ScrollToTop />
            <SessionNavigation><SectorWorkspaceProvider><AuthenticatedApp /></SectorWorkspaceProvider></SessionNavigation>
          </AppRouter>

          <Toaster />
          <SonnerToaster position="top-right" richColors offset={TOAST_OFFSET} mobileOffset={TOAST_MOBILE_OFFSET} />
        </QueryClientProvider>
      </AuthProvider>
    </>
  )
}

export default App
