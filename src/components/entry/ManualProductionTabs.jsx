import { TabsList, TabsTrigger } from '@/components/ui/tabs';

export default function ManualProductionTabs() {
  return <TabsList className="mes-mode-tabs" aria-label="Modos de apontamento">
    {[['quick','Manual Rápido'],['complete','Manual Completo'],['collection','Coleta Código / RFID'],['history','Histórico Recente']].map(([value,label])=><TabsTrigger key={value} value={value}>{label}</TabsTrigger>)}
  </TabsList>;
}
