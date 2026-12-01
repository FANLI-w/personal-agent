CREATE TABLE assistant_chat_originals (
  message_id TEXT PRIMARY KEY REFERENCES chat_messages(id),
  owner_id TEXT NOT NULL REFERENCES members(id),
  blob_key TEXT NOT NULL UNIQUE,
  sha256 TEXT NOT NULL,
  byte_length INTEGER NOT NULL CHECK (byte_length BETWEEN 1 AND 10485760)
) STRICT;
