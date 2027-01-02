import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { BrowserRouter, Link, useLocation } from 'react-router-dom';
import HistoryArrows from './HistoryArrows';

function Page() {
  return <><HistoryArrows /><h1>{useLocation().pathname}</h1><Link to="/b">B</Link><Link to="/c">C</Link></>;
}
const back = () => screen.getByRole('button', { name: 'Ir para a tela anterior' });
const forward = () => screen.getByRole('button', { name: 'Ir para a tela seguinte' });

describe('setas de voltar e avançar', () => {
  beforeEach(() => { sessionStorage.clear(); window.history.replaceState(null, '', '/a'); });
  afterEach(cleanup);

  it('percorre as telas visitadas nos dois sentidos', async () => {
    render(<BrowserRouter><Page /></BrowserRouter>);
    expect(back()).toBeDisabled(); expect(forward()).toBeDisabled();
    fireEvent.click(screen.getByRole('link', { name: 'B' }));
    fireEvent.click(screen.getByRole('link', { name: 'C' }));
    expect(back()).toBeEnabled(); expect(forward()).toBeDisabled();
    fireEvent.click(back());
    expect(await screen.findByRole('heading', { name: '/b' })).toBeInTheDocument();
    expect(forward()).toBeEnabled();
    fireEvent.click(forward());
    expect(await screen.findByRole('heading', { name: '/c' })).toBeInTheDocument();
    expect(forward()).toBeDisabled();
  });
});
