import { Clock, Info } from 'lucide-react';
import { Link } from 'react-router-dom';
import { MES_RETENTION_RULES } from '@/lib/mesAlertRules';

export default function MesAlertRules() {
  return (
    <details className="rounded-2xl border border-border/60 bg-card p-4 text-xs">
      <summary className="cursor-pointer font-semibold text-foreground">
        Como interpretar os alertas e quais regras estão em uso
      </summary>
      <div className="mt-4 space-y-4 text-muted-foreground leading-relaxed">
        <p className="flex items-start gap-2"><Info className="mt-0.5 h-4 w-4 shrink-0 text-primary" /><span>Um alerta de retenção reúne as peças do mesmo lote geral, pedido e etapa. A campainha conta alertas; o indicador de peças soma as quantidades dos grupos. Peças especiais e erros de coleta podem se referir às mesmas peças e não devem ser somados às retenções.</span></p>
        <div>
          <p className="mb-2 font-semibold text-foreground">Peças paradas: tempo acima do limite da etapa</p>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
            {MES_RETENTION_RULES.map(rule => <div key={rule.stage} className="flex items-center justify-between gap-2 rounded-xl bg-muted/50 px-3 py-2"><span>{rule.label}</span><span className="flex items-center gap-1 font-semibold text-foreground"><Clock className="h-3 w-3" /> &gt; {rule.hours} h</span></div>)}
          </div>
          <p className="mt-2">São horas corridas desde a última atualização da peça no sistema, incluindo noites e fins de semana. Peças planejadas que ainda não começaram também entram. Outras etapas usam 12 h; peças sem etapa, criadas, concluídas, canceladas, expedidas, inativas ou substituídas não entram. Embalagem e expedição são acompanhadas no Promob.</p>
        </div>
        <ul className="list-disc pl-4 space-y-1.5">
          <li>Retenção é uma advertência. Um lote atrasado gera alerta crítico quando sua data de entrega é anterior ao dia atual em Brasília; lote bloqueado também gera crítico.</li>
          <li>Peça especial aguardando baixa manual e retrabalho pendente geram advertências. Reposição solicitada gera gravidade alta, ou crítica conforme a prioridade.</li>
          <li>Falha de coleta gera uma ocorrência por evento; processamento pendente por mais de 15 min gera coleta travada.</li>
          <li>Na última hora, 5 ou mais rejeições ou 10 ou mais leituras duplicadas na mesma célula geram advertência.</li>
          <li>Baixa manual mantém o alerta em “Resolvidos” enquanto a mesma condição continua. A normalização automática depende de uma verificação completa.</li>
        </ul>
        <p>A detecção roda a cada 5 min com uma sessão ativa da gestão autorizada. A lista consulta os registros a cada 15 s. <Link to="/automacoes" className="font-semibold text-primary underline">Regras de automação</Link> são avaliadas quando um apontamento é salvo; a queda de eficiência exige apontamentos comparáveis e não representa o tempo de um lote parado.</p>
      </div>
    </details>
  );
}
