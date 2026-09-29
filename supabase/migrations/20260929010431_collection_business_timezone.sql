-- Date/hour buckets must use the plant's business day, not the worker's UTC day.
-- SET is scoped to each function call; original timestamps, permissions and
-- search_path remain unchanged. The projector inherits the reading's date/hour.
ALTER FUNCTION private.process_collection_batch_v3(text, jsonb)
  SET TimeZone TO 'America/Sao_Paulo';
ALTER FUNCTION private.process_collection_projection_batch_v3(text, jsonb)
  SET TimeZone TO 'America/Sao_Paulo';
