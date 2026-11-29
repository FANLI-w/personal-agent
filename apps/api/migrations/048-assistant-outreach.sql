CREATE TABLE assistant_outreach_drafts (
 member_id TEXT PRIMARY KEY REFERENCES members(id),
 assistant_id TEXT NOT NULL REFERENCES chat_contacts(id),
 conversation_id TEXT NOT NULL REFERENCES chat_conversations(id),
 source_message_id TEXT NOT NULL REFERENCES chat_messages(id),
 anchor_message_id TEXT NOT NULL REFERENCES chat_messages(id),
 policy_version INTEGER NOT NULL,
 profile_version INTEGER NOT NULL,
 topic_id TEXT REFERENCES assistant_topics(id),
 topic_version INTEGER,
 context_key TEXT NOT NULL,
 detail TEXT NOT NULL,
 text TEXT NOT NULL,
 expires_at TEXT NOT NULL,
 CHECK ((topic_id IS NULL) = (topic_version IS NULL))
) STRICT;

CREATE INDEX assistant_outreach_expiry ON assistant_outreach_drafts(expires_at);

CREATE TRIGGER assistant_outreach_withdraw AFTER INSERT ON chat_message_retractions BEGIN
 DELETE FROM assistant_outreach_drafts WHERE source_message_id=NEW.message_id OR anchor_message_id=NEW.message_id;
END;

CREATE TRIGGER assistant_outreach_forget AFTER UPDATE ON assistant_relationship_memories
WHEN NEW.version!=OLD.version AND (NEW.source_suppressed=1 OR NEW.status='resolved') BEGIN
 DELETE FROM assistant_outreach_drafts WHERE member_id=NEW.owner_id AND (source_message_id=NEW.message_id OR anchor_message_id=NEW.message_id);
END;
