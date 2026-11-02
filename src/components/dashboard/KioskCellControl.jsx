import { useEffect, useRef } from 'react';
import { Button } from '@/components/ui/button';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Play, Pause, ChevronLeft, ChevronRight } from 'lucide-react';

// Controla qual célula é exibida no quiosque e a rotação automática entre elas.
export default function KioskCellControl({ cells, active, setActive, rotating, setRotating, intervalSec = 12, compact = false }) {
  const timer = useRef(null);

  useEffect(() => {
    if (!rotating || cells.length < 2) return;
    timer.current = setInterval(() => {
      setActive((cur) => {
        const idx = cells.indexOf(cur);
        return cells[(idx + 1) % cells.length];
      });
    }, intervalSec * 1000);
    return () => clearInterval(timer.current);
  }, [rotating, cells, intervalSec, setActive]);

  const step = (dir) => {
    const idx = cells.indexOf(active);
    const next = (idx + dir + cells.length) % cells.length;
    setActive(cells[next]);
  };

  if (!cells.length) return null;

  if (compact) return <div className="productivity-tv-cell"><span>Célula</span><Select value={active} onValueChange={setActive}><SelectTrigger aria-label="Célula do quiosque"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="all">Todas as células</SelectItem>{cells.map(cell => <SelectItem key={cell} value={cell}>{cell}</SelectItem>)}</SelectContent></Select><details className="productivity-cell-options"><summary aria-label="Controles de rotação de células" title="Controles de rotação de células">⋯</summary><div><Button variant="outline" size="sm" onClick={() => step(-1)} title="Célula anterior"><ChevronLeft />Anterior</Button><Button variant="outline" size="sm" onClick={() => step(1)} title="Próxima célula">Próxima<ChevronRight /></Button><Button variant={rotating ? 'default' : 'outline'} size="sm" onClick={() => setRotating(value => !value)} title="Rotação automática entre células">{rotating ? <Pause /> : <Play />}{rotating ? 'Rotacionando' : 'Rotação'}</Button></div></details></div>;

  return (
    <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
      <div className="flex items-center gap-1.5 flex-1 sm:flex-initial">
        <Button variant="outline" size="icon" onClick={() => step(-1)} title="Célula anterior" className="shrink-0">
          <ChevronLeft className="w-4 h-4" />
        </Button>
        <Select value={active} onValueChange={setActive}>
          <SelectTrigger aria-label="Célula do quiosque" className="w-full sm:w-[180px]"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">Todas as células</SelectItem>
            {cells.map((c) => <SelectItem key={c} value={c}>{c}</SelectItem>)}
          </SelectContent>
        </Select>
        <Button variant="outline" size="icon" onClick={() => step(1)} title="Próxima célula" className="shrink-0">
          <ChevronRight className="w-4 h-4" />
        </Button>
      </div>
      <Button
        variant={rotating ? 'default' : 'outline'}
        className="gap-2 flex-1 sm:flex-none justify-center"
        onClick={() => setRotating((r) => !r)}
        title="Rotação automática entre células"
      >
        {rotating ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4" />}
        {rotating ? 'Rotacionando' : 'Rotação'}
      </Button>
    </div>
  );
}
