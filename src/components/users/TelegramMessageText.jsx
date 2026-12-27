import { Fragment } from 'react';

// Mesmo negrito que o servidor manda ao Telegram: *texto* sem quebra de linha.
export default function TelegramMessageText({ text }) {
  return String(text || '').split(/(\*\S(?:[^*\n]*\S)?\*)/g).map((piece, index) => <Fragment key={index}>{/^\*\S(?:[^*\n]*\S)?\*$/.test(piece) ? <strong>{piece.slice(1, -1)}</strong> : piece}</Fragment>);
}
