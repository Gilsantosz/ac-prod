import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import PeopleDeleteDialog from './PeopleDeleteDialog';
describe('reversible removal with explicit confirmation', () => {
  it('cancels a planned vacation only after confirmation and keeps a rejected request open', async () => {
    const command=vi.fn().mockRejectedValue(new Error('Revisão desatualizada')),close=vi.fn();
    render(<PeopleDeleteDialog entity="vacation" record={{id:'v',revision:4}} workspace={{command}} onClose={close} />);
    expect(command).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole('button',{name:'Confirmar exclusão'}));
    expect(command).toHaveBeenCalledWith({entity:'vacation',operation:'cancel',expectedRevision:4,payload:{id:'v'}});
    expect(await screen.findByRole('alert')).toHaveTextContent('Revisão desatualizada');expect(close).not.toHaveBeenCalled();
  });
  it('archives the employee without deleting their source identity or employment history', async () => {
    const command=vi.fn().mockResolvedValue({}),close=vi.fn();
    render(<PeopleDeleteDialog entity="employee" record={{id:'p',name:'Pessoa sintética',revision:2}} workspace={{command}} onClose={close} />);
    await userEvent.click(screen.getByRole('button',{name:'Confirmar exclusão'}));
    expect(command).toHaveBeenCalledWith({entity:'employee',operation:'save',expectedRevision:2,payload:{id:'p',active:false}});expect(close).toHaveBeenCalledOnce();
  });
});
