CREATE TABLE sticky_notes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title varchar(120) NOT NULL DEFAULT '',
  body_html text NOT NULL DEFAULT '',
  color varchar(20) NOT NULL DEFAULT 'yellow',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT sticky_notes_color_check CHECK (color IN ('yellow', 'green', 'blue', 'purple', 'pink', 'white'))
);

CREATE INDEX sticky_notes_owner_updated_idx ON sticky_notes(owner_id, updated_at DESC);
