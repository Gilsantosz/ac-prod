# Menus em portal — correção de clique real

O menu absoluto da linha de férias e os metadados de ausência eram recortados pelos ancestrais com overflow. As ações de férias agora usam DropdownMenu com portal existente; os metadados usam Popover com portal. O gerador foi revisado e seus disclosures permanecem em fluxo. Nenhum overflow geral foi liberado.

Os quatro corpos de handlers de férias são byte a byte iguais aos do head d7d1ad6; apenas o adaptador de evento muda de onClick para onSelect do componente existente. Permissões, revisão, dados e conteúdo dos metadados permanecem iguais. O arquivo handler-parity.json registra essa comparação.

Validação: Workspace21 + Absences4 = 25/25 PASS (14,36s); dois E2E de desktop 1440 claro / mobile 390 escuro PASS (18,4s), com cliques normais, geometria no viewport, conteúdo fora dos panels recortados, zero writes e zero pageerrors. As seis capturas são reais e não alteradas. Descobertas de ARIA e otimização inicial do Vite estão preservadas nos logs; nenhum timeout ou assert de negócio foi relaxado.

Fonte congelada e CPU/4203 entregues a B; browser completo e lint/tipos/build finais pertencem à coordenação. Sem commit/push/publicação desta unidade.
