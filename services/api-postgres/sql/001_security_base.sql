-- New namespace only; never replaces the site's D1/SQLite database.
CREATE SCHEMA mega_api;
REVOKE ALL ON SCHEMA mega_api FROM PUBLIC;
CREATE TABLE mega_api.tenants (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), name text NOT NULL);
CREATE TABLE mega_api.app_users (id uuid PRIMARY KEY DEFAULT gen_random_uuid(),auth_subject text UNIQUE NOT NULL,disabled boolean NOT NULL DEFAULT false);
CREATE TABLE mega_api.memberships (
 tenant_id uuid NOT NULL REFERENCES mega_api.tenants(id),user_id uuid NOT NULL REFERENCES mega_api.app_users(id),
 role text NOT NULL CHECK(role IN ('admin','engineer')),PRIMARY KEY(tenant_id,user_id)
);
CREATE INDEX memberships_user_idx ON mega_api.memberships(user_id);
CREATE TABLE mega_api.clients (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),tenant_id uuid NOT NULL REFERENCES mega_api.tenants(id),name text NOT NULL CHECK(char_length(name) BETWEEN 2 AND 160),
 version integer NOT NULL DEFAULT 1 CHECK(version>0),updated_at timestamptz NOT NULL DEFAULT now(),deleted_at timestamptz,UNIQUE(id,tenant_id)
);
CREATE INDEX clients_tenant_idx ON mega_api.clients(tenant_id,name) WHERE deleted_at IS NULL;
CREATE TABLE mega_api.client_assignments (client_id uuid NOT NULL REFERENCES mega_api.clients(id),user_id uuid NOT NULL REFERENCES mega_api.app_users(id),PRIMARY KEY(client_id,user_id));
CREATE TABLE mega_api.engineering_requests (
 id uuid PRIMARY KEY,tenant_id uuid NOT NULL,client_id uuid NOT NULL,kind text NOT NULL CHECK(kind IN ('engineering','remeasurement')),
 title text NOT NULL CHECK(char_length(title) BETWEEN 2 AND 160),description text NOT NULL CHECK(char_length(description) BETWEEN 1 AND 6000),
 created_by uuid NOT NULL REFERENCES mega_api.app_users(id),created_at timestamptz NOT NULL DEFAULT now(),
 FOREIGN KEY(client_id,tenant_id) REFERENCES mega_api.clients(id,tenant_id),UNIQUE(id,tenant_id)
);
CREATE INDEX engineering_requests_client_idx ON mega_api.engineering_requests(tenant_id,client_id,created_at DESC);
CREATE TABLE mega_api.engineering_files (
 id uuid PRIMARY KEY,request_id uuid NOT NULL,tenant_id uuid NOT NULL,stored_name text UNIQUE NOT NULL,original_name text NOT NULL,
 mime text NOT NULL CHECK(mime IN ('application/pdf','image/jpeg','image/png')),size_bytes integer NOT NULL CHECK(size_bytes>0 AND size_bytes<=10485760),
 FOREIGN KEY(request_id,tenant_id) REFERENCES mega_api.engineering_requests(id,tenant_id)
);
CREATE INDEX engineering_files_request_idx ON mega_api.engineering_files(request_id,tenant_id);
CREATE TABLE mega_api.activity_logs (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),tenant_id uuid NOT NULL REFERENCES mega_api.tenants(id),actor_id uuid NOT NULL REFERENCES mega_api.app_users(id),
 action text NOT NULL,entity_id uuid NOT NULL,created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX activity_logs_tenant_date_idx ON mega_api.activity_logs(tenant_id,created_at DESC);
CREATE TABLE mega_api.payment_events (
 provider text NOT NULL,event_id text NOT NULL,event_type text NOT NULL,object_id text NOT NULL,live_mode boolean NOT NULL,
 received_at timestamptz NOT NULL DEFAULT now(),status text NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','processed','failed')),
 PRIMARY KEY(provider,event_id)
);
CREATE INDEX payment_events_pending_idx ON mega_api.payment_events(received_at) WHERE status='pending';
CREATE TABLE mega_api.rate_limits (key text PRIMARY KEY,window_start timestamptz NOT NULL,attempts integer NOT NULL CHECK(attempts>0));
