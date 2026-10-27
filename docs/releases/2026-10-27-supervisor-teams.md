# Equipes vinculadas a supervisores

Administradores podem atribuir, transferir ou remover o supervisor de cada colaborador no setor selecionado, em Pessoas → Colaboradores → Vincular supervisor. Supervisores ativos e vinculados ao setor aparecem na seleção. O vínculo é explícito: não se infere responsabilidade pela célula ou pelo turno.

Supervisores consultam somente sua equipe nas páginas de pessoas, férias, calendário, capacidade e nos seletores associados. As consultas preservam também os limites existentes de setor, células e permissões. Colaboradores sem supervisor ficam disponíveis para administração. Administradores continuam vendo todos para gerenciar a distribuição. Os relatórios de produção compartilhados mantêm as permissões próprias do relatório.

O banco filtra os registros antes de entregá-los à aplicação, inclusive as listas de operadores e a origem de ausências. IDs conhecidos não autorizam ler, alterar ou repetir comandos sobre outra equipe. Transferências revogam o vínculo anterior. Importações gerais e alterações de vínculos entre setores ficam sob administração. As decisões de RH, o cadastro e os lançamentos existentes são preservados.

Cada mudança usa revisão otimista, chave de repetição, bloqueio por colaborador/setor e auditoria. O novo vínculo fica em tabela privada com RLS, sem acesso direto para usuários ou acesso anônimo. A RPC pública usa SECURITY INVOKER e delega ao controle privado de autorização. O rollback valida as versões das funções e preserva vínculos e histórico.

Migração aplicada: `20261027012706_people_supervisor_visibility.sql`. Nenhum vínculo inicial foi atribuído automaticamente. Os resumos de integridade de colaboradores e férias permaneceram idênticos após a aplicação; o diagnóstico de segurança continuou com os mesmos quatro avisos anteriores, sem novos avisos.

Validação: 51 testes da aplicação e 237 checagens isoladas de PostgreSQL, incluindo a regressão integral anterior, permissões, tabela privada, ID direto, repetição, transferência, seletores, ausência importada, rollback e reaplicação. Nenhuma câmera ou conta pessoal foi necessária nesses testes.
