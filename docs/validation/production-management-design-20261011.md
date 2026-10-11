# Gestão de produção — células, metas e operadores, 11/10/2026

As páginas `/celulas-metas` e `/operadores` seguem as referências fornecidas pelo usuário: fundo claro, superfícies brancas, títulos escuros, ações azuis, ícones por célula e cores consistentes de turnos. O tema escuro mantém contraste. Dados e totais vêm do setor autorizado; os números das imagens não foram inseridos no banco.

## Comportamento

- Cinco indicadores de células, postos e metas vigentes. Ao consultar outra data, os rótulos passam a indicar a data selecionada.
- Células e postos no mesmo cartão: buscas combinadas, filtro de status, horas por turno, criação, edição, ativação e detalhes de cadastro. Botões e switches têm nomes acessíveis específicos.
- Metas com navegação de data no cabeçalho do editor, aviso de herança e tabela com unidade, capacidade, valor, percentual da capacidade e início da vigência. Uma revisão de unidade não reativa metas antigas de outra unidade.
- Vínculos com cartões por célula, operadores e turnos. O atalho abre diretamente a Gestão de Operadores.
- Operadores com célula/máquina principal, horários, quantidade de vínculos, PIN mascarado, reposição e acesso à edição/histórico. Filtros de célula, turno e status se combinam com a busca. Desativação, reativação, desbloqueio e exclusão ficam no menu de ações; a exclusão mantém a confirmação existente pelo nome.
- Metas mensais continuam disponíveis em uma seção expansível.

## Problema de importação encontrado na validação

O leitor anterior de CSV com `type: 'array'` corrompia textos UTF-8 sem BOM (`1º Turno` virava `1Âº Turno`, `peças` virava `peÃ§as`) e convertia `2026-10-11` em `46306`. O valor era enviado como data, deixando a meta fora da vigência consultada.

O novo leitor decodifica CSV como UTF-8, com fallback Windows-1252, e preserva texto durante a análise. Datas numéricas de XLS/XLSX são convertidas respeitando a época 1900/1904. Datas inválidas são rejeitadas antes de gravar. Limites de arquivo e dimensões da planilha permanecem aplicados.

Referências primárias da biblioteca: [opções de leitura](https://docs.sheetjs.com/docs/api/parse-options/) e [representação de células e datas](https://docs.sheetjs.com/docs/csf/cell/). A reprodução usou a versão instalada no projeto e um CSV sintético em português.

## Validação

- 32 testes direcionados de metas, unidades, vínculos e importação, incluindo UTF-8, Windows-1252, XLSX, época 1904 e rejeição de datas impossíveis.
- Suite ampla: 1.321 testes passaram inicialmente; 13 excederam o limite de cinco segundos durante concorrência local. Os sete arquivos envolvidos foram reexecutados com um worker, sem ampliar o timeout: todos os 32 testes desses arquivos passaram. As falhas não foram ignoradas nem houve alteração nesses testes para obter aprovação.
- Onze cenários de navegador aprovados usam somente usuários e dados sintéticos, com interceptação de todas as requisições HTTP Supabase: cadastro/edição de célula/posto, switches, filtros combinados, vigência/unidade, duplicação, importação, operadores/histórico e troca de setor. Verificação visual em 390 e 1.586 pixels, com a tabela rolando dentro da própria região.
- Lint, tipos, build, auditoria estática do rollout, verificação de segredos e auditoria de dependências sem vulnerabilidades aprovados.
- 18 verificações de equivalência de lotes e 33 verificações de ciclo/isolamento de alertas aprovadas em PostgreSQL isolado. Sete gates públicos de release consultados sem alteração de dados produtivos.

Não há migração, alteração de credenciais, regras de autorização, agendamentos, envios ou dados produtivos nesta entrega. Reversão: reverter o commit da interface e republicar o pacote anterior.
