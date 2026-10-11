/** Persist useful generation errors without leaking query data or credentials. */
export function emailReportGenerationFailure(error) {
  const code = error?.message;
  if (code === 'REPORT_RECIPIENT_CELL_DENIED') return {
    status: 'blocked', delivery_state: 'failed',
    error_message: 'REPORT_RECIPIENT_CELL_DENIED: O destinatário não tem acesso às células deste relatório.',
  };
  return {
    status: 'failed', delivery_state: 'failed',
    error_message: code === 'REPORT_QUERY_INCOMPLETE'
      ? 'REPORT_QUERY_INCOMPLETE: Não foi possível consultar todos os dados do relatório. O e-mail não foi enviado.'
      : 'REPORT_GENERATION_FAILED: Não foi possível gerar o relatório. O e-mail não foi enviado.',
  };
}
