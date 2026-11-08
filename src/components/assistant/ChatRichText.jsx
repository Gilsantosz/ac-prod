import { Fragment } from 'react';

/** Texto do chat com quebras de linha e **negrito**; sem HTML, links ou imagens. */
export default function ChatRichText({ text }) {
  const parts = String(text ?? '').split(/\*\*([^*\n]{1,200})\*\*/g);
  return parts.map((part, index) => (index % 2 ? <strong key={index} className="font-semibold">{part}</strong> : <Fragment key={index}>{part}</Fragment>));
}
