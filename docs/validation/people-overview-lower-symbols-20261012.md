# Pessoas e capacidade — símbolos inferiores e diálogos, 12/10/2026

Complementa o painel visual com a mesma identidade nas seções de base LSM, horas, atalhos, capacidade, colaboradores, vínculos e jornadas. Tabelas reaproveitam `CellLabel` e `ShiftLabel`; abas de referências, botões de cadastro e títulos de diálogos usam o resolver compartilhado `visualIdentity`. Cancelar, salvar e confirmar continuam ações explícitas, com a mesma revisão, autorização e tratamento de falhas existentes.

Corrige também a filtragem da origem LSM: a célula pode vir pelo nome ou UUID, e aliases industriais como Borda/Bordo e Usinagem/Usinagem CNC seguem a função canônica já usada na produção. O filtro não altera a identidade de RH ou o setor selecionado.

Verificação concluída: typecheck, lint e build; 17 arquivos com 124 testes passaram, incluindo sete verificações da origem por nome/UUID/alias e restrição de RH. Os quinze fluxos de navegador passaram na versão compilada, com toda a fronteira HTTP/WebSocket Supabase substituída por dados sintéticos. Nenhuma migração ou mutação real de RH foi aplicada.
