import { createContext, useContext } from 'react';

// Contexto do setor ativo, separado do provedor para que telas leves possam
// lê-lo sem carregar a coleta, o cache e o cliente de banco do provedor.
export const SectorWorkspaceContext = createContext(null);
export const useSectorWorkspace = () => useContext(SectorWorkspaceContext);
