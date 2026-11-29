CREATE TABLE android_push_devices (
  installation_id TEXT PRIMARY KEY,
  member_id TEXT NOT NULL REFERENCES members(id),
  provider TEXT NOT NULL DEFAULT 'fcm' CHECK(provider IN ('fcm','jpush')),
  registration_token TEXT,
  binding_id TEXT UNIQUE,
  session_hash TEXT REFERENCES sessions(token_hash),
  generation INTEGER NOT NULL CHECK(generation BETWEEN 1 AND 9007199254740991),
  bound_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (provider, registration_token),
  CHECK ((registration_token IS NULL) = (binding_id IS NULL)
    AND (binding_id IS NULL) = (session_hash IS NULL))
) STRICT;

CREATE INDEX android_push_devices_recipient ON android_push_devices(member_id) WHERE binding_id IS NOT NULL;
CREATE INDEX android_push_devices_session ON android_push_devices(session_hash) WHERE session_hash IS NOT NULL;

-- Keep the generation as a tombstone so a delayed bind cannot restore access.
CREATE TRIGGER android_push_devices_revoke_session AFTER UPDATE OF revoked_at ON sessions
WHEN OLD.revoked_at IS NULL AND NEW.revoked_at IS NOT NULL
BEGIN
  UPDATE android_push_devices
  SET registration_token=NULL, binding_id=NULL, session_hash=NULL, updated_at=NEW.revoked_at
  WHERE session_hash=NEW.token_hash;
END;
