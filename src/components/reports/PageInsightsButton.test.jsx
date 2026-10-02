import { expect, it, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import PageInsightsButton from './PageInsightsButton';
afterEach(cleanup);
const item = { id: 'one', title: 'Ideia do recorte', evidence: 'Base sintética', action: 'Conferir registro' };
it('generates only on request, clears on close and regenerates from the current snapshot', () => {
  const generate = vi.fn(() => [item]);
  const { rerender } = render(<PageInsightsButton title="Insights" contextLabel="CS" revision="one" generate={generate} />);
  expect(generate).not.toHaveBeenCalled(); expect(screen.queryByRole('dialog')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Gerar insights' }));
  expect(generate).toHaveBeenCalledTimes(1); expect(screen.getByText(item.title)).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Close' }));
  expect(screen.queryByRole('dialog')).toBeNull();
  generate.mockReturnValue([{ ...item, title: 'Ideia atualizada' }]);
  rerender(<PageInsightsButton title="Insights" contextLabel="CS" revision="one" generate={generate} />);
  expect(generate).toHaveBeenCalledTimes(1);
  fireEvent.click(screen.getByRole('button', { name: 'Gerar insights' }));
  expect(screen.getByText('Ideia atualizada')).toBeTruthy();
  rerender(<PageInsightsButton title="Insights" contextLabel="LSM" revision="two" generate={generate} />);
  expect(screen.queryByRole('dialog')).toBeNull(); expect(generate).toHaveBeenCalledTimes(2);
});
it('does not generate on a disabled button and handles generation failure', () => {
  const generate = vi.fn(() => { throw new Error('synthetic'); });
  const { rerender } = render(<PageInsightsButton title="Insights" contextLabel="CS" generate={generate} disabled />);
  fireEvent.click(screen.getByRole('button', { name: 'Gerar insights' })); expect(generate).not.toHaveBeenCalled();
  rerender(<PageInsightsButton title="Insights" contextLabel="CS" generate={generate} />);
  fireEvent.click(screen.getByRole('button', { name: 'Gerar insights' })); expect(screen.getByRole('alert')).toBeTruthy();
});
