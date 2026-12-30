import { supabase } from '@/lib/supabaseClient';
import { runtimeEnvironment } from '@/lib/runtimeEnvironment';
import { getWorkspaceContext, workspaceError } from '@/lib/sectorWorkspaceRuntime.mjs';
export const telegramStatusLabels = { preview: 'Prévia preparada', queued: 'Pendente', processing: 'Em processamento', sent: 'Aceito pelo Telegram', failed: 'Falha', blocked: 'Bloqueado', uncertain: 'Envio a confirmar', retry_wait: 'Aguardando nova tentativa', skipped: 'Ignorado' };
export const telegramErrorLabels = {
 REPORT_PREVIEW_SCOPE_EMPTY:'A seleção da página não tem turnos ou células em comum com este envio. Ajuste os filtros do Resumo Diário ou escolha outro agendamento.',
 REPORT_PREVIEW_FILTER_INVALID:'Confira os turnos e as células selecionados no Resumo Diário.',
 REPORT_PERIOD_SCOPE_INVALID:'O período da prévia não corresponde ao agendamento atual. Atualize os envios e confira os filtros.',
 REPORT_CONTACT_CONFIRMATION_REQUIRED:'Confirme a exclusão ou restauração do contato.',
 REPORT_CONTACT_DELIVERY_PENDING:'Há uma mensagem a caminho deste contato. Aguarde alguns minutos e tente excluir de novo.',
 REPORT_MANUAL_SOURCE_CHANGED:'O relatório manual mudou durante a consulta. Gere a prévia novamente para conferir os valores.',
 REPORT_MANUAL_SOURCE_UNAVAILABLE:'Não foi possível consultar o relatório manual salvo. Atualize para tentar novamente.',
 REPORT_CHART_TOO_LARGE:'O gráfico comporta até 32 linhas de células e unidades. Divida as células em agendamentos menores.', REPORT_CHART_INVALID:'Não foi possível validar a imagem congelada. Gere uma nova prévia ou revisão.',
 REPORT_PRODUCTIVE_DAY_UNAVAILABLE: 'Ainda não há dia anterior com apontamentos válidos neste setor.',
 REPORT_PHONE_ALREADY_REGISTERED:'Este celular já pertence a outro contato ativo deste setor. Selecione esse contato na lista ou edite-o em Gerenciar contatos.',
 REPORT_PHONE_USED_BY_PROFILE:'Este celular está no cadastro de um usuário do LeoFlow. Selecione esse usuário como destinatário ou remova o celular do cadastro dele em Usuários.',
 REPORT_PHONE_REMOVED_CONTACT:'Este celular pertence a um contato excluído. Cadastre-o como novo contato ou restaure-o na lista de removidos.',
 REPORT_PHONE_INVALID: 'Informe um celular válido com DDD. Para outro país, use + e o código do país.', REPORT_PHONE_REQUIRED: 'Cadastre o celular do destinatário para receber pelo Telegram.', REPORT_EMAIL_INVALID: 'Confira o e-mail do destinatário.', TELEGRAM_RECIPIENT_NOT_READY: 'Há contatos com recebimento pendente. Clique em Concluir destinatários para copiar os convites e liberar quem falta.', REPORT_RECIPIENT_CELL_DENIED: 'Há destinatário sem células autorizadas neste setor ou período. Confira os escopos.', REPORT_RECIPIENTS_EMPTY: 'Selecione ao menos um destinatário ou grupo com membros.', TELEGRAM_GROUP_PROFILE_REQUIRED: 'Este grupo contém um endereço avulso de e-mail. Cadastre o contato por celular para usar Telegram.', REPORT_RECIPIENT_LIMIT: 'Divida a distribuição em grupos de até 50 destinatários.', REPORT_DISTRIBUTION_INCOMPLETE: 'Uma ou mais entregas não foram concluídas. Confira o histórico de cada membro.',
 TELEGRAM_TOKEN_NOT_CONFIGURED: 'Configure o bot para continuar.', TELEGRAM_TOKEN_INVALID: 'O Telegram não reconheceu o token do bot.', TELEGRAM_DESTINATION_NOT_VERIFIED: 'Verifique o grupo com a credencial atual.',
 TELEGRAM_DESTINATION_NOT_READY: 'Verifique o destino, envie o teste e ative o grupo.', TELEGRAM_CAPACITY_NOT_CONFIRMED: 'Um administrador precisa conferir as cotas da organização antes dos envios produtivos.',
 TELEGRAM_PERMISSION_DENIED: 'O bot não tem permissão para publicar neste grupo ou canal.', TELEGRAM_DESTINATION_INVALID: 'Confira o ID do grupo, tópico e a participação do bot.',
 TELEGRAM_RESPONSE_UNKNOWN: 'O resultado externo não foi confirmado. Confira o grupo antes de gerar uma nova revisão.', TELEGRAM_ACCEPTED_PERSISTENCE_UNKNOWN: 'O Telegram aceitou a mensagem, mas o registro não foi confirmado. Confira o grupo.',
 TELEGRAM_RATE_LIMIT: 'O Telegram pediu uma pausa. A próxima tentativa respeitará esse prazo.', REPORT_QUERY_INCOMPLETE: 'Não foi possível confirmar toda a base. A prévia e o envio estão bloqueados.',
 REPORT_NO_SELECTED_LOT: 'Nenhum lote selecionado no relatório de hoje. A mensagem não é enviada.',
 REPORT_NO_ALERTS: 'Nada a apontar neste período. A mensagem não é enviada.', REPORT_LOT_FULL_SCOPE_REQUIRED: 'O andamento dos lotes reúne o setor inteiro: só pode configurar e receber quem tem acesso a todas as células.', REPORT_LOT_REPORT_TOO_LARGE: 'Há peças ou pedidos demais para uma mensagem. Arquive os lotes já encerrados e tente novamente.', REPORT_LOT_SOURCE_INCOMPLETE: 'Não foi possível conferir toda a base de peças e pedidos. Atualize os dados e tente novamente.', REPORT_MESSAGE_TOO_LONG: 'O andamento completo não cabe na mensagem. Use o resumo.',
 REPORT_DAYS_REQUIRED: 'Escolha ao menos um dia da semana.', REPORT_RUN_DATE_REQUIRED: 'Informe a data do envio único.', REPORT_RUN_DATE_PAST: 'A data e o horário do envio único já passaram. Escolha outra data.',
 REPORT_EMPTY: 'Nenhum apontamento válido no período. O envio vazio está desativado.', REPORT_NON_WORKDAY: 'O calendário indica dia sem produção.', REPORT_CELL_DENIED: 'Selecione somente as células autorizadas.',
 REPORT_ACCESS_DENIED: 'Sua conta não tem permissão para esta ação.', REPORT_WORKSPACE_UNASSIGNED: 'O agendamento precisa ser associado ao setor.', REPORT_SHIFT_REQUIRED: 'Selecione um único turno.', REPORT_SHIFT_WINDOW_REQUIRED: 'Informe início e fim do turno.',
 REPORT_PERIOD_NOT_CLOSED: 'O turno selecionado ainda não terminou.', REPORT_CONFIGURATION_INVALID: 'Confira nome, frequência e período.', REPORT_SCHEDULE_PAUSED: 'O agendamento foi pausado.', REPORT_PREVIEW_CONFIRMATION_REQUIRED: 'Confira a prévia antes do envio.',
};
export async function telegramReportAction(body) {
 const captured = getWorkspaceContext();
 if (!captured) throw workspaceError();
 const { data, error } = await supabase.functions.invoke('telegram-reports', { body });
 if (captured.generation !== getWorkspaceContext()?.generation) throw workspaceError();
 let code = data?.error;
 if (error) { try { code = (await error.context?.json())?.error || code; } catch { /* Safe fallback. */ } }
 if (error || data?.success === false) throw Object.assign(new Error(telegramErrorLabels[code] || code || 'Não foi possível concluir a operação.'), { code, result: data });
 return data;
}

// Saves the same contact in another sector the user can access. The function
// still validates the user's access and cells for that sector server-side.
export async function telegramReportActionForSector(sectorId, body) {
 if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(sectorId || '')) throw workspaceError();
 const { data: { session } = {} } = await supabase.auth.getSession();
 if (!session?.access_token) throw new Error('Sua sessão expirou. Entre novamente para continuar.');
 const response = await fetch(`${runtimeEnvironment.supabaseUrl}/functions/v1/telegram-reports`, { method: 'POST',
  headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session.access_token}`, apikey: runtimeEnvironment.supabaseAnonKey, 'x-client-info': `acprod-workspace/1/${sectorId}` },
  body: JSON.stringify(body) });
 let data = {};
 try { data = await response.json(); } catch { /* Safe fallback below. */ }
 if (!response.ok || data?.success === false) throw Object.assign(new Error(telegramErrorLabels[data?.error] || data?.error || 'Não foi possível concluir a operação.'), { code: data?.error, result: data });
 return data;
}
