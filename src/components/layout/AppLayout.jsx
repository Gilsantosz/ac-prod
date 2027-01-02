import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, Outlet, useLocation } from 'react-router-dom';
import { ArrowLeft, ChartNoAxesCombined, ChevronDown, ChevronRight, FolderSearch, LayoutGrid, LogOut, Menu, Moon, Search, Settings2, UsersRound, X } from 'lucide-react';
import { cn } from '@/lib/utils';
import { KioskProvider, useKiosk } from '@/lib/KioskContext';
import { useAuth } from '@/lib/AuthContext';
import { useTheme } from '@/hooks/useTheme';
import LeoLogo from '@/components/ui/LeoLogo';
import HistoryArrows from '@/components/layout/HistoryArrows';
import NotificationCenter from '@/components/layout/NotificationCenter';
import LeoAssistantChat from '@/components/assistant/LeoAssistantChat';
import { SectorSwitcher } from '@/components/sectors/SectorWorkspace';
import PcpImportStatus from '@/components/promob/PcpImportStatus';
import ShiftCenterTrail from '@/components/management/ShiftCenterTrail';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Sheet, SheetClose, SheetContent, SheetDescription, SheetTitle, SheetTrigger } from '@/components/ui/sheet';
import { useSwipeBackNavigation } from '@/hooks/useSwipeBackNavigation';
import { activeSidebarPath, buildSidebarGroups, readSidebarPreferences, writeSidebarPreferences } from '@/lib/sidebarNavigation.mjs';

const DESKTOP_POINTER_QUERY = '(hover: hover) and (pointer: fine)';
const SIDEBAR_CLOSE_DELAY_MS = 180;
// Telas de posto usam a largura toda: no lugar do menu lateral fica só a logomarca, que o abre.
const FULL_WIDTH_PATHS = new Set(['/coleta']);
const GROUP_ICONS = { operation: LayoutGrid, consultation: FolderSearch, management: ChartNoAxesCombined, people: UsersRound, admin: Settings2 };
const ROLE_LABELS = { admin: 'Administrador', manager: 'Gestor', supervisor: 'Supervisor', operator: 'Operador', viewer: 'Visualizador', user: 'Operador' };

export function isDesktopSidebarExpanded({ hovered, focused, profileOpen, notificationsOpen, searching = false }) {
  return hovered || focused || profileOpen || notificationsOpen || searching;
}

export default function AppLayout() {
  return <KioskProvider><AppShell /></KioskProvider>;
}

function AppShell() {
  const location = useLocation();
  const { kiosk } = useKiosk();
  const { user, logout } = useAuth();
  const [theme, setTheme] = useTheme();
  const [mobileOpen, setMobileOpen] = useState(false);
  const [desktopPointer, setDesktopPointer] = useState(() => typeof window !== 'undefined' && window.matchMedia(DESKTOP_POINTER_QUERY).matches);
  const [desktopWidth, setDesktopWidth] = useState(() => typeof window !== 'undefined' && window.matchMedia('(min-width: 768px)').matches);
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);
  const [search, setSearch] = useState('');
  const [searchFocused, setSearchFocused] = useState(false);
  const [searchGroupState, setSearchGroupState] = useState({ query: '', values: {} });
  const sidebarRef = useRef(null);
  const mainRef = useRef(null);
  const searchRef = useRef(null);
  const pointerInsideRef = useRef(false);
  const suppressHoverRef = useRef(false);
  const closeTimerRef = useRef(null);
  const workspaceRef = useRef(null);
  const swipeIndicatorRef = useRef(null);
  const allGroups = useMemo(() => buildSidebarGroups(user), [user]);
  const groups = useMemo(() => buildSidebarGroups(user, search), [user, search]);
  const activePath = activeSidebarPath(location.pathname);
  const isActiveItem = item => item.path === activePath || item.sidebarSlot === activePath;
  const activeGroup = allGroups.find(group => group.items.some(isActiveItem))?.key;
  const activePage = allGroups.flatMap(group => group.items).find(isActiveItem);
  const currentGroup = allGroups.find(group => group.key === activeGroup);
  const userId = user?.id || null;
  const initialPreferences = useCallback(() => ({
    ...readSidebarPreferences(userId),
    ...(activeGroup ? { [activeGroup]: true } : {}),
  }), [activeGroup, userId]);
  const [groupState, setGroupState] = useState(() => ({ userId, values: initialPreferences() }));
  const openGroups = groupState.userId === userId ? groupState.values : initialPreferences();
  const desktopNavigation = desktopPointer && desktopWidth;
  const fullWidth = desktopNavigation && FULL_WIDTH_PATHS.has(location.pathname.replace(/\/+$/, ''));
  const sidebarVisible = desktopNavigation && !fullWidth;
  const drawerNavigation = !sidebarVisible;
  const expanded = sidebarVisible && isDesktopSidebarExpanded({
    hovered, focused, profileOpen, searching: searchFocused || Boolean(search.trim()),
  });

  useEffect(() => {
    const pointer = window.matchMedia(DESKTOP_POINTER_QUERY);
    const width = window.matchMedia('(min-width: 768px)');
    const update = () => { setDesktopPointer(pointer.matches); setDesktopWidth(width.matches); };
    update();
    pointer.addEventListener?.('change', update);
    width.addEventListener?.('change', update);
    return () => { pointer.removeEventListener?.('change', update); width.removeEventListener?.('change', update); };
  }, []);

  // A page opens its own group; only an explicit toggle writes a preference.
  useEffect(() => {
    setGroupState({ userId, values: initialPreferences() });
  }, [initialPreferences, location.pathname, userId]);

  useEffect(() => {
    setSearch('');
    setSearchFocused(false);
    setProfileOpen(false);
    setMobileOpen(false);
  }, [userId]);

  useEffect(() => {
    setMobileOpen(false);
    setSearch('');
    setSearchFocused(false);
  }, [location.pathname]);

  useEffect(() => {
    if (sidebarVisible || kiosk) setMobileOpen(false);
    if (!sidebarVisible || kiosk) {
      pointerInsideRef.current = false;
      suppressHoverRef.current = false;
      setHovered(false);
      setFocused(false);
      setProfileOpen(false);
    }
  }, [sidebarVisible, kiosk]);

  useEffect(() => () => window.clearTimeout(closeTimerRef.current), []);
  useSwipeBackNavigation({ rootRef: workspaceRef, indicatorRef: swipeIndicatorRef, enabled: !kiosk });

  const cancelClose = useCallback(() => window.clearTimeout(closeTimerRef.current), []);
  const scheduleClose = useCallback(() => {
    cancelClose();
    closeTimerRef.current = window.setTimeout(() => {
      if (!pointerInsideRef.current) {
        setHovered(false);
        const activeElement = document.activeElement;
        setFocused(Boolean(sidebarRef.current?.contains(activeElement) && activeElement?.matches(':focus-visible')));
      }
    }, SIDEBAR_CLOSE_DELAY_MS);
  }, [cancelClose]);

  const closeAfterNavigate = useCallback(() => {
    cancelClose();
    // A width collapse may already have moved the pointer outside. Only block
    // re-entry while the pointer is still on the rail, including same-page links.
    suppressHoverRef.current = pointerInsideRef.current;
    setHovered(false);
    setFocused(false);
    setSearch('');
    setSearchFocused(false);
    setProfileOpen(false);
    setMobileOpen(false);
    // Do not leave keyboard focus hidden on a link in a collapsed accordion.
    mainRef.current?.focus({ preventScroll: true });
  }, [cancelClose]);

  const previousLocationRef = useRef(location.pathname);
  useEffect(() => {
    if (previousLocationRef.current !== location.pathname) {
      previousLocationRef.current = location.pathname;
      closeAfterNavigate();
    }
  }, [closeAfterNavigate, location.pathname]);

  useEffect(() => {
    if (expanded && searchFocused) searchRef.current?.focus({ preventScroll: true });
  }, [expanded, searchFocused]);

  const toggleGroup = key => {
    cancelClose();
    if (search.trim()) {
      setSearchGroupState(current => {
        const values = current.query === search ? current.values : {};
        return { query: search, values: { ...values, [key]: values[key] === false } };
      });
      return;
    }
    const values = { ...openGroups, [key]: !openGroups[key] };
    setGroupState({ userId, values });
    writeSidebarPreferences(userId, values);
  };
  const handleSearchEscape = event => {
    if (event.key !== 'Escape') return;
    if (search) {
      event.preventDefault();
      event.stopPropagation();
      setSearch('');
    } else if (sidebarVisible) {
      event.preventDefault();
      event.stopPropagation();
      closeAfterNavigate();
    }
  };
  const searchProps = {
    value: search,
    onChange: event => setSearch(event.target.value),
    onFocus: () => { cancelClose(); setSearchFocused(true); },
    onBlur: () => setSearchFocused(false),
    onKeyDown: handleSearchEscape,
    onClear: () => { setSearch(''); searchRef.current?.focus(); },
    inputRef: searchRef,
  };
  const footerProps = { user, theme, setTheme, logout, profileOpen, setProfileOpen, onNavigate: closeAfterNavigate, cancelClose, scheduleClose, pointerInsideRef };
  const navProps = { groups, activePath, activeGroup, openGroups, searchGroups: searchGroupState.query === search ? searchGroupState.values : {}, searching: Boolean(search.trim()), onToggle: toggleGroup, onNavigate: closeAfterNavigate };

  return (
    <Sheet open={mobileOpen} onOpenChange={setMobileOpen}>
      <div ref={workspaceRef} className="leoflow-workspace relative flex h-[calc(100dvh-env(safe-area-inset-top,0px)-env(safe-area-inset-bottom,0px))] w-full overflow-clip bg-background" data-theme={theme}>
        <div ref={swipeIndicatorRef} aria-hidden="true" data-testid="swipe-back-indicator" data-ready="false" style={{ opacity: 0, transform: 'translate(-56px, -50%)' }} className="pointer-events-none fixed left-0 top-1/2 z-[70] flex h-11 w-11 items-center justify-center rounded-full border border-border bg-card text-muted-foreground shadow-lg transition-colors data-[ready=true]:border-primary data-[ready=true]:bg-primary data-[ready=true]:text-primary-foreground"><ArrowLeft className="h-5 w-5" /></div>
        {!kiosk && sidebarVisible && (
          <div className={cn('relative z-30 hidden h-full shrink-0 md:block', expanded ? 'w-[296px]' : 'w-[64px]')} data-testid="desktop-sidebar-slot">
            <aside
              ref={sidebarRef}
              aria-label="Navegação principal"
              onMouseEnter={() => { pointerInsideRef.current = true; cancelClose(); if (!suppressHoverRef.current) setHovered(true); }}
              onMouseLeave={() => { pointerInsideRef.current = false; suppressHoverRef.current = false; if (!profileOpen) scheduleClose(); }}
              onPointerDownCapture={() => setFocused(false)}
              onFocusCapture={event => { cancelClose(); if (!suppressHoverRef.current) setFocused(event.target.matches(':focus-visible')); }}
              onBlurCapture={() => {
                window.setTimeout(() => {
                  if (!sidebarRef.current?.contains(document.activeElement)) {
                    setFocused(false);
                    if (!pointerInsideRef.current && !profileOpen) scheduleClose();
                  }
                }, 0);
              }}
              onKeyDown={event => {
                if (event.key === 'Escape' && !search && !profileOpen) { event.preventDefault(); closeAfterNavigate(); }
              }}
              className="leoflow-navigation relative flex h-full w-full flex-col overflow-hidden border-r border-border/70 bg-card shadow-sm"
            >
              <Link to="/" onClick={closeAfterNavigate} title="Leo Flow" aria-label="Leo Flow" className={cn('flex h-[72px] shrink-0 items-center gap-3 border-b border-border/60 transition-colors hover:bg-secondary/50', expanded ? 'px-5' : 'justify-center')}>
                <NavigationLogo />
                {expanded && <span className="lf-wordmark whitespace-nowrap font-display text-[23px] font-extrabold tracking-tight">Leo<span>Flow</span></span>}
              </Link>
              <div className={cn('flex h-[72px] shrink-0 items-center', expanded ? 'px-4' : 'justify-center')}>
                <SectorSwitcher compact sidebar iconOnly={!expanded} />
              </div>
              <div className="h-[56px] shrink-0 px-2 pb-3 pt-1">
                <MenuSearch expanded={expanded} onOpen={() => { suppressHoverRef.current = false; setHovered(true); setSearchFocused(true); }} {...searchProps} />
              </div>
              <nav aria-label="Páginas do sistema" className="min-h-0 flex-1 select-none overflow-y-auto overflow-x-hidden px-2 pb-4 [scrollbar-width:thin]">
                <NavigationGroups {...navProps} expanded={expanded} surface="desktop" />
              </nav>
              <NavigationFooter {...footerProps} expanded={expanded} />
            </aside>
          </div>
        )}

        <div className={cn('flex min-h-0 min-w-0 flex-1 flex-col overflow-clip', kiosk && 'w-full')}>
          {!kiosk && desktopNavigation && (
            <header className={cn('lf-workspace-topbar flex h-14 shrink-0 items-center justify-between gap-4 border-b border-border/70', fullWidth ? 'pl-4 pr-6' : 'px-6')}>
              <div className="flex min-w-0 items-center gap-2 text-xs text-muted-foreground">
                {fullWidth && (
                  <SheetTrigger asChild>
                    <button type="button" aria-label="Abrir menu" title="Abrir menu" className="lf-topbar-brand">
                      <NavigationLogo /><span className="lf-wordmark">Leo<span>Flow</span></span>
                    </button>
                  </SheetTrigger>
                )}
                <HistoryArrows className="mr-2" />
                <span className="shrink-0 font-medium">{currentGroup?.label || 'Seu espaço de produção'}</span>
                {activePage && <><ChevronRight aria-hidden="true" className="h-3.5 w-3.5 shrink-0" /><span className="truncate font-semibold text-foreground">{activePage.sidebarLabel || activePage.label}</span></>}
              </div>
              <span className="shrink-0 text-[11px] text-muted-foreground">Leo Sob Medidas</span>
            </header>
          )}
          {!kiosk && !desktopNavigation && (
            <header className="relative z-20 flex h-16 shrink-0 items-center justify-between gap-2 border-b border-border/60 bg-card px-3">
              <div className="flex min-w-0 items-center gap-2">
                <SheetTrigger asChild><button type="button" aria-label="Abrir menu" className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-border/80 bg-card transition-colors hover:bg-secondary"><Menu className="h-5 w-5" /></button></SheetTrigger>
                <Link to="/" onClick={closeAfterNavigate} aria-label="Leo Flow" className="flex items-center gap-2"><NavigationLogo /><span className="hidden font-display text-base font-extrabold sm:inline">LeoFlow</span></Link>
                <HistoryArrows />
              </div>
              <div className="flex min-w-0 items-center gap-2">
                <SectorSwitcher compact />
                {!mobileOpen && <NotificationCenter onNavigate={closeAfterNavigate} />}
              </div>
            </header>
          )}

          {!kiosk && drawerNavigation && (
            <SheetContent side="left" aria-label="Menu móvel" overlayClassName="z-[80]" onEscapeKeyDown={event => {
              if (search) { event.preventDefault(); setSearch(''); }
            }} className="leoflow-navigation z-[81] flex h-[100dvh] w-[320px] max-w-[calc(100vw-16px)] flex-col gap-0 overflow-hidden border-border/70 bg-card p-0 pb-[env(safe-area-inset-bottom,0px)] pl-[env(safe-area-inset-left,0px)] pt-[env(safe-area-inset-top,0px)] sm:max-w-[320px] [&>button]:hidden">
              <SheetTitle className="sr-only">Menu móvel</SheetTitle>
              <SheetDescription className="sr-only">Escolha uma página, busque no menu ou ajuste suas preferências.</SheetDescription>
              <aside aria-label="Menu móvel" className="flex h-full min-h-0 flex-col">
                <div className="flex h-[72px] shrink-0 items-center justify-between gap-3 border-b border-border/60 px-5">
                  <Link to="/" onClick={closeAfterNavigate} aria-label="Leo Flow" className="flex items-center gap-3"><NavigationLogo /><span className="lf-wordmark font-display text-[23px] font-extrabold tracking-tight">Leo<span>Flow</span></span></Link>
                  <SheetClose asChild><button type="button" aria-label="Fechar menu" className="flex h-9 w-9 items-center justify-center rounded-lg text-muted-foreground hover:bg-secondary hover:text-foreground"><X className="h-5 w-5" /></button></SheetClose>
                </div>
                <div className="flex h-[72px] shrink-0 items-center px-4"><SectorSwitcher compact sidebar /></div>
                <div className="h-[56px] shrink-0 px-2 pb-3 pt-1"><MenuSearch expanded {...searchProps} /></div>
                <nav aria-label="Páginas do sistema" className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden px-2 pb-4 [scrollbar-width:thin]"><NavigationGroups {...navProps} expanded surface="mobile" /></nav>
                <NavigationFooter {...footerProps} expanded mobile />
              </aside>
            </SheetContent>
          )}

          <PcpImportStatus />
          <main ref={mainRef} tabIndex={-1} className="min-h-0 min-w-0 flex-1 overflow-y-auto overscroll-contain outline-none" data-app-scroll data-testid="app-content"><ShiftCenterTrail /><Outlet /></main>
        </div>
        {user && <LeoAssistantChat user={user} />}
      </div>
    </Sheet>
  );
}

function NavigationLogo() {
  return <LeoLogo size="sm" className="shrink-0" />;
}

function MenuSearch({ expanded, inputRef, value, onChange, onFocus, onBlur, onKeyDown, onClear, onOpen }) {
  if (!expanded) return <button type="button" aria-label="Buscar no menu" title="Buscar no menu" onClick={onOpen} className="flex h-10 w-full items-center justify-center rounded-lg border border-transparent text-muted-foreground hover:border-border hover:bg-secondary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"><Search className="h-[19px] w-[19px]" /></button>;
  return (
    <div className="relative h-10">
      <Search aria-hidden="true" className="pointer-events-none absolute left-3 top-1/2 h-[19px] w-[19px] -translate-y-1/2 text-muted-foreground" />
      <input ref={inputRef} type="search" aria-label="Buscar no menu" placeholder="Buscar no menu" value={value} onChange={onChange} onFocus={onFocus} onBlur={onBlur} onKeyDown={onKeyDown} className="h-10 w-full min-w-0 rounded-lg border border-border/80 bg-secondary/30 pl-10 pr-9 text-[13px] outline-none transition-colors placeholder:text-muted-foreground focus:border-primary/50 focus:ring-2 focus:ring-primary/15 [&::-webkit-search-cancel-button]:appearance-none" />
      {value && <button type="button" aria-label="Limpar busca do menu" onClick={onClear} className="absolute right-1 top-1 flex h-8 w-8 items-center justify-center rounded-md text-muted-foreground hover:bg-secondary hover:text-foreground"><X className="h-4 w-4" /></button>}
    </div>
  );
}

function NavigationGroups({ groups, activePath, activeGroup, openGroups, searchGroups, searching, expanded, onToggle, onNavigate, surface }) {
  if (!groups.length) return <p role="status" className={cn('px-3 py-6 text-center text-xs text-muted-foreground', !expanded && 'sr-only')}>{searching ? 'Nenhuma página encontrada.' : 'Nenhuma página disponível para seu acesso.'}</p>;
  return groups.map(group => {
    const isOpen = searching ? searchGroups[group.key] !== false : Boolean(openGroups[group.key]);
    const GroupIcon = GROUP_ICONS[group.key] || LayoutGrid;
    const contentId = 'sidebar-' + surface + '-' + group.key;
    return (
      <section key={group.key} className="lf-navigation-group border-b border-border/60 py-1 last:border-0" data-sidebar-group={group.key}>
        <button type="button" aria-label={group.label} aria-expanded={isOpen} aria-controls={contentId} title={!expanded ? group.label : undefined} onClick={() => onToggle(group.key)} className={cn('flex h-9 w-full items-center rounded-lg text-muted-foreground transition-colors hover:bg-secondary/60 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring', expanded ? 'justify-between gap-2 px-3' : 'justify-center', activeGroup === group.key && 'text-primary')}>
          {expanded ? <><span className="whitespace-nowrap text-[10px] font-bold uppercase tracking-[0.075em]">{group.label}</span>{isOpen ? <ChevronDown aria-hidden="true" className="h-4 w-4 shrink-0" /> : <ChevronRight aria-hidden="true" className="h-4 w-4 shrink-0" />}</> : <GroupIcon aria-hidden="true" className="h-[18px] w-[18px]" />}
        </button>
        <div id={contentId} hidden={!isOpen} className="space-y-0.5 pb-1">
          {group.items.map(item => {
            const active = item.path === activePath || item.sidebarSlot === activePath;
            const Icon = item.sidebarIcon || item.icon;
            return <Link key={item.path} to={item.path} onClick={onNavigate} aria-label={item.label} aria-current={active ? 'page' : undefined} title={!expanded || item.sidebarLabel !== item.label ? item.label : undefined} className={cn('lf-navigation-link relative flex h-10 items-center gap-3 overflow-hidden rounded-lg text-[13px] font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring', expanded ? 'px-3' : 'justify-center', active ? 'font-semibold text-primary' : 'text-foreground/80 hover:bg-secondary hover:text-foreground')}>
              {active && <span aria-hidden="true" className="lf-navigation-marker absolute inset-y-2 left-0 w-0.5 rounded-r-full bg-primary" />}
              <span className="lf-navigation-icon"><Icon aria-hidden="true" className="h-[17px] w-[17px] shrink-0" /></span>
              {expanded && <span className="truncate whitespace-nowrap">{item.sidebarLabel || item.label}</span>}
            </Link>;
          })}
        </div>
      </section>
    );
  });
}

function NavigationFooter({ user, theme, setTheme, logout, profileOpen, setProfileOpen, onNavigate, cancelClose, scheduleClose, pointerInsideRef, expanded, mobile = false }) {
  const userInitials = (user?.name || user?.email || '??').substring(0, 2).toUpperCase();
  return (
    <div data-testid="sidebar-footer" className="flex shrink-0 flex-col gap-1 border-t border-border/70 bg-card p-2">
      <button type="button" role="switch" aria-label="Modo escuro" aria-checked={theme === 'dark'} title={theme === 'dark' ? 'Ativar Modo Claro' : 'Ativar Modo Escuro'} onClick={() => setTheme(value => value === 'dark' ? 'light' : 'dark')} className={cn('flex h-10 w-full items-center gap-3 rounded-lg text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring', expanded ? 'px-3' : 'justify-center')}>
        <Moon aria-hidden="true" className="h-5 w-5 shrink-0" />
        {expanded && <><span className="flex-1 text-left text-xs">Modo escuro</span><span aria-hidden="true" className={cn('relative h-5 w-9 shrink-0 rounded-full transition-colors', theme === 'dark' ? 'bg-primary' : 'bg-muted-foreground/25')}><span className={cn('absolute left-0 top-0.5 h-4 w-4 rounded-full bg-white shadow-sm transition-transform', theme === 'dark' ? 'translate-x-[18px]' : 'translate-x-0.5')} /></span></>}
      </button>
      <NotificationCenter variant="sidebar" expanded={expanded} onNavigate={onNavigate} />
      {user && (
        <DropdownMenu open={profileOpen} onOpenChange={open => { setProfileOpen(open); if (open) cancelClose(); else if (!pointerInsideRef.current) scheduleClose(); }}>
          <DropdownMenuTrigger asChild>
            <button type="button" aria-label={'Perfil de ' + (user.name || user.email)} title={user.name || user.email} className={cn('flex h-12 w-full items-center gap-3 rounded-lg border-t border-border/60 transition-colors hover:bg-secondary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring', expanded ? 'px-3' : 'justify-center')}>
              <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[#76FB91] text-xs font-extrabold text-black">{userInitials}</span>
              {expanded && <><span className="min-w-0 flex-1 text-left"><span className="block truncate text-xs font-bold leading-tight">{user.name || user.email}</span><span className="mt-1 block truncate text-[10px] leading-none text-muted-foreground">{ROLE_LABELS[user.role] || user.role || 'Operador'}</span></span><ChevronDown aria-hidden="true" className="h-4 w-4 shrink-0 text-muted-foreground" /></>}
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent side={mobile ? 'top' : 'right'} align="end" className={cn('w-56 rounded-xl border border-border bg-card p-1 shadow-lg', mobile && 'z-[90]')}>
            <div className="mb-1 border-b border-border/60 px-3 py-2 text-xs"><p className="truncate font-semibold">{user.name || user.email}</p><p className="mt-1 text-muted-foreground">{ROLE_LABELS[user.role] || user.role || 'Operador'}</p></div>
            <DropdownMenuItem onClick={() => { onNavigate(); logout(); }} className="flex cursor-pointer items-center gap-2 rounded-lg px-3 py-2 text-sm text-destructive focus:bg-destructive/10 focus:text-destructive"><LogOut className="h-4 w-4" /> Sair do sistema</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      )}
    </div>
  );
}
