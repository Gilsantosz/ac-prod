import { Fragment } from 'react';
import ChatTable, { splitTables } from './ChatTable';

const bold = (text, key) => String(text ?? '').split(/\*\*([^*\n]{1,200})\*\*/g)
  .map((part, index) => (index % 2 ? <strong key={`${key}-${index}`} className="font-semibold">{part}</strong> : <Fragment key={`${key}-${index}`}>{part}</Fragment>));

/** Texto do chat com quebras de linha, **negrito** e tabelas markdown; sem HTML, links ou imagens. */
export default function ChatRichText({ text }) {
  return splitTables(text).map((segment, index) => (segment.type === 'table'
    ? <ChatTable key={index} header={segment.header} rows={segment.rows} />
    : <Fragment key={index}>{bold(segment.text, index)}</Fragment>));
}
