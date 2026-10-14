CREATE TYPE private.collection_ingress_input_v4 AS (
 ordinal integer,
 client_event_id text,
 raw_value text,
 normalized_value text,
 reader_type text,
 captured_at_client timestamptz,
 device_sequence bigint,
 quantity integer,
 safe_payload jsonb,
 error_code text,
 receipt_id uuid,
 inserted boolean,
 is_batch_duplicate boolean,
 queue_message_id bigint
);
CREATE TYPE private.collection_ingress_bundle_v4 AS (response jsonb,input_state private.collection_ingress_input_v4[]);
REVOKE ALL ON TYPE private.collection_ingress_input_v4,private.collection_ingress_bundle_v4 FROM PUBLIC,anon,authenticated,service_role;
