import { expect, it } from 'vitest';
import { whatsappLink } from './whatsappLink';

it('leva o texto inteiro, com símbolos, acentos e quebras, sem passar pelo endereço que estraga os emojis', () => {
  const text = '🔴 *Peças* · 2º Turno 14:15–23:00\n> 100%';
  const url = new URL(whatsappLink(text));
  expect(url.origin + url.pathname).toBe('https://api.whatsapp.com/send');
  expect(url.searchParams.get('text')).toBe(text);
  expect(url.searchParams.has('phone')).toBe(false);
});
it('abre direto na conversa quando há número', () => {
  expect(new URL(whatsappLink('Oi', '+55 (11) 99999-8888')).searchParams.get('phone')).toBe('5511999998888');
});
