CREATE TABLE workbench_literature_batches (
 owner_id TEXT NOT NULL REFERENCES members(id),
 scope_key TEXT NOT NULL,
 id TEXT NOT NULL UNIQUE,
 items TEXT NOT NULL CHECK(json_valid(items) AND json_type(items)='array'),
 created_at TEXT NOT NULL,
 PRIMARY KEY(owner_id,scope_key)
) STRICT;

CREATE TABLE workbench_literature_refreshes (
 owner_id TEXT PRIMARY KEY REFERENCES members(id),
 scope_key TEXT NOT NULL,
 lease_id TEXT NOT NULL,
 lease_until INTEGER NOT NULL,
 retry_at INTEGER NOT NULL,
 failure_at TEXT,
 failure_reason TEXT CHECK(failure_reason IN ('model_unavailable','search_unavailable'))
) STRICT;
CREATE INDEX workbench_literature_active_refresh ON workbench_literature_refreshes(lease_until);

CREATE TABLE literature_arxiv_request_gate (
 id INTEGER PRIMARY KEY CHECK(id=1),
 lease_id TEXT NOT NULL,
 lease_until INTEGER NOT NULL,
 next_start_at INTEGER NOT NULL
) STRICT;
