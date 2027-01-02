import { useEffect, useRef, useState } from 'react';
import { Check, Copy, Mail, MessageCircle, Share2 } from 'lucide-react';
import { plainAnswerText } from '@/lib/ai/answerText';
import { whatsappLink } from '@/lib/whatsappLink';

const button = 'inline-flex h-8 items-center gap-1.5 rounded-md px-2 text-xs text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring';

async function copyText(text) {
  if (navigator.clipboard?.writeText) return navigator.clipboard.writeText(text);
  const area = document.createElement('textarea');
  area.value = text; area.setAttribute('readonly', ''); area.style.position = 'fixed'; area.style.opacity = '0';
  document.body.appendChild(area); area.select();
  const copied = document.execCommand('copy'); area.remove();
  if (!copied) throw new Error('copy');
}

/** Copiar e compartilhar uma resposta. Nada é enviado sem o usuário escolher o destino. */
export default function AnswerActions({ message }) {
  const [notice, setNotice] = useState('');
  const [options, setOptions] = useState(false);
  const timer = useRef(null);
  useEffect(() => () => clearTimeout(timer.current), []);
  const announce = (value) => { clearTimeout(timer.current); setNotice(value); timer.current = setTimeout(() => setNotice(''), 2500); };
  const copy = async () => {
    try { await copyText(plainAnswerText(message)); announce('Copiado'); } catch { announce('Não foi possível copiar'); }
  };
  const share = async () => {
    if (!navigator.share) { setOptions((value) => !value); return; }
    try { await navigator.share({ title: 'Copilot Leo Flow', text: plainAnswerText(message) }); }
    catch (error) { if (error?.name !== 'AbortError') setOptions(true); }
  };
  // Endereços longos são recusados pelos aplicativos: o texto completo fica no botão Copiar.
  const shortText = () => plainAnswerText(message).slice(0, 1800);
  return (
    <div className="mt-2 flex flex-wrap items-center gap-1">
      <button type="button" className={button} onClick={copy} aria-label="Copiar resposta">{notice === 'Copiado' ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}Copiar</button>
      <button type="button" className={button} onClick={share} aria-label="Compartilhar resposta" aria-expanded={options}><Share2 className="h-3.5 w-3.5" />Compartilhar</button>
      {options && <>
        <a className={button} target="_blank" rel="noopener noreferrer" href={whatsappLink(shortText())}><MessageCircle className="h-3.5 w-3.5" />WhatsApp</a>
        <a className={button} href={`mailto:?subject=${encodeURIComponent('Resposta do Copilot Leo Flow')}&body=${encodeURIComponent(shortText())}`}><Mail className="h-3.5 w-3.5" />E-mail</a>
      </>}
      <span role="status" className="text-xs text-muted-foreground">{notice}</span>
    </div>
  );
}
