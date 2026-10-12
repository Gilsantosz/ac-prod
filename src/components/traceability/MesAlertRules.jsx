import { useState } from 'react';
import { Info, Settings } from 'lucide-react';
import { Link } from 'react-router-dom';
import { useAuth } from '@/lib/AuthContext';
import { useMesAlertConfiguration } from '@/hooks/useMesAlertConfiguration';
import {
  describeMesRule,
  MES_RULE_SEVERITIES,
} from '@/lib/mesAlertConfiguration';

export default function MesAlertRules() {
  const [open, setOpen] = useState(false);
  const { user } = useAuth();
  const config = useMesAlertConfiguration(open);
  return (
    <details
      className="rounded-2xl border border-border/60 bg-card p-4 text-xs"
      onToggle={(e) => setOpen(e.currentTarget.open)}
    >
      <summary className="cursor-pointer font-semibold text-foreground">
        Como interpretar os alertas e quais regras estão em uso
      </summary>
      <div className="mt-4 space-y-4 text-muted-foreground leading-relaxed">
        <p className="flex items-start gap-2">
          <Info className="mt-0.5 h-4 w-4 shrink-0 text-primary" />
          <span>
            Um alerta de retenção reúne as peças do mesmo lote geral, pedido e
            etapa. A campainha conta alertas; o indicador de peças soma as
            quantidades dos grupos. Peças especiais e erros de coleta podem se
            referir às mesmas peças e não devem ser somados às retenções.
          </span>
        </p>
        {config.isPending && <p role="status">Carregando regras do setor…</p>}
        {config.isError && (
          <p role="alert" className="text-destructive">
            Não foi possível consultar as regras atuais. Atualize a página.
          </p>
        )}
        <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
          {config.data?.rules.map((rule) => (
            <div key={rule.id} className="rounded-xl bg-muted/50 p-3">
              <p className="font-semibold text-foreground">
                {rule.name} · {rule.active ? 'Ativa' : 'Pausada'}
              </p>
              <p className="mt-1">{describeMesRule(rule)}</p>
              <p>{MES_RULE_SEVERITIES[rule.severity]}</p>
            </div>
          ))}
        </div>
        <p>
          Os prazos de retenção são horas corridas desde a última atualização da
          peça, incluindo noites e fins de semana. Peças planejadas que ainda
          não começaram também entram. Embalagem e expedição continuam
          acompanhadas no Promob.
        </p>
        <p>
          Baixa manual mantém o alerta em “Resolvidos” enquanto a mesma condição
          continua. Pausar uma regra preserva os registros existentes. A
          normalização automática depende de uma verificação completa.
        </p>
        <p>
          A detecção roda a cada 5 min com uma sessão ativa da gestão
          autorizada. A lista consulta os registros a cada 15 s. Automações de
          apontamentos são avaliadas quando o apontamento é salvo.
        </p>
        {user?.role === 'admin' && (
          <Link
            to="/configuracoes?tab=alerts"
            className="inline-flex items-center gap-2 font-semibold text-primary underline"
          >
            <Settings className="h-4 w-4" />
            Configurar alertas e automações
          </Link>
        )}
      </div>
    </details>
  );
}
