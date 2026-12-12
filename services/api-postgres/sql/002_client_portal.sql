-- Apply after 001_security_base.sql, using the migration runner transaction.
ALTER TABLE mega_api.clients
 ADD COLUMN terrain_description text NOT NULL DEFAULT ''
   CHECK (char_length(terrain_description) <= 4000),
 ADD COLUMN construction_progress smallint
   CHECK (construction_progress BETWEEN 0 AND 100);
-- NULL means not measured yet; it must not be displayed as 0%.
CREATE TABLE mega_api.client_documents (
 id uuid PRIMARY KEY,
 tenant_id uuid NOT NULL,
 client_id uuid NOT NULL,
 category text NOT NULL CHECK(category IN ('personal','contract','issued')),
 object_key text UNIQUE NOT NULL,
 original_name text NOT NULL,
 mime text NOT NULL CHECK(mime IN ('application/pdf','image/jpeg','image/png')),
 size_bytes integer NOT NULL CHECK(size_bytes BETWEEN 1 AND 10485760),
 state text NOT NULL DEFAULT 'pending' CHECK(state IN ('pending','ready')),
 created_by uuid NOT NULL REFERENCES mega_api.app_users(id),
 created_at timestamptz NOT NULL DEFAULT now(),
 FOREIGN KEY(client_id,tenant_id) REFERENCES mega_api.clients(id,tenant_id)
);
CREATE INDEX client_documents_list_idx
 ON mega_api.client_documents(tenant_id,client_id,category,created_at DESC,id DESC)
 WHERE state='ready';
REVOKE ALL ON mega_api.client_documents FROM PUBLIC;
