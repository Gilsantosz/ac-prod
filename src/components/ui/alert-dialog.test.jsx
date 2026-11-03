import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import {
  AlertDialog, AlertDialogTrigger, AlertDialogContent, AlertDialogTitle,
  AlertDialogDescription, AlertDialogCancel, AlertDialogAction,
} from './alert-dialog';
import { Popover, PopoverContent, PopoverTrigger } from './popover';

const overlays = () => document.querySelectorAll('[data-ui-layer="modal"]:not([role])');

function Confirmation({ action, children, title = 'Confirmar exclusão' }) {
  return <AlertDialogContent><AlertDialogTitle>{title}</AlertDialogTitle>
    <AlertDialogDescription>Revise os dados antes de confirmar.</AlertDialogDescription>
    {children}
    <AlertDialogCancel>Cancelar</AlertDialogCancel>
    <AlertDialogAction onClick={action}>Excluir</AlertDialogAction>
  </AlertDialogContent>;
}

afterEach(cleanup);
describe('confirmation outside dismissal', () => {
  it('cancels an uncontrolled confirmation without executing its action', async () => {
    const action = vi.fn(), change = vi.fn();
    render(<AlertDialog defaultOpen onOpenChange={change}><Confirmation action={action} /></AlertDialog>);
    expect(screen.getByRole('alertdialog')).toBeVisible();
    expect(screen.getByRole('button', { name: 'Cancelar' })).toHaveFocus();
    await userEvent.click(overlays()[0]);
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
    expect(change).toHaveBeenCalledWith(false);
    expect(action).not.toHaveBeenCalled();
  });

  it('respects a controlled busy guard until the caller permits cancellation', async () => {
    const action = vi.fn(), change = vi.fn();
    function Controlled({ busy }) {
      const [open, setOpen] = useState(true);
      return <AlertDialog open={open} onOpenChange={value => { change(value); if (!busy) setOpen(value); }}><Confirmation action={action} /></AlertDialog>;
    }
    const view = render(<Controlled busy />);
    await userEvent.click(overlays()[0]);
    expect(change).toHaveBeenCalledWith(false);
    expect(screen.getByRole('alertdialog')).toBeVisible();
    expect(action).not.toHaveBeenCalled();
    view.rerender(<Controlled busy={false} />);
    await userEvent.click(overlays()[0]);
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
  });

  it('does not cancel from inside content or a nested portalled popup', async () => {
    const action = vi.fn(), change = vi.fn();
    render(<AlertDialog defaultOpen onOpenChange={change}><Confirmation action={action}>
      <label>Justificativa<input /></label>
      <Popover><PopoverTrigger>Opções</PopoverTrigger><PopoverContent><label>Detalhe<input /></label></PopoverContent></Popover>
    </Confirmation></AlertDialog>);
    await userEvent.type(screen.getByLabelText('Justificativa'), 'Conferido');
    await userEvent.click(screen.getByRole('button', { name: 'Opções' }));
    await userEvent.type(screen.getByLabelText('Detalhe'), 'Dado');
    expect(change).not.toHaveBeenCalled();
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByLabelText('Detalhe')).not.toBeInTheDocument());
    expect(screen.getByRole('alertdialog')).toBeVisible();
    expect(change).not.toHaveBeenCalled();
    expect(action).not.toHaveBeenCalled();
  });

  it('cancels only the nested confirmation when its own overlay is clicked', async () => {
    const action = vi.fn(), parentChange = vi.fn();
    render(<AlertDialog defaultOpen onOpenChange={parentChange}><Confirmation action={action} title="Confirmação principal">
      <AlertDialog><AlertDialogTrigger>Abrir segunda confirmação</AlertDialogTrigger><Confirmation action={action} title="Confirmação secundária" /></AlertDialog>
    </Confirmation></AlertDialog>);
    await userEvent.click(screen.getByRole('button', { name: 'Abrir segunda confirmação' }));
    expect(screen.getByRole('alertdialog', { name: 'Confirmação secundária' })).toBeVisible();
    await userEvent.click(overlays()[overlays().length - 1]);
    expect(screen.queryByRole('alertdialog', { name: 'Confirmação secundária' })).not.toBeInTheDocument();
    expect(screen.getByRole('alertdialog', { name: 'Confirmação principal' })).toBeVisible();
    expect(parentChange).not.toHaveBeenCalled();
    expect(action).not.toHaveBeenCalled();
  });

  it('preserves Escape cancellation and executes an action only on its explicit button', async () => {
    const action = vi.fn();
    render(<AlertDialog><AlertDialogTrigger>Abrir confirmação</AlertDialogTrigger><Confirmation action={action} /></AlertDialog>);
    await userEvent.click(screen.getByRole('button', { name: 'Abrir confirmação' }));
    await userEvent.keyboard('{Escape}');
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
    expect(action).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole('button', { name: 'Abrir confirmação' }));
    await userEvent.click(screen.getByRole('button', { name: 'Excluir', exact: true }));
    expect(action).toHaveBeenCalledOnce();
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
  });
});
