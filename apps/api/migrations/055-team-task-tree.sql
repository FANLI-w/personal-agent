CREATE TABLE team_task_nodes (
 id TEXT PRIMARY KEY,
 lab_id TEXT NOT NULL REFERENCES labs(id),
 parent_id TEXT,
 kind TEXT NOT NULL CHECK(kind IN ('direction', 'project', 'task')),
 title TEXT,
 draft TEXT,
 task_id TEXT UNIQUE REFERENCES tasks(id),
 created_by TEXT NOT NULL REFERENCES members(id),
 created_at TEXT NOT NULL,
 version INTEGER NOT NULL CHECK(version > 0),
 UNIQUE(lab_id, id),
 FOREIGN KEY (lab_id, parent_id) REFERENCES team_task_nodes(lab_id, id),
 CHECK (
   (kind IN ('direction', 'project') AND title IS NOT NULL AND draft IS NULL AND task_id IS NULL)
   OR (kind = 'task' AND title IS NOT NULL AND draft IS NOT NULL AND json_valid(draft) AND task_id IS NULL)
   OR (kind = 'task' AND title IS NULL AND draft IS NULL AND task_id IS NOT NULL)
 )
) STRICT;
CREATE INDEX team_task_nodes_page ON team_task_nodes(lab_id, created_at, id);
CREATE INDEX team_task_nodes_parent ON team_task_nodes(lab_id, parent_id);
