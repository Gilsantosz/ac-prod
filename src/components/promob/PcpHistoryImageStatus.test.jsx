import { afterEach, it, expect } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import PcpHistoryImageStatus from './PcpHistoryImageStatus';
afterEach(cleanup);
const summary={referenced_images:1459,matched_images:1459,saved_images:1459,missing_images:0,pieces_with_images:2549};
it('shows complete image coverage independently of the CSV status',()=>{
  render(<PcpHistoryImageStatus summary={summary}/>);
  expect(screen.getByText('Completo')).toBeInTheDocument();
  expect(screen.getByText('1.459 / 1.459 vinculadas')).toBeInTheDocument();
  expect(screen.getByText(/0 pendente.*2.549 peça/)).toBeInTheDocument();
});
it('distinguishes partial uploads and unmatched files from full coverage',()=>{
  render(<PcpHistoryImageStatus summary={{...summary,matched_images:300,saved_images:301,missing_images:1159}}/>);
  expect(screen.getByText('Parcial')).toBeInTheDocument();
  expect(screen.getByText('300 / 1.459 vinculadas')).toBeInTheDocument();
  expect(screen.getByText('1 arquivo(s) sem referência')).toBeInTheDocument();
});
it('does not render a successful zero when loading or on failure',()=>{
  const {rerender}=render(<PcpHistoryImageStatus loading/>);
  expect(screen.getByText('Consultando imagens…')).toBeInTheDocument();
  rerender(<PcpHistoryImageStatus failed summary={summary}/>);
  expect(screen.getByText('Imagens indisponíveis')).toBeInTheDocument();
  expect(screen.queryByText('Completo')).not.toBeInTheDocument();
});
