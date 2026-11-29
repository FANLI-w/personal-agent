CREATE TABLE android_assistant_push_jobs (
 message_id TEXT NOT NULL REFERENCES assistant_proactive_deliveries(message_id),
 installation_id TEXT NOT NULL REFERENCES android_push_devices(installation_id),
 binding_id TEXT NOT NULL,
 provider TEXT NOT NULL CHECK(provider IN ('fcm','jpush')),
 available_at INTEGER NOT NULL,
 expires_at INTEGER NOT NULL,
 lease_id TEXT,
 attempts INTEGER NOT NULL DEFAULT 0 CHECK(attempts>=0),
 status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','accepted','discarded','failed')),
 PRIMARY KEY(message_id,binding_id)
) STRICT;

CREATE INDEX android_assistant_push_ready ON android_assistant_push_jobs(available_at)
 WHERE status='pending';
CREATE INDEX android_assistant_push_expiry ON android_assistant_push_jobs(expires_at)
 WHERE status='pending';
