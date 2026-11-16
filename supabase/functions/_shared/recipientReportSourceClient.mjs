const sources = new Set(['production_entries', 'production_daily_goals', 'workday_calendar', 'cells', 'production_lots', 'collection_stage_facts']);
const failure = () => { throw new Error('REPORT_SOURCE_QUERY_INVALID'); };

/** Narrow query adapter for the existing canonical renderer. No raw SQL,
 * relation names outside the allowlist, or caller-chosen projections reach SQL.
 */
export function recipientReportSourceClient(client, { actor, sector, selection, cells }) {
  return {
    rpc: (...args) => client.rpc(...args),
    from(source) {
      if (!sources.has(source)) failure();
      const query = {}; let signal;
      const chain = {
        select() { return chain; },
        gte(field, value) { if (field !== 'date') failure(); query.from = value; return chain; },
        lte(field, value) { if (field !== 'date') failure(); query.to = value; return chain; },
        order(field, options) {
          if (!['id', 'created_at', 'date', 'updated_at', 'lot_code', 'reading_id'].includes(field) || options?.ascending === false) failure();
          return chain;
        },
        in(field, values) {
          if (field === 'lot_id' && source === 'collection_stage_facts') query.lotIds = values;
          else if (!['current_cell', 'cell_name'].includes(field) || !Array.isArray(values) || values.length !== cells.length || values.some(value => !cells.includes(value))) failure();
          return chain;
        },
        not(field, op, value) { if (source !== 'production_lots' || field !== 'status' || op !== 'in' || value !== '(cancelled,canceled,shipped,completed)') failure(); return chain; },
        eq(field, value) { if (source !== 'collection_stage_facts' || field !== 'status' || value !== 'approved') failure(); return chain; },
        range(from, to) {
          if (!Number.isInteger(from) || !Number.isInteger(to) || from < 0 || to < from || to - from >= 1000) failure();
          query.offset = from; query.limit = to - from + 1; return chain;
        },
        abortSignal(value) { signal = value; return chain; },
        async then(resolve, reject) {
          try {
            let operation = client.rpc('report_recipient_source_rows_v1', { p_actor: actor, p_sector: sector, p_profile: selection.profileId || null,
              p_contact: selection.contactId || null, p_cells: cells, p_source: source, p_query: query });
            if (signal) operation = operation.abortSignal(signal);
            const result = await operation;
            if (result.error) {
              // Codes only: retain diagnostics without source rows, names or phones.
              const code = typeof result.error.code === 'string' && /^[A-Z0-9]{3,8}$/.test(result.error.code) ? result.error.code : 'UNKNOWN';
              const message = typeof result.error.message === 'string' && /^[A-Z][A-Z0-9_]{2,80}$/.test(result.error.message) ? result.error.message : 'REPORT_QUERY_INCOMPLETE';
              console.error(JSON.stringify({ event: 'recipient_report_source_failed', source, code, error: message }));
              return resolve({ data: null, error: { message, code }, count: null });
            }
            if (!Array.isArray(result.data?.rows)) return resolve({ data: null, error: { message: 'REPORT_QUERY_INCOMPLETE' }, count: null });
            return resolve({ data: result.data.rows, error: null, count: result.data.count });
          } catch (error) { return reject(error); }
        },
      };
      return chain;
    },
  };
}
