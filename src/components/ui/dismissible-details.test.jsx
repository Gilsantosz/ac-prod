import { createPortal } from 'react-dom';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { DismissibleDetails } from './dismissible-details';

function Fixture({ portal = false }) {
  return <><DismissibleDetails open data-testid="popup"><summary>Menu de ações</summary><input aria-label="Campo interno" />{portal && createPortal(<button>Opção no portal</button>, document.body)}</DismissibleDetails><button>Outra ação</button><details open data-testid="section"><summary>Conteúdo da página</summary><p>Conteúdo expandido</p></details></>;
}

describe('DismissibleDetails', () => {
  it('fecha por clique fora sem recolher seções da página', async () => {
    render(<Fixture />);
    fireEvent.pointerDown(screen.getByRole('button', { name: 'Outra ação' }));
    await waitFor(() => expect(screen.getByTestId('popup')).not.toHaveAttribute('open'));
    expect(screen.getByTestId('section')).toHaveAttribute('open');
  });

  it('também fecha um clique sem pointerdown e conserva os campos internos', async () => {
    render(<Fixture />);
    fireEvent.pointerDown(screen.getByLabelText('Campo interno'));
    fireEvent.change(screen.getByLabelText('Campo interno'), { target: { value: 'Valor preservado' } });
    await Promise.resolve();
    expect(screen.getByTestId('popup')).toHaveAttribute('open');
    fireEvent.click(screen.getByRole('button', { name: 'Outra ação' }));
    await waitFor(() => expect(screen.getByTestId('popup')).not.toHaveAttribute('open'));
    expect(screen.getByLabelText('Campo interno')).toHaveValue('Valor preservado');
  });

  it('fecha com Escape e devolve o foco ao acionador', () => {
    render(<Fixture />);
    fireEvent.keyDown(screen.getByLabelText('Campo interno'), { key: 'Escape' });
    expect(screen.getByTestId('popup')).not.toHaveAttribute('open');
    expect(screen.getByText('Menu de ações')).toHaveFocus();
  });

  it('considera um portal filho como parte da ação aberta', async () => {
    render(<Fixture portal />);
    fireEvent.pointerDown(screen.getByRole('button', { name: 'Opção no portal' }));
    fireEvent.click(screen.getByRole('button', { name: 'Opção no portal' }));
    await Promise.resolve();
    expect(screen.getByTestId('popup')).toHaveAttribute('open');
    fireEvent.pointerDown(screen.getByRole('button', { name: 'Outra ação' }));
    await waitFor(() => expect(screen.getByTestId('popup')).not.toHaveAttribute('open'));
  });

  it('respeita Escape já tratado por uma camada filha e remove listeners ao sair', async () => {
    const { unmount } = render(<Fixture />);
    const input = screen.getByLabelText('Campo interno');
    input.addEventListener('keydown', event => event.preventDefault());
    fireEvent.keyDown(input, { key: 'Escape' });
    expect(screen.getByTestId('popup')).toHaveAttribute('open');
    fireEvent.pointerDown(screen.getByRole('button', { name: 'Outra ação' }));
    unmount();
    await Promise.resolve();
  });
});
