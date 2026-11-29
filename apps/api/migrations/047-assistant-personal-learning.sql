-- Extend sourced memories without changing the existing records or expiry dates.
DROP TRIGGER assistant_relationship_withdraw;

CREATE TABLE assistant_relationship_memories_next (
 id TEXT PRIMARY KEY,
 owner_id TEXT NOT NULL REFERENCES members(id),
 assistant_id TEXT NOT NULL REFERENCES chat_contacts(id),
 conversation_id TEXT NOT NULL REFERENCES chat_conversations(id),
 message_id TEXT NOT NULL REFERENCES chat_messages(id),
 kind TEXT NOT NULL CHECK(kind IN ('open_thread','experience','personal_fact')),
 subject TEXT,
 text TEXT,
 status TEXT NOT NULL CHECK(status IN ('active','resolved','forgotten','expired')),
 proactive INTEGER NOT NULL DEFAULT 0 CHECK(proactive IN (0,1)),
 source_suppressed INTEGER NOT NULL DEFAULT 0 CHECK(source_suppressed IN (0,1)),
 version INTEGER NOT NULL CHECK(version>=1),
 created_at TEXT NOT NULL,
 updated_at TEXT NOT NULL,
 expires_at TEXT,
 CHECK((subject IS NOT NULL AND text IS NOT NULL) = (status IN ('active','resolved'))),
 CHECK(status = 'active' OR proactive = 0),
 CHECK((kind = 'personal_fact') = (expires_at IS NULL)),
 CHECK(kind != 'personal_fact' OR (status IN ('active','forgotten') AND proactive = 0))
) STRICT;
INSERT INTO assistant_relationship_memories_next
 SELECT id,owner_id,assistant_id,conversation_id,message_id,kind,subject,text,status,proactive,source_suppressed,version,created_at,updated_at,expires_at
 FROM assistant_relationship_memories;
DROP TABLE assistant_relationship_memories;
ALTER TABLE assistant_relationship_memories_next RENAME TO assistant_relationship_memories;

CREATE INDEX assistant_relationship_owner ON assistant_relationship_memories(owner_id, assistant_id, status, updated_at);
CREATE INDEX assistant_relationship_source ON assistant_relationship_memories(owner_id, message_id, status);
CREATE INDEX assistant_relationship_expiry ON assistant_relationship_memories(status, expires_at);
CREATE UNIQUE INDEX assistant_relationship_dedupe ON assistant_relationship_memories(owner_id, message_id);

CREATE TRIGGER assistant_relationship_withdraw AFTER INSERT ON chat_message_retractions BEGIN
 UPDATE assistant_relationship_memories SET subject=NULL,text=NULL,status='forgotten',proactive=0,source_suppressed=1,version=version+1,updated_at=NEW.created_at
 WHERE message_id=NEW.message_id AND status IN ('active','resolved','expired');
END;

-- Older queued feedback has no recorded authorization under the new policy.
ALTER TABLE assistant_feedback ADD COLUMN learning_version INTEGER CHECK(learning_version>=1);
