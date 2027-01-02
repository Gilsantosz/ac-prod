/**
 * Link que abre o WhatsApp com o texto pronto. O endereço curto `wa.me` troca cada emoji
 * por "�" ao redirecionar (visto em 02/01/2027); este entrega o texto inteiro.
 */
export function whatsappLink(text, phone = '') {
  const number = String(phone || '').replace(/\D/g, '');
  return `https://api.whatsapp.com/send?${number ? `phone=${number}&` : ''}text=${encodeURIComponent(text)}`;
}
