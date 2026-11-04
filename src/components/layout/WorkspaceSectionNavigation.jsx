import { NavLink, Outlet, useLocation } from 'react-router-dom';

export default function WorkspaceSectionNavigation({ label, sections, sharedQueryKeys = [] }) {
  const { search } = useLocation();
  const current = new URLSearchParams(search);
  const shared = new URLSearchParams([...current].filter(([key]) => sharedQueryKeys.includes(key)));
  return <>
    <nav aria-label={label} className="mx-auto flex w-full max-w-[1700px] flex-wrap gap-1 px-4 pt-4 sm:px-6">
      {sections.map(([path, title]) => (
        <NavLink key={path} to={{ pathname: path, search: shared.toString() }} end
          className={({ isActive }) => `rounded-xl border px-4 py-2 text-sm font-bold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${isActive ? 'border-primary bg-primary text-primary-foreground' : 'border-border bg-card text-muted-foreground hover:text-foreground'}`}>
          {title}
        </NavLink>
      ))}
    </nav>
    <Outlet />
  </>;
}
