import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import TvBrandHeading from './TvBrandHeading';
import { LEO_LOGO_URL } from '@/lib/brandAssets';

afterEach(cleanup);

describe('Identidade LEO no modo TV', () => {
  it('usa a imagem institucional sem o nome antigo, preservando setor e célula', () => {
    render(<TvBrandHeading sectorName="LSM" cellName="Embalagem" />);
    expect(screen.getByRole('img', { name: 'Leo Madeiras' })).toHaveAttribute('src', LEO_LOGO_URL);
    expect(screen.getByRole('heading', { name: 'Leo Madeiras — LSM · Embalagem' })).toHaveTextContent('LSM · Embalagem');
    expect(screen.queryByText(/AC\.Prod2/)).toBeNull();
  });
  it('não imprime all e preserva identificação acessível na falha da imagem', () => {
    render(<TvBrandHeading sectorName="Visão geral" />);
    fireEvent.error(screen.getByAltText('Leo Madeiras'));
    expect(screen.getByRole('img', { name: 'Leo Madeiras' })).toHaveTextContent('Leo');
    expect(screen.getByRole('heading', { name: 'Leo Madeiras — Visão geral' })).not.toHaveTextContent('all');
  });
});
