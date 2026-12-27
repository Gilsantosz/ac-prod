// Tabelas das respostas da IA (lista de peças, lotes, reposições): reconhece blocos
// markdown "| a | b |" com a linha separadora "|---|" e desenha uma tabela legível.
// Só texto: sem HTML, links ou imagens.
const isRow = (line) => /^\s*\|.*\|\s*$/.test(line);
const isSeparator = (line) => /^\s*\|(\s*:?-{3,}:?\s*\|)+\s*$/.test(line);
const cells = (line) => line.trim().replace(/^\||\|$/g, '').split('|').map((cell) => cell.trim().replace(/\*\*/g, ''));

/** Divide o texto em trechos de texto comum e de tabela. */
export function splitTables(text) {
  const lines = String(text ?? '').split('\n');
  const segments = [];
  let buffer = [];
  const flush = () => { if (buffer.length) segments.push({ type: 'text', text: buffer.join('\n') }); buffer = []; };
  for (let i = 0; i < lines.length; i++) {
    if (isRow(lines[i]) && i + 1 < lines.length && isSeparator(lines[i + 1])) {
      flush();
      const header = cells(lines[i]);
      const rows = [];
      i += 2;
      while (i < lines.length && isRow(lines[i])) { rows.push(cells(lines[i])); i++; }
      i--;
      segments.push({ type: 'table', header, rows: rows.slice(0, 60) });
    } else buffer.push(lines[i]);
  }
  flush();
  return segments;
}

const numeric = (value) => /^[-+]?[\d.,]+\s*(%|mm|m|pç|peças?|un)?$/i.test(value);

export default function ChatTable({ header, rows }) {
  return (
    <div className="my-2 overflow-x-auto rounded-lg border border-border/70">
      <table className="w-full border-collapse text-left text-xs">
        <thead className="bg-secondary/60">
          <tr>{header.map((cell, index) => <th key={index} scope="col" className="whitespace-nowrap px-2.5 py-2 font-semibold text-foreground">{cell}</th>)}</tr>
        </thead>
        <tbody>
          {rows.map((row, rowIndex) => (
            <tr key={rowIndex} className="border-t border-border/50 odd:bg-background even:bg-secondary/20">
              {header.map((_, cellIndex) => {
                const value = row[cellIndex] ?? '';
                return <td key={cellIndex} className={`px-2.5 py-1.5 align-top ${numeric(value) ? 'whitespace-nowrap text-right tabular-nums' : ''}`}>{value}</td>;
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
