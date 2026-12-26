import { Activity, BarChart3, Gauge, Layers, ShieldAlert } from 'lucide-react';
import { useEffect, useRef } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { canUserViewRoute } from '@/config/appRoutes';
import '@/styles/quality-reference-v3.css';

const qualitySections = [
  { id: 'pareto', to: '/qualidade', label: 'Pareto de Defeitos & 6M', icon: BarChart3 },
  { id: 'ncs', to: '/qualidade/nao-conformidades', label: 'Não Conformidades & 5W2H', icon: ShieldAlert },
  { id: 'spc', to: '/qualidade/controle-estatistico', label: 'Controle Estatístico (Cartas p & u)', icon: Activity },
  { id: 'catalog', to: '/qualidade?tab=catalog', label: 'Catálogo 6M', icon: Layers },
];
const oeeSection = { id: 'oee', to: '/qualidade/controle-estatistico/oee', label: 'OEE', icon: Gauge };

export default function QualitySectionNavigation({ user, active, openNonconformities }) {
  const { pathname } = useLocation(), nav = useRef(null);
  // No celular a barra rola para o lado: a área aberta sempre aparece.
  useEffect(() => {
    const bar = nav.current, open = bar?.querySelector('[aria-current="page"]');
    if (open) bar.scrollLeft = open.offsetLeft - (bar.clientWidth - open.offsetWidth) / 2;
  }, [active]);
  if (!canUserViewRoute(user, '/qualidade')) return null;
  const sections = canUserViewRoute(user, '/oee') ? [...qualitySections, oeeSection] : qualitySections;

  return (
    <nav ref={nav} className="reference-quality-tabs" aria-label="Áreas da qualidade">
      {sections.map(({ id, to, label, icon: Icon }) => {
        const current = id === active;
        // Quality's own tabs share the page and its selected filters.
        const destination = id === 'oee' || active === 'oee' ? to : {
          pathname: current ? pathname : '/qualidade',
          search: `?tab=${id}`,
        };
        return (
          <Link key={id} to={destination} aria-current={current ? 'page' : undefined}>
            <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{label}{id === 'ncs' && openNonconformities != null && ` (${openNonconformities})`}</span>
          </Link>
        );
      })}
    </nav>
  );
}
