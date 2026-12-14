ALTER TABLE sticky_notes ADD COLUMN sort_order integer NOT NULL DEFAULT 0;

WITH ordered AS (
  SELECT id, row_number() OVER (PARTITION BY owner_id ORDER BY created_at ASC, id ASC) - 1 AS position
  FROM sticky_notes
)
UPDATE sticky_notes
SET sort_order = ordered.position
FROM ordered
WHERE sticky_notes.id = ordered.id;

CREATE INDEX sticky_notes_owner_sort_idx ON sticky_notes(owner_id, sort_order ASC);
