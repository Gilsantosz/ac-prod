import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import TypedAnswer from './TypedAnswer';
import JumpToLatest from './JumpToLatest';
import { typingEffect } from './useTypewriter';
import { useChatFollow } from './useChatFollow';

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { cleanup(); vi.useRealTimers(); typingEffect.enabled = false; });

it('escreve a resposta aos poucos e avisa quando termina', () => {
  typingEffect.enabled = true;
  const done = vi.fn(); const text = 'palavra '.repeat(60).trim();
  render(<TypedAnswer text={text} active onDone={done}>{(shown) => <p data-testid="text">{shown}</p>}</TypedAnswer>);
  act(() => { vi.advanceTimersByTime(60); });
  const partial = screen.getByTestId('text').textContent.length;
  expect(partial).toBeGreaterThan(0); expect(partial).toBeLessThan(text.length); expect(done).not.toHaveBeenCalled();
  act(() => { vi.advanceTimersByTime(5000); });
  expect(screen.getByTestId('text').textContent).toBe(text); expect(done).toHaveBeenCalledTimes(1);
});

function Chat({ messages, loading }) {
  const follow = useChatFollow({ messages, loading });
  return <><div data-testid="log" ref={follow.logRef} onScroll={follow.onScroll}><div ref={follow.endRef} /></div><JumpToLatest away={follow.away} unseen={follow.unseen} loading={loading} onClick={follow.jump} /></>;
}
const size = (log, scrollTop) => { Object.defineProperties(log, { scrollHeight: { configurable: true, value: 1000 }, clientHeight: { configurable: true, value: 300 } }); log.scrollTop = scrollTop; };

it('não puxa a tela de quem subiu; avisa e leva à resposta no botão', () => {
  const question = { role: 'user', content: 'oi' };
  const view = render(<Chat messages={[question]} loading />);
  const log = screen.getByTestId('log'); log.scrollTo = vi.fn();
  size(log, 0); fireEvent.scroll(log);
  expect(screen.getByRole('button', { name: /Copilot trabalhando/ })).toBeTruthy();
  view.rerender(<Chat messages={[question, { role: 'assistant', content: 'ok' }]} loading={false} />);
  expect(log.scrollTo).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: /Nova resposta/ }));
  expect(log.scrollTo).toHaveBeenCalledWith(expect.objectContaining({ top: 1000 }));
  expect(screen.queryByRole('button')).toBeNull();
});

it('enviar uma pergunta sempre leva ao fim', () => {
  const view = render(<Chat messages={[{ role: 'assistant', content: 'a' }]} loading={false} />);
  const log = screen.getByTestId('log'); log.scrollTo = vi.fn();
  size(log, 0); fireEvent.scroll(log);
  view.rerender(<Chat messages={[{ role: 'assistant', content: 'a' }, { role: 'user', content: 'b' }]} loading />);
  expect(log.scrollTo).toHaveBeenCalled();
});
