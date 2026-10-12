import { useMemo, useState } from 'react';
import { format } from 'date-fns';
import { ptBR } from 'date-fns/locale';
import { Trophy, Calendar } from 'lucide-react';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import ProductionLeaderboard from '@/components/gamification/ProductionLeaderboard';
import GoalRanking from '@/components/gamification/GoalRanking';
import '@/styles/gamification-theme.css';
import '@/styles/gamification-design.css';

export default function Gamification() {
  const [month, setMonth] = useState(format(new Date(), 'yyyy-MM'));
  const months = useMemo(
    () =>
      Array.from({ length: 12 }, (_, i) => {
        const now = new Date();
        const date = new Date(now.getFullYear(), now.getMonth() - i, 1);
        const label = format(date, 'MMMM yyyy', { locale: ptBR });
        return {
          value: format(date, 'yyyy-MM'),
          label: label.charAt(0).toUpperCase() + label.slice(1),
        };
      }),
    [],
  );
  return (
    <div className="gamification-page mx-auto max-w-[1400px] space-y-5 p-4 text-foreground sm:p-6 lg:p-8">
      <div className="gamification-heading flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-center gap-4">
          <div className="gamification-title-icon flex h-14 w-14 shrink-0 items-center justify-center rounded-2xl">
            <Trophy className="h-7 w-7 text-amber-600 dark:text-amber-300" />
          </div>
          <div>
            <h1 className="text-2xl font-extrabold tracking-tight sm:text-3xl">
              Gamificação
            </h1>
            <p className="mt-2 text-xs text-muted-foreground sm:text-sm">
              Produção por célula e participantes, metas vigentes, pontos e
              conquistas.
            </p>
          </div>
        </div>
        <div className="min-w-[190px] space-y-1.5">
          <label
            htmlFor="gamification-month"
            className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground"
          >
            Mês
          </label>
          <Select value={month} onValueChange={setMonth}>
            <SelectTrigger
              id="gamification-month"
              aria-label="Mês"
              className="h-11 rounded-2xl border-border bg-card text-foreground"
            >
              <div className="flex items-center gap-2">
                <Calendar className="h-4 w-4 text-muted-foreground" />
                <SelectValue />
              </div>
            </SelectTrigger>
            <SelectContent className="gamification-month-menu rounded-2xl">
              {months.map((m) => (
                <SelectItem key={m.value} value={m.value}>
                  {m.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </div>
      <ProductionLeaderboard month={month} />
      <GoalRanking month={month} />
    </div>
  );
}
