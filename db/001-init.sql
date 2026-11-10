CREATE TABLE IF NOT EXISTS schema_migrations (version text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE tenants (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), name text NOT NULL,
 settings jsonb NOT NULL DEFAULT '{}'::jsonb, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE users (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL REFERENCES tenants(id),
 email text NOT NULL UNIQUE, name text NOT NULL, password_hash text NOT NULL,
 role text NOT NULL DEFAULT 'owner' CHECK (role IN ('owner','editor')),
 created_at timestamptz NOT NULL DEFAULT now(), UNIQUE(id,tenant_id)
);
CREATE TABLE sessions (
 digest text PRIMARY KEY, user_id uuid NOT NULL, tenant_id uuid NOT NULL REFERENCES tenants(id),
 csrf_digest text NOT NULL, expires_at timestamptz NOT NULL, created_at timestamptz NOT NULL DEFAULT now(),
 FOREIGN KEY(user_id,tenant_id) REFERENCES users(id,tenant_id) ON DELETE CASCADE
);
CREATE INDEX sessions_expiry ON sessions(expires_at);
CREATE TABLE integrations (
 tenant_id uuid NOT NULL REFERENCES tenants(id), provider text NOT NULL,
 encrypted_secret text NOT NULL, updated_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(tenant_id,provider)
);
CREATE TABLE accounts (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL REFERENCES tenants(id),
 network text NOT NULL CHECK(network IN ('instagram','facebook')), remote_id text NOT NULL,
 name text NOT NULL, encrypted_token text NOT NULL, enabled boolean NOT NULL DEFAULT false,
 next_publish_at timestamptz, last_published_at timestamptz, slot_owner uuid,
 created_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(tenant_id,network,remote_id), UNIQUE(id,tenant_id)
);
CREATE TABLE sources (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL REFERENCES tenants(id),
 platform text NOT NULL CHECK(platform IN ('instagram','facebook','tiktok','youtube')),
 handle text NOT NULL, name text NOT NULL, url text NOT NULL, enabled boolean NOT NULL DEFAULT true, archived boolean NOT NULL DEFAULT false,
 collect_count integer NOT NULL DEFAULT 10 CHECK(collect_count BETWEEN 1 AND 50),
 snapshot_id text, snapshot_status text, snapshot_started_at timestamptz,
 last_sync_at timestamptz, next_sync_at timestamptz NOT NULL DEFAULT now(),
 last_error text, collected integer NOT NULL DEFAULT 0, created_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(tenant_id,platform,url), UNIQUE(id,tenant_id)
);
CREATE TABLE videos (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL REFERENCES tenants(id), source_id uuid,
 platform text NOT NULL CHECK(platform IN ('instagram','facebook','tiktok','youtube')),
 external_id text NOT NULL, source_url text NOT NULL, author text NOT NULL DEFAULT '',
 title text NOT NULL DEFAULT 'Novo vídeo', original_caption text NOT NULL DEFAULT '', caption text NOT NULL DEFAULT '',
 stage text NOT NULL DEFAULT 'queued' CHECK(stage IN ('queued','downloading','captioning','processing','uploading','review','ready','scheduled','publishing','published','partial','failed','unknown','cancelled')),
 metadata jsonb NOT NULL DEFAULT '{}'::jsonb, media_version integer NOT NULL DEFAULT 1, caption_version integer NOT NULL DEFAULT 0, processed_version integer NOT NULL DEFAULT 0,
 duration double precision NOT NULL DEFAULT 0, size_bytes bigint NOT NULL DEFAULT 0,
 original_path text, processed_path text, thumbnail_path text, processed_url text, object_key text,
 created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
 scheduled_at timestamptz, published_at timestamptz, last_error text, deleted_at timestamptz,
 UNIQUE(tenant_id,platform,external_id), UNIQUE(id,tenant_id),
 FOREIGN KEY(source_id,tenant_id) REFERENCES sources(id,tenant_id)
);
CREATE INDEX videos_tenant_stage ON videos(tenant_id,stage,created_at DESC) WHERE deleted_at IS NULL;
CREATE TABLE publications (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL REFERENCES tenants(id),
 video_id uuid NOT NULL, account_id uuid NOT NULL, automatic boolean NOT NULL DEFAULT false,
 status text NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','creating','processing','ready','publishing','published','unknown','failed','cancelled')),
 container_id text, external_id text, permalink text, last_error text, generation integer NOT NULL DEFAULT 1,
 publish_started_at timestamptz, published_at timestamptz, created_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(video_id,account_id), UNIQUE(id,tenant_id),
 FOREIGN KEY(video_id,tenant_id) REFERENCES videos(id,tenant_id),
 FOREIGN KEY(account_id,tenant_id) REFERENCES accounts(id,tenant_id)
);
CREATE TABLE pipeline_jobs (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL REFERENCES tenants(id),
 video_id uuid, source_id uuid, kind text NOT NULL,
 lane text NOT NULL CHECK(lane IN ('discovery','io','cpu','publish')),
 dedupe_key text NOT NULL, payload jsonb NOT NULL DEFAULT '{}'::jsonb,
 state text NOT NULL DEFAULT 'available' CHECK(state IN ('available','running','succeeded','dead','cancelled')),
 attempts integer NOT NULL DEFAULT 0, max_attempts integer NOT NULL DEFAULT 12,
 run_after timestamptz NOT NULL DEFAULT now(), lease_until timestamptz, lease_token uuid,
 started_at timestamptz, finished_at timestamptz, last_error text,
 created_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(tenant_id,dedupe_key),
 FOREIGN KEY(video_id,tenant_id) REFERENCES videos(id,tenant_id),
 FOREIGN KEY(source_id,tenant_id) REFERENCES sources(id,tenant_id)
);
CREATE INDEX jobs_claim ON pipeline_jobs(lane,run_after,created_at) WHERE state='available';
CREATE INDEX jobs_lease ON pipeline_jobs(lease_until) WHERE state='running';
CREATE INDEX jobs_tenant_fairness ON pipeline_jobs(tenant_id,lane,started_at DESC);
CREATE TABLE events (
 id bigserial PRIMARY KEY, tenant_id uuid NOT NULL REFERENCES tenants(id),
 type text NOT NULL, entity_id uuid, message text NOT NULL,
 metadata jsonb NOT NULL DEFAULT '{}'::jsonb, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX events_tenant_time ON events(tenant_id,created_at DESC);
CREATE TABLE oauth_states (
 digest text PRIMARY KEY, tenant_id uuid NOT NULL REFERENCES tenants(id),
 session_digest text NOT NULL REFERENCES sessions(digest) ON DELETE CASCADE,
 expires_at timestamptz NOT NULL
);
