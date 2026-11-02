import { ReferencePageHeader } from '@/components/design/ReferencePage';
import '@/styles/settings-quality.css';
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
    <div className="reference-page reference-gamification gamification-page mx-auto max-w-[1700px] space-y-5 p-4 text-foreground sm:p-6 lg:p-8">
      <ReferencePageHeader eyebrow="Desempenho e reconhecimento" title="Gamificação" description="Produção por célula e participantes, metas vigentes, pontos e conquistas." icon={Trophy} filters={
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
      } />
      <section className="reference-gamification-production"><ProductionLeaderboard month={month} /></section>
      <section className="reference-gamification-goals"><GoalRanking month={month} /></section>
    </div>
  );
}
