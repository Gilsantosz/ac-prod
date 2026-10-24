import {cleanup,render,screen} from '@testing-library/react';
import {afterEach,it,expect} from 'vitest';
import UploadProgress from './UploadProgress';
afterEach(cleanup);
it('shows confirmed progress and keeps unknown totals indeterminate',()=>{
  const {rerender}=render(<UploadProgress title="Enviando imagens" completed={2} total={8} />);
  expect(screen.getByRole('progressbar')).toHaveAttribute('aria-valuenow','25');
  expect(screen.getByRole('status')).toHaveTextContent('Enviando imagens');
  rerender(<UploadProgress title="Analisando arquivo" />);
  expect(screen.getByRole('progressbar')).not.toHaveAttribute('aria-valuenow');
  expect(screen.queryByText('100%')).not.toBeInTheDocument();
});
