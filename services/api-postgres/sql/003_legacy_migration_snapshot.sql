-- Staging only: preserves the legacy records without changing the production source.
-- This is not a replacement for normalized business tables or a runtime adapter.
CREATE TABLE mega_api.migration_runs (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 source_project text NOT NULL,
 source_binding text NOT NULL,
 captured_at timestamptz NOT NULL,
 imported_at timestamptz NOT NULL DEFAULT now(),
 digest text UNIQUE NOT NULL CHECK(digest ~ '^[0-9a-f]{64}$'),
 manifest jsonb NOT NULL CHECK(jsonb_typeof(manifest)='object'),
 state text NOT NULL DEFAULT 'staged' CHECK(state IN ('staged','verified'))
);
CREATE TABLE mega_api.legacy_records (
 run_id uuid NOT NULL REFERENCES mega_api.migration_runs(id),
 table_name text NOT NULL,
 ordinal integer NOT NULL CHECK(ordinal>=0),
 data jsonb NOT NULL CHECK(jsonb_typeof(data)='object'),
 PRIMARY KEY(run_id,table_name,ordinal)
);
ALTER TABLE mega_api.migration_runs ENABLE ROW LEVEL SECURITY;
ALTER TABLE mega_api.legacy_records ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON mega_api.migration_runs,mega_api.legacy_records FROM PUBLIC;
-- No policies or API grants: only the migration owner reads or writes the snapshot.
