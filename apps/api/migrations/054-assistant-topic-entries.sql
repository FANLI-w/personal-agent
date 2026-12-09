-- Topic entries: one row per assertion. body_json stays the write source during
-- the transition and is backfilled here; the notes section is dropped because it
-- has no writer and no reader. Injection switches to entries before body_json
-- stops being written, so this migration is additive and reversible by dropping
-- the table and the context column.
ALTER TABLE assistant_topics ADD COLUMN context TEXT NOT NULL DEFAULT '';

CREATE TABLE assistant_topic_entries (
 id TEXT PRIMARY KEY,
 topic_id TEXT NOT NULL REFERENCES assistant_topics(id),
 section TEXT NOT NULL CHECK(section IN ('decision','open_question','next','constraint')),
 text TEXT NOT NULL CHECK(length(text)>0),
 status TEXT NOT NULL CHECK(status IN ('active','resolved','revoked')),
 resolution TEXT CHECK(resolution IS NULL OR resolution IN ('superseded','done','obsolete')),
 superseded_by TEXT REFERENCES assistant_topic_entries(id),
 version INTEGER NOT NULL CHECK(version>=1),
 source_kind TEXT CHECK(source_kind IS NULL OR source_kind IN ('message','material','task','manual')),
 source_id TEXT,
 position INTEGER NOT NULL CHECK(position>=0),
 created_at TEXT NOT NULL,
 updated_at TEXT NOT NULL,
 CHECK((status='resolved') = (resolution IS NOT NULL))
) STRICT;
CREATE INDEX assistant_topic_entry_section ON assistant_topic_entries(topic_id, section, status, position);
CREATE INDEX assistant_topic_entry_superseded ON assistant_topic_entries(superseded_by);

UPDATE assistant_topics SET context = COALESCE(CAST(json_extract(body_json,'$.context') AS TEXT), '');

INSERT INTO assistant_topic_entries
 (id,topic_id,section,text,status,resolution,superseded_by,version,source_kind,source_id,position,created_at,updated_at)
SELECT
 lower(hex(randomblob(4)))||'-'||lower(hex(randomblob(2)))||'-'||lower(hex(randomblob(2)))||'-'||lower(hex(randomblob(2)))||'-'||lower(hex(randomblob(6))),
 t.id,'decision',CAST(json_extract(item.value,'$.text') AS TEXT),
 CASE WHEN json_extract(item.value,'$.status')='superseded' THEN 'resolved' ELSE 'active' END,
 CASE WHEN json_extract(item.value,'$.status')='superseded' THEN 'superseded' ELSE NULL END,
 NULL,t.version,NULL,NULL,CAST(item.key AS INTEGER),t.updated_at,t.updated_at
FROM assistant_topics AS t, json_each(t.body_json,'$.decisions') AS item
WHERE json_type(t.body_json,'$.decisions')='array'
  AND length(trim(CAST(json_extract(item.value,'$.text') AS TEXT)))>0;

INSERT INTO assistant_topic_entries
 (id,topic_id,section,text,status,resolution,superseded_by,version,source_kind,source_id,position,created_at,updated_at)
SELECT
 lower(hex(randomblob(4)))||'-'||lower(hex(randomblob(2)))||'-'||lower(hex(randomblob(2)))||'-'||lower(hex(randomblob(2)))||'-'||lower(hex(randomblob(6))),
 t.id,'open_question',CAST(item.value AS TEXT),'active',NULL,NULL,t.version,NULL,NULL,CAST(item.key AS INTEGER),t.updated_at,t.updated_at
FROM assistant_topics AS t, json_each(t.body_json,'$.openQuestions') AS item
WHERE json_type(t.body_json,'$.openQuestions')='array'
  AND length(trim(CAST(item.value AS TEXT)))>0;

INSERT INTO assistant_topic_entries
 (id,topic_id,section,text,status,resolution,superseded_by,version,source_kind,source_id,position,created_at,updated_at)
SELECT
 lower(hex(randomblob(4)))||'-'||lower(hex(randomblob(2)))||'-'||lower(hex(randomblob(2)))||'-'||lower(hex(randomblob(2)))||'-'||lower(hex(randomblob(6))),
 t.id,'next',CAST(item.value AS TEXT),'active',NULL,NULL,t.version,NULL,NULL,CAST(item.key AS INTEGER),t.updated_at,t.updated_at
FROM assistant_topics AS t, json_each(t.body_json,'$.next') AS item
WHERE json_type(t.body_json,'$.next')='array'
  AND length(trim(CAST(item.value AS TEXT)))>0;

INSERT INTO assistant_topic_entries
 (id,topic_id,section,text,status,resolution,superseded_by,version,source_kind,source_id,position,created_at,updated_at)
SELECT
 lower(hex(randomblob(4)))||'-'||lower(hex(randomblob(2)))||'-'||lower(hex(randomblob(2)))||'-'||lower(hex(randomblob(2)))||'-'||lower(hex(randomblob(6))),
 t.id,'constraint',CAST(item.value AS TEXT),'active',NULL,NULL,t.version,NULL,NULL,CAST(item.key AS INTEGER),t.updated_at,t.updated_at
FROM assistant_topics AS t, json_each(t.body_json,'$.constraints') AS item
WHERE json_type(t.body_json,'$.constraints')='array'
  AND length(trim(CAST(item.value AS TEXT)))>0;
