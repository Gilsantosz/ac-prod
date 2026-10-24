# Retenção de 12 meses e histórico anual

Os arquivos de importação e backups recebem prazo de 12 meses calendários. O prazo é calculado no servidor; os clientes compartilham o mesmo cálculo, inclusive 29 de fevereiro. Os lotes encerrados recebem 12 meses a partir do encerramento. Arquivos de arquivo recebem 12 meses a partir da verificação. Retenções já cadastradas são ajustadas sem excluir objetos, peças, lançamentos ou evidências.

## Consulta e relatório

“Histórico anual preservado” está disponível no Dashboard e em Relatórios. O painel começa fechado, sem consultas adicionais. Ao abrir, o ano selecionado busca quantidades por mês, célula, unidade e origem, separando relatórios manuais, coleta, CSV e confirmação administrativa. Ele exporta PDF, Excel e CSV usando o mesmo conjunto quantitativo. Células e unidades diferentes não representam peças físicas únicas e não devem ser somadas como tal; medições desconhecidas são indicadas. Não se calcula OEE a partir do CSV.

Um administrador com acesso completo às células do setor pode selecionar **Consolidar ano**. A consolidação é calculada pelo banco e guarda somente as bases quantitativas autorizadas, sem imagens, barcodes, nomes de operadores ou notas individuais. Clientes não enviam números para gravar. A aplicação preserva os resumos em uma tabela privada com RLS e sem acesso direto às roles da API.

A leitura combina a base atual com a parte consolidada de lotes cujo detalhamento já foi arquivado. Antes desse ponto, usa somente a parte atual para evitar duplicidade. Repetir a consolidação mantém os dados de lotes já arquivados. As permissões de setor, célula e lote são revalidadas nas consultas; troca de conta/setor descarta respostas pendentes.

## Proteção do descarte existente

A migração não executa descarte. A rotina existente de purga passa a exigir:
- arquivo verificado, hash e tamanho válidos;
- lote sem retenção especial e encerrado há pelo menos 12 meses (o limite anterior era 90 dias);
- histórico anual consolidado para cada ano produtivo relevante;
- impressões digitais atuais das fontes do lote iguais às usadas na consolidação.

Se a produção, medições ou fontes mudarem, a purga é recusada até reconsolidar. Os resumos anuais permanecem disponíveis mesmo depois da retirada do detalhe. A rotina atual conserva o cabeçalho do lote; o leitor usa essa identidade para autorização.

A consolidação é uma ação administrativa explícita. Não foi criado envio automático de relatórios nem exclusão recorrente de imagens. A retirada de objetos de Storage exige sua própria política e confirmação de arquivo externo recuperável.

## Google Drive

A integração legada consulta backup_files e não representa uma cobertura completa das imagens PCP. O último estado observado da sincronização era erro. A leitura atual de download usa productive-backups; não existe recuperação transparente de um lote completo do Drive.

Portanto, esta entrega não move arquivos ao Drive e não apaga cópias locais. Para consulta histórica transparente, a próxima integração deve cadastrar um manifesto privado por lote (IDs de arquivo, hashes, contagens e versão), conferir upload e leitura de volta, autorizar recuperação por setor/célula/lote e carregar imagens sob demanda. O catálogo e os totais quantitativos continuam no banco. O usuário não deve precisar buscar pastas manualmente nem expor os arquivos publicamente.

## Validação

- node tests/annual-retention/database.mjs: migração nova e rotina de purga real, com fronteiras isoladas de Auth/setor e da projeção externa existente; retenção, autorização, ausência de soma dupla, alteração de fonte, legal hold, 12 meses, preservação dos valores e rollback.
- Testes Vitest dos cálculos calendários, agrupamento anual e interface, incluindo troca de ano, falha de consulta e consolidação.
- Os testes de capacidade do cenário CSV são independentes de homologação Supabase Free. Diminuir de quatro anos para um ano não torna 90 mil peças/mês compatíveis com 1 GB de arquivos.

A migração salva os prazos anteriores em diário privado. O rollback restaura os prazos dos registros que ainda têm o valor aplicado por ela e preserva os dados anuais. Não execute rollback sobre funções que sofreram mudanças posteriores sem verificar o diff.
