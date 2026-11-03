import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Card } from './card';
import { Popover, PopoverContent, PopoverTrigger } from './popover';
import { DismissibleModal, DismissibleModalTitle } from './dismissible-modal';

function Harness({ busy = false, onClose = vi.fn() }) {
  const [open, setOpen] = useState(true);
  return open && <DismissibleModal className="custom-modal-overlay" busy={busy} onClose={() => { onClose(); setOpen(false); }}>
    <Card><DismissibleModalTitle asChild><h3>Editor sintético</h3></DismissibleModalTitle>
      <label>Nome<input /></label>
      <Popover><PopoverTrigger>Mais opções</PopoverTrigger><PopoverContent>
        <label>Detalhe<input /></label>
      </PopoverContent></Popover>
    </Card>
  </DismissibleModal>;
}

afterEach(cleanup);
describe('custom modal dismissal uses the dialog layer stack', () => {
  it('closes with an outside click without submitting', async () => {
    const onClose = vi.fn();
    render(<Harness onClose={onClose} />);
    await userEvent.click(document.querySelector('.custom-modal-overlay'));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(onClose).toHaveBeenCalledOnce();
  });

  it('keeps the modal open during edits inside its card', async () => {
    const onClose = vi.fn();
    render(<Harness onClose={onClose} />);
    await userEvent.type(screen.getByLabelText('Nome'), 'Nome de teste');
    expect(screen.getByRole('dialog', { name: 'Editor sintético' })).toBeVisible();
    expect(screen.getByLabelText('Nome')).toHaveValue('Nome de teste');
    expect(onClose).not.toHaveBeenCalled();
  });

  it('closes on Escape', async () => {
    const onClose = vi.fn();
    render(<Harness onClose={onClose} />);
    await userEvent.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(onClose).toHaveBeenCalledOnce();
  });

  it('preserves the parent when interacting with a nested portalled popup and dismisses only the top layer on Escape', async () => {
    const onClose = vi.fn();
    render(<Harness onClose={onClose} />);
    await userEvent.click(screen.getByRole('button', { name: 'Mais opções' }));
    await userEvent.type(screen.getByLabelText('Detalhe'), 'Dado');
    expect(onClose).not.toHaveBeenCalled();
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByLabelText('Detalhe')).not.toBeInTheDocument());
    expect(screen.getByRole('dialog', { name: 'Editor sintético' })).toBeVisible();
    expect(onClose).not.toHaveBeenCalled();
    await userEvent.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(onClose).toHaveBeenCalledOnce();
  });

  it('keeps an accepted save visible until its response is reconciled', async () => {
    const onClose = vi.fn();
    render(<Harness busy onClose={onClose} />);
    await userEvent.click(document.querySelector('.custom-modal-overlay'));
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.getByRole('dialog', { name: 'Editor sintético' })).toBeVisible();
    expect(onClose).not.toHaveBeenCalled();
  });
});
