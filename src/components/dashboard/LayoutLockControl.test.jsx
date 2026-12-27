import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import LayoutLockControl, { standardSavedLabel } from './LayoutLockControl';

const standard = { order: [], hidden: [], sizes: {}, grid: {}, savedAt: '2026-12-14T13:32:00.000Z' };
const handlers = () => ({ onLockChange: vi.fn(), onSaveStandard: vi.fn(), onRestoreStandard: vi.fn() });

describe('trava opcional do layout', () => {
  it('trava pelo interruptor e salva o padrão sem padrão anterior', async () => {
    const user = userEvent.setup(); const actions = handlers();
    render(<LayoutLockControl {...actions} />);
    const trigger = screen.getByRole('button', { name: 'Trava do layout: destravado' });
    expect(trigger).toHaveTextContent('Travar');
    await user.click(trigger);
    expect(screen.getByText('Nenhum padrão salvo ainda.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Restaurar padrão/ })).toBeDisabled();
    await user.click(screen.getByRole('button', { name: /Salvar atual como padrão/ }));
    expect(actions.onSaveStandard).toHaveBeenCalledTimes(1);
    await user.click(trigger);
    await user.click(screen.getByRole('switch', { name: 'Travar layout' }));
    expect(actions.onLockChange).toHaveBeenCalledWith(true);
  });

  it('travado, mostra quando o padrão foi salvo e só oferece destravar', async () => {
    const user = userEvent.setup(); const actions = handlers();
    render(<LayoutLockControl locked standard={standard} modified={false} {...actions} />);
    const trigger = screen.getByRole('button', { name: 'Trava do layout: travado' });
    expect(trigger).toHaveAttribute('data-locked', 'true');
    expect(trigger).toHaveTextContent('Travado');
    await user.click(trigger);
    expect(screen.getByText(/Salvo em 14\/12\/2026 às 10:32\./)).toBeInTheDocument();
    expect(screen.getByText('Destrave para salvar outro padrão ou restaurar o salvo.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Salvar atual como padrão|Restaurar padrão/ })).not.toBeInTheDocument();
    const toggle = screen.getByRole('switch', { name: 'Travar layout' });
    expect(toggle).toBeChecked();
    await user.click(toggle);
    expect(actions.onLockChange).toHaveBeenCalledWith(false);
  });

  it('restaura o padrão somente quando o layout atual foi alterado', async () => {
    const user = userEvent.setup(); const actions = handlers();
    const { rerender } = render(<LayoutLockControl standard={standard} modified={false} {...actions} />);
    await user.click(screen.getByRole('button', { name: 'Trava do layout: destravado' }));
    expect(screen.getByText(/O layout atual é igual ao padrão\./)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Restaurar padrão/ })).toBeDisabled();
    rerender(<LayoutLockControl standard={standard} modified {...actions} />);
    await user.click(screen.getByRole('button', { name: /Restaurar padrão/ }));
    expect(actions.onRestoreStandard).toHaveBeenCalledTimes(1);
  });

  it('aguarda o layout carregar e bloqueia ações enquanto salva', async () => {
    const user = userEvent.setup(); const actions = handlers();
    const { rerender } = render(<LayoutLockControl disabled {...actions} />);
    expect(screen.getByRole('button', { name: 'Trava do layout: destravado' })).toBeDisabled();
    rerender(<LayoutLockControl saving standard={standard} modified {...actions} />);
    await user.click(screen.getByRole('button', { name: 'Trava do layout: destravado' }));
    expect(screen.getByRole('switch', { name: 'Travar layout' })).toBeDisabled();
    expect(screen.getByRole('button', { name: /Salvar atual como padrão/ })).toBeDisabled();
    expect(screen.getByRole('button', { name: /Restaurar padrão/ })).toBeDisabled();
  });

  it('descreve o padrão salvo em horário de Brasília', () => {
    expect(standardSavedLabel(null)).toBe('Nenhum padrão salvo ainda.');
    expect(standardSavedLabel({ savedAt: null })).toBe('Padrão salvo.');
    expect(standardSavedLabel(standard)).toBe('Salvo em 14/12/2026 às 10:32.');
  });
});
