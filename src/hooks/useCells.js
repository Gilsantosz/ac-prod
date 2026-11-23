import { useQuery } from '@tanstack/react-query';
import { useMemo } from 'react';
import { getCells } from '@/lib/cellsGoalsService';
import { useAuth } from '@/lib/AuthContext';
import { getOperatorAllowedCells } from '@/lib/operatorCellRules';
import { getWorkspaceContext } from '@/lib/sectorWorkspaceRuntime.mjs';

const HOURS_KEY = {
  '1º Turno': 'hoursShift1',
  '2º Turno': 'hoursShift2',
  '3º Turno': 'hoursShift3',
};

// Hook central de células cadastradas. Usado por formulários e painéis
// para que todo o sistema reflita o cadastro de células e horas por turno.
export function useCells({ reuseFresh = false } = {}) {
  const { user } = useAuth();
  const context = getWorkspaceContext();
  const {
    data: cells = [],
    isLoading,
    isFetched,
    error,
    refetch,
  } = useQuery({
    queryKey: ['cells', user?.id, user?.permission_version],
    queryFn: getCells,
    initialData: [],
    initialDataUpdatedAt: 0,
    enabled: Boolean(user?.id),
    refetchOnMount: reuseFresh ? true : 'always',
    ...(reuseFresh && { staleTime: 60_000 }),
    refetchOnReconnect: true,
  });

  const scopedCells = useMemo(() => {
    const allowed = getOperatorAllowedCells({ user, allCells: cells });
    if (!context) return allowed;
    const names = new Set(
      context.cells.map((c) => String(c.name).trim().toLowerCase()),
    );
    const ids = new Set(context.cells.map((c) => c.id));
    return allowed.filter(
      (c) => ids.has(c.id) || names.has(String(c.name).trim().toLowerCase()),
    );
  }, [cells, user, context]);

  const activeCells = useMemo(
    () => scopedCells.filter((c) => c.active !== false),
    [scopedCells],
  );

  // Retorna as horas trabalhadas de uma célula em um turno
  const getShiftHours = (cellName, shift) => {
    const cell = scopedCells.find((c) => c.name === cellName);
    if (!cell) return null;
    return cell[HOURS_KEY[shift]] ?? 8;
  };

  // Retorna o cadastro completo de uma célula pelo nome
  const getCell = (cellName) =>
    scopedCells.find((c) => c.name === cellName) || null;

  return {
    cells: scopedCells,
    activeCells,
    getShiftHours,
    getCell,
    isLoading,
    isFetched,
    error,
    refetch,
  };
}

export { HOURS_KEY };
