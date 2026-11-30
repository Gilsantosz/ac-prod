// Planejamento de férias pelo chat: monta o gerador automático do sistema já filtrado.
// O gerador usa as mesmas regras da tela (saldo do período aquisitivo, prazo de
// concessão, aviso de 30 dias, início permitido e cobertura da equipe) e nada é
// salvo sem o usuário revisar e confirmar.
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const NAME = /^[\p{L}\p{N}][\p{L}\p{N} ._/-]{0,59}$/u;
const day = (value) => Date.parse(`${value}T12:00:00Z`);

export function planVacations(args, onAction) {
  const from = String(args?.de || ''); const to = String(args?.ate || '');
  if (!DATE.test(from) || !DATE.test(to) || Number.isNaN(day(from)) || Number.isNaN(day(to)) || to < from) throw new Error('Informe o período em AAAA-MM-DD (de e até).');
  if ((day(to) - day(from)) / 86400000 > 365) throw new Error('O gerador avalia até 12 meses por vez. Divida o período.');
  const list = (value) => (Array.isArray(value) ? value : String(value || '').split(','))
    .map((item) => String(item).trim()).filter((item) => NAME.test(item)).slice(0, 12);
  const cells = list(args?.celulas);
  const shifts = list(args?.turnos).map((shift) => shift.replace(/^(?:turno\s*)?([123])\s*(?:º|o)?\s*(?:turno)?$/i, '$1'));
  const query = new URLSearchParams({ tab: 'generator', from, to, gerar: '1' });
  for (const cell of cells) query.append('cell', cell);
  for (const shift of shifts) query.append('shift', shift);
  const label = `Gerar planejamento de férias · ${from.split('-').reverse().join('/')} a ${to.split('-').reverse().join('/')}`;
  onAction?.({ label, path: `/ferias?${query}` });
  return { preparado: true, periodo: { de: from, ate: to }, celulas: cells, turnos: shifts,
    regras: 'Entram só colaboradores ativos das células e turnos pedidos com saldo de período aquisitivo vencido dentro da janela; respeita prazo de concessão, aviso de 30 dias, início permitido e cobertura mínima da equipe.',
    aviso: 'O botão abaixo abre o gerador de férias do sistema já filtrado e gera a proposta com a lista de elegíveis, datas sugeridas e impacto na equipe. Nada é salvo até o usuário revisar e confirmar. Não invente nomes nem datas: o resultado aparece no gerador.' };
}
