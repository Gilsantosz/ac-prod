-- Migration aplicada em produção (ac-prod) sem arquivo no repositório.
-- Exportada de supabase_migrations.schema_migrations.statements em 2026-11-22.
-- Versão 20261106104049 / nome piece_reference_fidelity_v2_p1_tables. Registro histórico: NÃO reaplicar.

SET LOCAL lock_timeout='3s';
CREATE TABLE private.piece_reference_files_v2 (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), sector_id uuid NOT NULL REFERENCES public.sectors(id),
 batch_id uuid NOT NULL REFERENCES public.promob_import_batches(id) ON DELETE CASCADE,
 relative_path text NOT NULL, original_name text NOT NULL, file_key text NOT NULL, kind text NOT NULL,
 mime text NOT NULL, byte_size bigint NOT NULL CHECK(byte_size BETWEEN 1 AND 20971520),
 sha256 text NOT NULL CHECK(sha256 ~ '^[a-f0-9]{64}$'), revision integer NOT NULL DEFAULT 1,
 bucket_id text NOT NULL DEFAULT 'piece-references', storage_path text NOT NULL,
 legacy_image_id uuid REFERENCES public.pcp_piece_images(id) ON DELETE SET NULL,
 state text NOT NULL DEFAULT 'receiving' CHECK(state IN('receiving','needs_analysis','queued','processing','ready','review_required','ambiguous','unsupported','conflict','failed')),
 parser_version text, analysis jsonb NOT NULL DEFAULT '{}', is_current boolean NOT NULL DEFAULT true,
 accepted_at timestamptz, completed_at timestamptz, attempts integer NOT NULL DEFAULT 0, error text,
 created_by uuid NOT NULL REFERENCES public.profiles(id), created_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(sector_id,batch_id,relative_path,sha256), UNIQUE(bucket_id,storage_path)
);
CREATE INDEX piece_references_scope_v2 ON private.piece_reference_files_v2(sector_id,batch_id,file_key) WHERE is_current;
CREATE INDEX piece_references_queue_v2 ON private.piece_reference_files_v2(accepted_at,id) WHERE state='queued';
CREATE TABLE private.piece_reference_links_v2 (
 file_id uuid NOT NULL REFERENCES private.piece_reference_files_v2(id) ON DELETE CASCADE,
 piece_id uuid NOT NULL REFERENCES public.production_pieces(id) ON DELETE CASCADE,
 method text NOT NULL CHECK(method IN('exact','manual')), linked_by uuid REFERENCES public.profiles(id),
 PRIMARY KEY(file_id,piece_id)
);
CREATE INDEX piece_reference_links_piece_v2 ON private.piece_reference_links_v2(piece_id,file_id);
CREATE TABLE private.piece_technical_profiles_v2 (
 piece_id uuid PRIMARY KEY REFERENCES public.production_pieces(id) ON DELETE CASCADE,
 sector_id uuid NOT NULL REFERENCES public.sectors(id), revision integer NOT NULL DEFAULT 1,
 document jsonb NOT NULL, production_snapshot jsonb NOT NULL, reference_versions jsonb NOT NULL DEFAULT '[]',
 validated_revision integer, validated_by uuid REFERENCES public.profiles(id), validated_at timestamptz,
 updated_by uuid NOT NULL REFERENCES public.profiles(id), updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX piece_technical_scope_v2 ON private.piece_technical_profiles_v2(sector_id,piece_id);
CREATE TABLE private.piece_material_catalog_v2 (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), sector_id uuid NOT NULL REFERENCES public.sectors(id),
 identity_key text NOT NULL, revision integer NOT NULL DEFAULT 1, document jsonb NOT NULL,
 aliases jsonb NOT NULL DEFAULT '[]', updated_by uuid NOT NULL REFERENCES public.profiles(id), updated_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(sector_id,identity_key)
);
ALTER TABLE private.piece_reference_files_v2 ENABLE ROW LEVEL SECURITY;
ALTER TABLE private.piece_reference_links_v2 ENABLE ROW LEVEL SECURITY;
ALTER TABLE private.piece_technical_profiles_v2 ENABLE ROW LEVEL SECURITY;
ALTER TABLE private.piece_material_catalog_v2 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.piece_reference_files_v2,private.piece_reference_links_v2,private.piece_technical_profiles_v2,private.piece_material_catalog_v2 FROM PUBLIC,anon,authenticated;
