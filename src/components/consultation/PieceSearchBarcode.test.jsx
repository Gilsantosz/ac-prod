import { render, screen } from '@testing-library/react';
import { expect, it } from 'vitest';
import PieceSearchBarcode from './PieceSearchBarcode';

it('keeps leading zeros and renders black Code 128 bars on white without duplicating the number', () => {
  render(<PieceSearchBarcode value="00001234" />);
  const code = screen.getByRole('img', { name: 'Código de barras da peça: 00001234' });
  expect(code).toHaveClass('bg-white', 'overflow-x-auto');
  const svg = code.querySelector('svg');
  expect(svg).toHaveAttribute('height', '44.00');
  expect(svg.querySelector('rect')).toHaveAttribute('fill', '#ffffff');
  expect(svg.querySelectorAll('rect[fill="#000000"]').length).toBeGreaterThan(10);
  expect(svg.querySelector('text')).toBeNull();
});
it('does not invent a barcode when the physical identifier is missing or unsupported', () => {
  const { rerender } = render(<PieceSearchBarcode value={null} />);
  expect(screen.queryByRole('img')).not.toBeInTheDocument();
  rerender(<PieceSearchBarcode value="Peça inválida" />);
  expect(screen.queryByRole('img')).not.toBeInTheDocument();
});
