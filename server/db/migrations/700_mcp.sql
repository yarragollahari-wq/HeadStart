-- MCP Server (spec 05 §3). Bearer tokens themselves live in api_tokens (kind mcp_link | mcp_oauth).
-- One private access link per user; the key is kept encrypted so the settings screen can show it again.
CREATE TABLE mcp_links (
  user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  token_id TEXT NOT NULL REFERENCES api_tokens(id) ON DELETE CASCADE,
  key_prefix TEXT NOT NULL,
  key_encrypted TEXT,
  name TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);
-- OAuth 2.1 dynamic client registration (RFC 7591).
CREATE TABLE mcp_oauth_clients (
  client_id TEXT PRIMARY KEY,
  client_secret_hash TEXT,
  client_name TEXT NOT NULL DEFAULT '',
  redirect_uris TEXT NOT NULL DEFAULT '[]',
  token_endpoint_auth_method TEXT NOT NULL DEFAULT 'none',
  created_at TEXT NOT NULL
);
CREATE TABLE mcp_oauth_codes (
  code_hash TEXT PRIMARY KEY,
  client_id TEXT NOT NULL REFERENCES mcp_oauth_clients(client_id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  redirect_uri TEXT NOT NULL,
  code_challenge TEXT NOT NULL,
  scope TEXT NOT NULL DEFAULT 'resumes',
  resource TEXT,
  expires_at TEXT NOT NULL,
  used_at TEXT,
  created_at TEXT NOT NULL
);
CREATE TABLE mcp_oauth_grants (
  id TEXT PRIMARY KEY,
  client_id TEXT NOT NULL REFERENCES mcp_oauth_clients(client_id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  code_hash TEXT,
  access_token_id TEXT,
  access_expires_at TEXT,
  refresh_hash TEXT UNIQUE,
  refresh_expires_at TEXT,
  scope TEXT NOT NULL DEFAULT 'resumes',
  revoked_at TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX mcp_grants_user ON mcp_oauth_grants(user_id);
CREATE INDEX mcp_grants_access ON mcp_oauth_grants(access_token_id);
