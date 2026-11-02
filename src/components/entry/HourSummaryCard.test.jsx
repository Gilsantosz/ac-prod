import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import HourSummaryCard, { calculateHourEfficiency } from './HourSummaryCard';

afterEach(cleanup);
describe('confirmed hour efficiency', () => {
  it.each([
    [0, 100, 0, null],
    [120, 0, 1, null],
    [120, null, 1, null],
    [null, 100, 1, null],
    [120, NaN, 1, null],
    [0, 100, 1, 0],
    [120, 100, 2, 120],
  ])('uses production %s, target %s and %s confirmed records', (produced, target, entries, expected) => {
    expect(calculateHourEfficiency(produced, target, entries)).toBe(expected);
  });
  it('does not present an empty hour as 100 percent even when a stale value is supplied', () => {
    render(<HourSummaryCard produced={0} target={100} entriesCount={0} efficiency={100} />);
    expect(screen.getByText('Sem base', { exact: true })).toBeVisible();
    expect(screen.queryByText('100%', { exact: true })).not.toBeInTheDocument();
  });
  it.each([[0, '0%'], [120, '120%']])('keeps a real measured production of %s distinguishable from no base', (produced, expected) => {
    render(<HourSummaryCard produced={produced} target={100} entriesCount={1} efficiency={calculateHourEfficiency(produced, 100, 1)} />);
    expect(screen.getByText(expected, { exact: true })).toBeVisible();
    expect(screen.queryByText('Sem base', { exact: true })).not.toBeInTheDocument();
  });
});
