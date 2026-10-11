import { Card } from '@/components/ui/card';
import { CheckCircle2, Info } from 'lucide-react';

export default function ReportTelegramConnection({data}) {
  const configured=data.configured===true;
  const Icon=configured?CheckCircle2:Info;
  return <Card className="flex min-w-0 items-start gap-3 bg-muted/50 p-4">
    <Icon className="mt-0.5 size-5 shrink-0 text-primary" aria-hidden="true"/>
    <div className="min-w-0 space-y-1">
      <p className="text-sm font-semibold">{configured?'Bot do setor já configurado':'Conecte o Telegram uma única vez'}</p>
      <p className="text-pretty text-xs text-muted-foreground">{configured?`Cadastre os celulares e use o mesmo bot${data.botUsername?` @${data.botUsername}`:''} para todos os contatos e grupos deste setor. Não é preciso informar uma nova chave API.`:'O administrador configura o bot uma vez neste setor. Depois, os celulares e grupos reutilizam essa conexão.'}</p>
      {configured && <p className="text-pretty text-xs text-muted-foreground">Na primeira vez, cada pessoa abre seu convite no Telegram e confirma o telefone. Ter o aplicativo instalado, sozinho, não autoriza o bot a enviar mensagens.</p>}
      {configured && data.webhookReady===false && <p role="alert" className="text-xs text-destructive">A conexão do bot precisa ser revisada antes de vincular novos celulares.</p>}
    </div>
  </Card>;
}
