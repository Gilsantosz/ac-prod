# Carregamento de Integridade e Acompanhamento de Lotes

O perfil Embalagem recebia `57014: canceling statement due to statement timeout`
ao abrir o lote 15587 na Integridade. A mesma consulta é usada por Acompanhamento.
A reprodução sob `authenticated`, identidade real, setor LSM e limite de 8 s
confirmou o cancelamento em 7.998 ms.

O plano do cálculo de lotes autorizados mostrava a barreira de setor avaliando
11.062 itens antes do JOIN com as células permitidas. Essa autorização é
reutilizada pelas leituras de peças e previsões, multiplicando o custo.

A migração `20261016022741_readable_lot_scope_index_binding.sql` acrescenta
o filtro explícito `item.current_cell=ANY($1::text[])`, redundante com o JOIN
que já exige a mesma igualdade.
O PostgreSQL pode aplicar o índice de célula antes de avaliar a barreira. A
restrição é redundante: não muda as células autorizadas nem qualquer rota de
acesso. Os seis caminhos legados de autorização continuam presentes.

O corpo real foi preservado como fixture. Migração e rollback possuem guarda
do hash, metadados, proprietário e dos validadores da leitura pontual. Somente
o fingerprint dessa função no contrato de status é atualizado; envelope,
demais fingerprints e contrato de detalhes ficam intactos. Nenhum índice novo,
política RLS, ACL, perfil ou registro industrial foi necessário.

Na produção, os conjuntos ordenados de lotes antes/depois foram idênticos nas
quatro combinações de perfil ativo/setor autorizado, inclusive o setor vazio.
Os hashes dos perfis e políticas públicas também ficaram iguais. Ambos os
validadores de leitura pontual continuaram verdadeiros; as leituras de status
e detalhe foram verificadas com a identidade real em 44 ms e 26 ms.

Após a aplicação, o detalhe base do lote 15587 respondeu em 831 e 873 ms,
retornando 27 pedidos e 2.115 peças autorizadas. O lote 15855 respondeu em 783 ms
com o recorte permitido ao perfil. Os RPCs de métricas associados responderam
em 418–772 ms. São tempos SQL observados, sem rede ou renderização, e não uma
homologação de capacidade ou promessa de latência universal.

Validação: 29 verificações PostgreSQL isoladas usando a função real, igualdade
de autoridade, entradas nulas/literais, setores, acesso global, rollback exato,
idempotência e rejeição de drift; 79 testes de serviço, página, rotas e células.
A página real de Integridade carregou o lote 15587 e seus pedidos sem erro no
navegador, usando a sessão administrativa disponível. A prova do perfil
Embalagem foi feita separadamente no banco, sem acesso à senha.

Não houve mudança de plano/compute/cotas ou retomada de ensaios de carga.

A conferência do Acompanhamento identificou também uma corrida de seleção:
a tela podia restaurar o lote anterior ao sincronizar o estado local com a URL
enquanto o novo vínculo ainda carregava. A seleção de Integridade e
Acompanhamento agora deriva do vínculo validado da URL. O resultado antigo
não é usado como fonte para reescrever a escolha nova, e erros de validação
impedem o carregamento do detalhe.

Quatro testes de interação adicionais renderizam as duas páginas reais,
atrasam a validação do novo lote e conferem o resultado e a URL finais. O caso
de Acompanhamento falha no código anterior e passa com a correção. Links sem
autorização não iniciam leitura de detalhes.
