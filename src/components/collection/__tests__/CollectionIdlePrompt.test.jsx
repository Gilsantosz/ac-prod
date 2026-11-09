import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import CollectionIdlePrompt from '../CollectionIdlePrompt';

describe('CollectionIdlePrompt', () => {
  it('pede o motivo depois de 10 minutos sem bipagem e envia o início da parada', async () => {
    const user = userEvent.setup();
    const onRegister = vi.fn();
    const last = Date.now() - 12 * 60000;
    render(<CollectionIdlePrompt lastActivityAt={last} onRegister={onRegister} />);
    expect(screen.getByRole('status', { name: 'Posto sem bipagem' })).toHaveTextContent('Sem bipagem há 12 min');
    await user.click(screen.getByRole('button', { name: 'Registrar parada' }));
    expect(onRegister).toHaveBeenCalledWith(new Date(last).toISOString());
  });
  it('some ao escolher "Não foi parada", com parada ativa ou com leitura recente', async () => {
    const user = userEvent.setup();
    const { rerender } = render(<CollectionIdlePrompt lastActivityAt={Date.now() - 15 * 60000} />);
    await user.click(screen.getByRole('button', { name: 'Não foi parada' }));
    expect(screen.queryByRole('status', { name: 'Posto sem bipagem' })).toBeNull();
    await act(async () => rerender(<CollectionIdlePrompt lastActivityAt={Date.now() - 20 * 60000} blocked />));
    expect(screen.queryByRole('status', { name: 'Posto sem bipagem' })).toBeNull();
    await act(async () => rerender(<CollectionIdlePrompt lastActivityAt={Date.now()} />));
    expect(screen.queryByRole('status', { name: 'Posto sem bipagem' })).toBeNull();
  });
});
