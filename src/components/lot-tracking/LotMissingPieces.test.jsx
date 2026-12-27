import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import LotMissingPieces, { describeMissingPiece, enrichMissingPieces, missingPiecesRows, supersededOriginalIds } from './LotMissingPieces';
import { buildClosingBlockers } from './LotClosingBlockers';

afterEach(cleanup);

const NOW = Date.parse('2026-11-25T12:00:00Z');
const hoursAgo = hours => new Date(NOW - hours * 3_600_000).toISOString();
const route = ['Corte', 'Borda', 'Marcenaria'];
const pieces = [
  { id: 'done', traceability_code: '100', piece_name: 'Concluída', status: 'completed', current_stage: 'joinery', route_steps: route, completed_steps: route },
  { id: 'next', traceability_code: '101', piece_name: 'Lateral', status: 'in_progress', current_stage: 'edge', route_steps: route, completed_steps: ['Corte'] },
  { id: 'rej', traceability_code: '102', piece_name: 'Porta', status: 'rejected', current_stage: 'edge', route_steps: route, completed_steps: ['Corte'] },
  { id: 'blk', traceability_code: '103', piece_name: 'Fundo', status: 'in_progress', is_blocked: true, block_reason: 'Fora de fluxo', current_stage: 'cut', route_steps: route, completed_steps: [], updated_at: hoursAgo(30) },
  { id: 'gone', traceability_code: '104', piece_name: 'Substituída', status: 'replaced', route_steps: route, completed_steps: [] },
  // Peça física única: a original 106 foi reprovada e a reposição 106.REP.A1 está em produção.
  { id: 'sup', traceability_code: '106', piece_name: 'Tampo', status: 'replacement_requested', replacement_status: 'in_production', current_stage: 'edge', route_steps: route, completed_steps: ['Corte'] },
  { id: 'rep', traceability_code: '106.REP.A1', piece_name: 'Tampo', status: 'in_progress', replacement_status: 'in_production', is_replacement: true, original_piece_id: 'sup', current_stage: 'cut', route_steps: route, completed_steps: [] },
];
const readings = [
  { id: 'r1', piece_id: 'next', step_name: 'Corte', status: 'approved', operator_name_snapshot: 'Ana', cell_name: 'Corte 1', created_at: hoursAgo(10) },
  { id: 'r2', piece_id: 'rej', step_name: 'Corte', status: 'approved', operator_name_snapshot: 'Ana', created_at: hoursAgo(5) },
  { id: 'r3', piece_id: 'rej', step_name: 'Borda', status: 'rejected', operator_name_snapshot: 'Bruno', cell_name: 'Borda 2', notes: 'Fita descolando', created_at: hoursAgo(2) },
  { id: 'r4', piece_id: 'sup', step_name: 'Corte', status: 'approved', operator_name_snapshot: 'Ana', created_at: hoursAgo(9) },
  { id: 'r5', piece_id: 'sup', step_name: 'Borda', status: 'rejected', operator_name_snapshot: 'Carla', notes: 'Lascada', created_at: hoursAgo(7) },
];
const replacements = [
  { id: 'o1', replacement_code: 'REP-1', original_piece_id: 'rej', replacement_piece_id: null, status: 'requested', created_at: hoursAgo(1) },
  { id: 'o2', replacement_code: 'REP-2', original_piece_id: 'sup', replacement_piece_id: 'rep', status: 'in_production', created_at: hoursAgo(6) },
];
const renderPanel = props => render(<MemoryRouter><LotMissingPieces pieces={pieces} readings={readings} replacements={replacements} {...props} /></MemoryRouter>);

describe('peças faltantes do pedido', () => {
  it('classifica a peça pela etapa em que falta, foi reprovada ou bloqueada', () => {
    expect(describeMissingPiece(pieces[0])).toBeNull();
    expect(describeMissingPiece(pieces[4])).toBeNull();
    expect(describeMissingPiece(pieces[1])).toMatchObject({ kind: 'pending', nextStep: 'edge', issueStep: null });
    expect(describeMissingPiece(pieces[2])).toMatchObject({ kind: 'rejected', issueStep: 'edge' });
    expect(describeMissingPiece(pieces[3])).toMatchObject({ kind: 'blocked', issueStep: 'cut' });
  });

  it('liga leituras, tempo parado e reposição a cada peça', () => {
    const items = Object.fromEntries(enrichMissingPieces({ pieces, readings, replacements, now: NOW }).map(item => [item.piece.id, item]));
    expect(items.next).toMatchObject({ aging: 'warning', last: { id: 'r1' } });
    expect(items.blk).toMatchObject({ aging: 'critical', last: null });
    expect(items.rej.rejection).toMatchObject({ id: 'r3', operator_name_snapshot: 'Bruno' });
    expect(items.rej.replacementOrder.replacement_code).toBe('REP-1');
    expect(items.rej.replacementPiece).toBeNull();
    const rows = missingPiecesRows([items.rej]);
    expect(rows[0]).toMatchObject({ codigo: '102', onde: 'Reprovada em Borda', reposicao: 'REP-1 · Solicitada', operador: 'Bruno' });
  });

  it('a peça em reposição aparece uma única vez, com a rastreabilidade original', () => {
    expect([...supersededOriginalIds(pieces)]).toEqual(['sup']);
    const list = enrichMissingPieces({ pieces, readings, replacements, now: NOW });
    expect(list.map(item => item.piece.id)).toEqual(['next', 'rej', 'blk', 'rep']);
    const item = list.find(entry => entry.piece.id === 'rep');
    expect(item).toMatchObject({ kind: 'replacement', nextStep: 'cut', originalPiece: { id: 'sup' }, replacementOrder: { id: 'o2' }, replacementPiece: null });
    // O histórico e a reprovação vêm da peça original; o tempo parado é do registro em produção.
    expect(item.history.map(reading => reading.id)).toEqual(['r4', 'r5']);
    expect(item.rejection).toMatchObject({ id: 'r5', operator_name_snapshot: 'Carla' });
    expect(item.last).toBeNull();
    expect(missingPiecesRows([item])[0]).toMatchObject({ codigo: '106', situacao: 'Em reposição', onde: 'Falta Corte', reposicao: 'REP-2 · Em fabricação · peça 106' });
  });

  it('reposição concluída encerra a peça; reposição cancelada devolve a original à lista', () => {
    const ids = list => enrichMissingPieces({ pieces: list, readings: [], replacements: [], now: NOW }).map(item => item.piece.id);
    const original = pieces.find(piece => piece.id === 'sup');
    const replacement = pieces.find(piece => piece.id === 'rep');
    // Concluída pelo relatório oficial com a original ainda marcada "em reposição": nada falta.
    expect(ids([original, { ...replacement, status: 'completed', replacement_status: 'replaced', completed_steps: route }])).toEqual([]);
    expect(ids([{ ...original, status: 'replaced', replacement_status: 'replaced' }, { ...replacement, status: 'completed', replacement_status: 'replaced', completed_steps: route }])).toEqual([]);
    expect(ids([original, { ...replacement, status: 'cancelled' }])).toEqual(['sup']);
    // Reposição da reposição: continua uma peça só, identificada pela original.
    const second = { ...replacement, id: 'rep2', traceability_code: '106.REP.B2', original_piece_id: 'rep' };
    const chain = enrichMissingPieces({ pieces: [original, { ...replacement, status: 'replacement_requested' }, second], readings: [], replacements: [], now: NOW });
    expect(chain.map(item => [item.piece.id, item.originalPiece.id])).toEqual([['rep2', 'sup']]);
  });

  it('lista, filtra, mostra histórico e abre o detalhe da peça', async () => {
    const onOpenPiece = vi.fn();
    renderPanel({ onOpenPiece });
    expect(screen.getByRole('heading', { name: 'Peças faltantes (4)' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Ver detalhes da peça 106' })).toBeInTheDocument();
    // A reposição mantém o código físico original: o sufixo interno .REP. nunca aparece.
    expect(screen.getByText(/Peça de reposição em produção/)).toHaveTextContent('106');
    expect(screen.getByText(/Peça de reposição em produção/)).not.toHaveTextContent('REP.A1');
    expect(screen.queryByRole('button', { name: 'Ver detalhes da peça 106.REP.A1' })).not.toBeInTheDocument();
    expect(screen.getByText('Falta Borda')).toBeInTheDocument();
    expect(screen.getByText('Reprovada em Borda')).toBeInTheDocument();
    expect(screen.getByText('Bloqueada em Corte')).toBeInTheDocument();
    expect(screen.getByText(/Reprovada por Bruno/)).toHaveTextContent('Fita descolando');
    expect(screen.queryByText('100')).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Ver histórico da peça 102' }));
    const history = screen.getByRole('list', { name: 'Histórico da peça 102' });
    expect(within(history).getByText('Reprovada')).toBeInTheDocument();
    expect(within(history).getByText(/Bruno · Borda 2/)).toBeInTheDocument();
    await userEvent.click(within(screen.getByRole('group', { name: 'Filtrar por situação' })).getByRole('button', { name: /Reprovada/ }));
    expect(screen.queryByText('Falta Borda')).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Ver detalhes da peça 102' }));
    expect(onOpenPiece).toHaveBeenCalledWith('rej');
  });

  it('a linha da peça em reposição abre a original pelo código e a reposição pelos detalhes', async () => {
    const onOpenPiece = vi.fn();
    renderPanel({ onOpenPiece });
    await userEvent.click(screen.getByRole('button', { name: 'Ver detalhes da peça 106' }));
    expect(onOpenPiece).toHaveBeenLastCalledWith('sup');
    await userEvent.click(screen.getByRole('button', { name: 'Abrir detalhes da peça 106' }));
    expect(onOpenPiece).toHaveBeenLastCalledWith('rep');
    await userEvent.click(screen.getByRole('button', { name: 'Ver histórico da peça 106' }));
    expect(within(screen.getByRole('list', { name: 'Histórico da peça 106' })).getByText(/Carla/)).toBeInTheDocument();
    // Bipar o código original leva à mesma peça, sem dizer que ela concluiu o roteiro.
    await userEvent.type(screen.getByRole('textbox', { name: 'Bipar ou buscar peça do pedido' }), '106{Enter}');
    expect(onOpenPiece).toHaveBeenLastCalledWith('sup');
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
    expect(screen.getAllByRole('listitem').filter(node => node.classList.contains('lot-missing-item'))).toHaveLength(1);
  });

  it('bipar o código abre a peça exata, mesmo concluída', async () => {
    const onOpenPiece = vi.fn();
    renderPanel({ onOpenPiece });
    await userEvent.type(screen.getByRole('textbox', { name: 'Bipar ou buscar peça do pedido' }), '100{Enter}');
    expect(onOpenPiece).toHaveBeenCalledWith('done');
    expect(screen.getByRole('status')).toHaveTextContent('já concluiu o roteiro');
  });

  it('sem permissão de consulta mostra a lista sem abrir detalhes', () => {
    renderPanel();
    expect(screen.queryByRole('button', { name: /detalhes da peça/ })).not.toBeInTheDocument();
    expect(screen.getByText('Falta Borda')).toBeInTheDocument();
  });

  it('explica objetivamente o que impede o fechamento', () => {
    const items = enrichMissingPieces({ pieces, readings, replacements, now: NOW });
    const blockers = buildClosingBlockers({ integrity: { can_close: false, summary_confirmed: true }, items });
    expect(blockers.map(blocker => blocker.text)).toEqual(expect.arrayContaining([
      '1 peça ainda não passou por Borda', '1 peça reprovada', '1 peça bloqueada', '1 peça aguardando reposição', '1 peça parada há mais de 24 h',
    ]));
    expect(blockers.find(blocker => blocker.id === 'pending-edge').filter).toEqual({ situation: 'pending', stage: 'edge' });
    expect(buildClosingBlockers({ integrity: { can_close: true }, items })).toEqual([]);
  });
});

describe('reposições indisponíveis', () => {
  it('não afirma "sem reposição" quando as ordens não puderam ser lidas', () => {
    const items = enrichMissingPieces({ pieces, readings, replacements: [], now: NOW });
    expect(buildClosingBlockers({ integrity: { can_close: false, summary_confirmed: true }, items, replacementsKnown: false })
      .find(blocker => blocker.id === 'rejected').text).toBe('1 peça reprovada');
    expect(buildClosingBlockers({ integrity: { can_close: false, summary_confirmed: true }, items })
      .find(blocker => blocker.id === 'rejected').text).toBe('1 peça reprovada (1 sem reposição aberta)');
    renderPanel({ replacements: [], replacementsKnown: false, replacementsError: new Error('falha') });
    expect(screen.queryByText('Sem ordem de reposição aberta')).not.toBeInTheDocument();
    expect(screen.getByText(/Ordens de reposição indisponíveis/)).toBeInTheDocument();
  });
  it('avisa quando o histórico de leituras é parcial', () => {
    renderPanel({ readingsTruncated: true });
    expect(screen.getByRole('note')).toHaveTextContent('Histórico parcial');
  });
});
