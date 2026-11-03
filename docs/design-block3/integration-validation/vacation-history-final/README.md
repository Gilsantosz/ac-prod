# Escopo fixo de férias — correção após CI

A referência de filtros expunha De/Até em Histórico/Em andamento, embora essas visões usem a consulta fixa existente. A página agora repassa fixedRange e mostra o identificador estático correspondente. Célula, turno e busca de pessoa continuam operantes; a consulta e os fatos históricos não foram alterados.

O arquivo completo PeopleWorkspaceUI.test.jsx passou20/20 em10,88s, serial, incluindo dois casos novos e a abertura dos disclosures reais antes das expectativas existentes. Veja receipt.json e unit20.log para comando, hashes e limites. Nenhum mock, timeout ou expectativa de negócio foi relaxado.

A rodada completa de browser pertence a B; lint/tipos/build finais pertencem ao root. Esta evidência não declara esses gates concluídos nem commit/push/publicação.
