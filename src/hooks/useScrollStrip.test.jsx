import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { useScrollStrip } from './useScrollStrip';

const sizes = { scrollWidth: 900, clientWidth: 300, offsetLeft: 700, offsetWidth: 100 };
function Strip({ active }) {
  const strip = useScrollStrip('[data-on="true"]', active);
  return <div role="tablist" {...strip}>{['a', 'b'].map((name) => <button key={name} data-on={name === active}>{name}</button>)}</div>;
}
afterEach(() => vi.restoreAllMocks());

it('traz a aba aberta para a vista e avisa de que lado ainda há abas', () => {
  for (const [name, value] of Object.entries(sizes)) vi.spyOn(name.startsWith('offset') ? HTMLElement.prototype : Element.prototype, name, 'get').mockReturnValue(value);
  render(<Strip active="b" />);
  const bar = screen.getByRole('tablist');
  expect(bar.scrollLeft).toBe(600);
  expect(bar.dataset.more).toBe('start');
  bar.scrollLeft = 200;
  fireEvent.scroll(bar);
  expect(bar.dataset.more).toBe('start end');
});
