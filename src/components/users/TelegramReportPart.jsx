import TelegramMessageText from './TelegramMessageText';

export default function TelegramReportPart({part, snapshot}) {
 const chart=part.kind==='photo' ? snapshot?.charts?.[part.chartIndex] : null;
 const caption=part.caption ?? (snapshot?.deliveryPresentation?.photoCaption===false?'':chart?.caption);
 return <div className="min-w-0 space-y-1">
  {chart ? <figure className="min-w-0 space-y-2"><img className="h-auto w-full rounded-lg border border-border" src={`data:image/png;base64,${chart.pngBase64}`} width={chart.width} height={chart.height} alt={chart.alt} loading="lazy"/>{caption && <figcaption className="whitespace-pre-wrap text-xs text-muted-foreground">{caption}</figcaption>}</figure>
   : <pre className="min-w-0 w-full whitespace-pre-wrap rounded-lg border border-border bg-muted/20 p-4 text-sm font-sans leading-relaxed [overflow-wrap:anywhere]"><TelegramMessageText text={part.text || part.caption}/></pre>}
  {part.messageId && <p className="text-xs text-muted-foreground">{part.kind==='photo'?'Gráfico aceito':'Mensagem aceita'}: {part.messageId}</p>}
 </div>;
}
