import { useEffect, useState } from 'react';
import { ArrowLeft, ArrowRight } from 'lucide-react';
import { useLocation, useNavigate, useNavigationType } from 'react-router-dom';
import { historyAvailability } from '@/lib/navigationHistory';
import { cn } from '@/lib/utils';

const ARROWS = [
  { key: 'back', step: -1, label: 'Ir para a tela anterior', title: 'Voltar', Icon: ArrowLeft },
  { key: 'forward', step: 1, label: 'Ir para a tela seguinte', title: 'Avançar', Icon: ArrowRight },
];

/** Setas de voltar e avançar entre as telas já visitadas, no topo de todas as páginas. */
export default function HistoryArrows({ className }) {
  const location = useLocation();
  const navigationType = useNavigationType();
  const navigate = useNavigate();
  const [available, setAvailable] = useState({ back: false, forward: false });
  useEffect(() => { setAvailable(historyAvailability(navigationType)); }, [location.key, navigationType]);

  return (
    <div role="group" aria-label="Navegar entre as telas visitadas" className={cn('lf-history-arrows', className)}>
      {ARROWS.map(({ key, step, label, title, Icon }) => (
        <button key={key} type="button" aria-label={label} title={title} disabled={!available[key]} onClick={() => navigate(step)}>
          <Icon aria-hidden="true" />
        </button>
      ))}
    </div>
  );
}
