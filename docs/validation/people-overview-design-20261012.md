# Pessoas e capacidade — painel visual, 12/10/2026

O painel reúne cabeçalho, ações, seleção de setor e filtros numa primeira visão mais compacta, seguindo a referência fornecida. Seis indicadores do cadastro e seis perguntas operacionais mantêm seus links de evidências e o recorte de origem. Os detalhes, cadastros, importação, exportação e configurações permanecem acessíveis; as ações secundárias ficam em “Mais ações”, com atalho adicional para referências junto das decisões.

Medição de cadastro, estimativa e informações indisponíveis continuam distintas. Um resultado confirmado de zero é exibido como zero. Resultados sem base exibem a pendência e “Aguardando dados” ou “Aguardando validação”, sem valor aparentemente preciso. O detalhe conserva as restrições completas e a revisão da fonte. A busca por nome/matrícula é identificada como pesquisa de cadastros.

Os gráficos apresentam barras horizontais para situações e lotação, e colunas mensais para planejamento e registros confirmados. Botões permitem alternar a equipe para pizza e a série mensal para linha. Contagens, unidades e origens permanecem as mesmas ao alternar. Células produtivas têm links autorizados; áreas apenas de RH permanecem identificadas como cadastro, sem inventar uma célula produtiva.

O resolver compartilhado `visualIdentity.js` preserva os símbolos e cores industriais já usados em Resumo Diário, Células e Operadores. Reconhece variações de nomes sem acentos/maiúsculas e famílias como Corte, Bordo, Embalagem, Usinagem, Administrativo, Almoxarifado e Qualidade. Os temas de pessoas usam categorias estáveis. Um nome desconhecido recebe o símbolo padrão da categoria. A seleção é determinística, sem chamadas externas ou associação aleatória.

O seletor de setor do cabeçalho usa a mesma troca validada do workspace. Filtros de célula recebidos por UUID mostram o nome no campo sem alterar a identidade da origem. Layout por tamanho do contêiner evita presumir que uma janela larga tenha espaço disponível quando o menu lateral está aberto.

## Verificação

- `npm run typecheck` e `npm run lint`: passaram.
- Testes de Pessoas, Resumo Diário, setores e identidade visual: 16 arquivos, 117 testes passaram.
- Build de produção com configuração pública real: passou.
- Aplicação compilada em preview local, com toda a fronteira HTTP/WebSocket Supabase interceptada: 15 fluxos de navegador passaram. Incluem menus, filtro por UUID, gráficos, evidências, atualização de recorte, isolamento LSM/CS, permissões, cadastros e responsividade em desktop/celular.
- Capturas sintéticas privadas: `outputs/people-native-dashboard-desktop.png` e `outputs/people-native-dashboard-mobile.png` na tarefa local; nenhum dado real de RH incluído no Git.

Esta alteração não aplica migrações nem altera registros de pessoas, férias, escalas ou permissões. Reversão: retornar o frontend ao commit anterior, mantendo o banco e os recibos existentes.
