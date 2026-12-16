import { describe, expect, it } from 'vitest';
import { parseBankReport } from './bankReportParser.js';

// Relatórios sintéticos de banco de horas, com nomes e matrículas fictícios.
const item = (str, x, y, w = Math.round(String(str).length * 4.6 * 10) / 10) => ({ str, x, y, w });
const page = (items, pageNumber = 1) => ({ items, pageNumber });
const pick = entries => entries.map(entry => [entry.employee.code, entry.employee.name, entry.totals.bank_previous, entry.totals.bank_credit, entry.totals.bank_debit, entry.totals.bank_balance]);

describe('parseBankReport', () => {
  it('lê a tabela com uma linha por colaborador pelas colunas do cabeçalho e ignora a linha de total', () => {
    const entries = parseBankReport([page([
      item('Relatório de Banco de Horas', 200, 810), item('Período: 15/11/2026 a 15/12/2026', 200, 795),
      item('Matrícula', 20, 760), item('Nome', 80, 760), item('Saldo Anterior', 300, 760, 60), item('Créditos', 380, 760, 36), item('Débitos', 440, 760, 33), item('Saldo Atual', 500, 760, 46),
      item('0900001', 20, 744), item('MARIA EXEMPLO DA SILVA', 80, 744), item('006:44-', 316, 744, 28), item('000:46', 386, 744, 24), item('000:00', 445, 744, 24), item('005:58-', 509, 744, 28),
      item('900002', 20, 731), item('JOAO TESTE SOUZA', 80, 731), item('017:31', 318, 731, 24), item('000:36', 386, 731, 24), item('000:37', 445, 731, 24), item('017:30', 511, 731, 24),
      item('900003', 20, 718), item('CARLA PROVA', 80, 718), item('054:42', 511, 718, 24),
      item('Total', 80, 700), item('064:29', 318, 700, 24), item('066:12', 511, 700, 24),
    ])]);
    expect(pick(entries)).toEqual([
      ['900001', 'MARIA EXEMPLO DA SILVA', -404, 46, 0, -358],
      ['900002', 'JOAO TESTE SOUZA', 1051, 36, 37, 1050],
      ['900003', 'CARLA PROVA', null, null, null, 3282],
    ]);
    expect(entries[0]).toMatchObject({ kind: 'bank', period: { from: '2026-11-15', to: '2026-12-15' }, days: [] });
  });

  it('aceita cabeçalho em duas linhas, saldo com sinal solto e a linha inteira num só item', () => {
    const entries = parseBankReport([page([
      item('BANCO DE HORAS - Saldo em 15/12/2026', 200, 810),
      item('Saldo', 300, 762, 22), item('Saldo', 500, 762, 22),
      item('Código', 20, 750), item('Colaborador', 80, 750), item('Anterior', 300, 750, 34), item('Positivas', 380, 750, 38), item('Negativas', 440, 750, 40), item('Final', 505, 750, 20),
      item('900004', 20, 734), item('ANA TESTE', 80, 734), item('2:00', 310, 734, 16), item('0:30', 390, 734, 16), item('3:00', 450, 734, 16), item('0:30', 508, 734, 16), item('-', 526, 734, 4),
    ])]);
    expect(entries[0].period).toEqual({ from: null, to: '2026-12-15' });
    expect(pick(entries)).toEqual([['900004', 'ANA TESTE', 120, 30, 180, -30]]);
  });

  it('lê blocos por colaborador com rótulos na mesma linha ou com uma tabela pequena abaixo', () => {
    const entries = parseBankReport([
      page([
        item('Extrato do Banco de Horas', 200, 810), item('Período : 01/11/2026 a 30/11/2026', 200, 795),
        item('Empregado:', 20, 760, 44), item('900001', 70, 760, 26), item('MARIA EXEMPLO DA SILVA', 110, 760),
        item('16/11', 20, 744), item('Crédito', 80, 744), item('000:04', 140, 744, 24),
        item('Saldo Anterior:', 20, 700, 60), item('006:44-', 84, 700, 28), item('Créditos:', 140, 700, 38), item('000:46', 182, 700, 24),
        item('Débitos:', 230, 700, 34), item('000:00', 268, 700, 24), item('Saldo Atual:', 320, 700, 48), item('005:58-', 372, 700, 28),
      ]),
      page([
        item('Funcionário:', 20, 760, 48), item('900002 JOAO TESTE SOUZA', 72, 760),
        item('Saldo Anterior', 100, 740, 60), item('Créditos', 200, 740, 36), item('Débitos', 280, 740, 33), item('Saldo Atual', 360, 740, 46),
        item('017:31', 118, 726, 24), item('000:36', 206, 726, 24), item('000:37', 285, 726, 24), item('017:30', 371, 726, 24),
      ], 2),
    ]);
    expect(pick(entries)).toEqual([
      ['900001', 'MARIA EXEMPLO DA SILVA', -404, 46, 0, -358],
      ['900002', 'JOAO TESTE SOUZA', 1051, 36, 37, 1050],
    ]);
    expect(entries.map(entry => entry.pageNumber)).toEqual([1, 2]);
  });

  it('não inventa saldo quando não acha a coluna ou o rótulo do saldo', () => {
    expect(parseBankReport([page([
      item('Relatório de horas', 200, 810), item('Matrícula', 20, 760), item('Nome', 80, 760), item('Horas', 300, 760),
      item('900001', 20, 744), item('MARIA EXEMPLO', 80, 744), item('010:00', 300, 744, 24),
    ])])).toEqual([]);
    expect(parseBankReport([page([item('Nota fiscal', 20, 800), item('Total', 20, 780), item('10:00', 80, 780)])])).toEqual([]);
  });

  it('lê o "Relatório de Saldo Banco Horas" (Banco Positivo, Banco Negativo, Saldo Banco Horas) e confere com o Total Geral', () => {
    // Posições do relatório real do sistema de ponto; nomes, matrículas e equipes fictícios.
    const row = (y, code, name, section, team, positive, negative, balance, balanceX = 694.1) => [
      item(`${code} ${name}`, 16.5, y, Math.round(`${code} ${name}`.length * 4.5)), item(`${section} ${team}`, 215.1, y, 151.6),
      item(positive, 556.8, y, 15.8), item(negative, 626.7, y, 15.8), item(balance, balanceX, y - 0.7, 22.1),
    ];
    const items = [
      item('Relatório de Saldo Banco Horas', 270.3, 555.5, 216.6), item('Período:', 310.8, 544.5, 25.7), item('20/11/2026 a', 351.3, 544.5, 40.5), item('21/12/2026', 397, 544.5, 33.8),
      item('Matrícula', 48, 544.5, 27.9), item('Nome Colaborador', 45.8, 544.5, 57.4),
      item('Código Seção', 229.1, 515.9, 42.3), item('Local / Seção', 286.5, 515.9, 41.6), item('Banco', 606.7, 515.9, 18.8), item('Negativo', 629.6, 515.9, 26.1),
      item('Banco', 538.3, 515.9, 18.8), item('Positivo', 561.1, 515.9, 23.2), item('Saldo Banco Horas', 673, 515.9, 58.5),
      ...row(501.3, '900201', 'MARIA EXEMPLO DA SILVA', '1.4.3.01.01.01.01.1', 'EQP - INDUSTRIA TESTE', '0:38', '0:11', '14:31-', 692.6),
      ...row(486.6, '900202', 'JOAO TESTE SOUZA', '1.4.3.02.01.01.01.1', 'EQP - QUALIDADE TESTE', '22:01', '6:34', '54:42'),
      item('900203CARLA PROVA', 18, 472, 80), item('1.4.3.02.01.01.01.1 EQP - INDUSTRIA TESTE', 215.1, 472, 151.6), item('1:20', 556.8, 472, 15.8), item('0:00', 626.7, 472, 15.8), item('5:58', 698, 471.3, 17.2),
      item('Total Geral Banco de Horas ============>', 350.6, 455.5, 170), item('23:59', 553.8, 455.5, 20.7), item('6:45', 623.8, 455.5, 20.7), item('46:09', 691.4, 455.5, 25.2),
    ];
    const entries = parseBankReport([page(items)]);
    expect(pick(entries)).toEqual([
      ['900201', 'MARIA EXEMPLO DA SILVA', null, 38, 11, -871],
      ['900202', 'JOAO TESTE SOUZA', null, 1321, 394, 3282],
      ['900203', 'CARLA PROVA', null, 80, 0, 358],
    ]);
    expect(entries[0].employee).toMatchObject({ location: '1.4.3.01.01.01.01.1', team: 'EQP - INDUSTRIA TESTE' });
    expect(entries[0].period).toEqual({ from: '2026-11-20', to: '2026-12-21' });
    expect(entries.every(entry => entry.layout.totalCheck === 'ok')).toBe(true);

    // Uma linha que não foi lida faz a soma divergir do Total Geral.
    const missing = parseBankReport([page(items.filter(entry => entry.y !== 472 && entry.y !== 471.3))]);
    expect(missing).toHaveLength(2);
    expect(missing.every(entry => entry.layout.totalCheck === 'mismatch')).toBe(true);
  });
});
