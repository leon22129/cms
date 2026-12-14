CREATE TABLE report_settings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  scope varchar(10) NOT NULL,
  owner_id uuid REFERENCES users(id) ON DELETE CASCADE,
  due_time varchar(5) NOT NULL DEFAULT '17:00',
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT report_settings_scope_check CHECK (scope IN ('MEMBER', 'ADMIN')),
  CONSTRAINT report_settings_owner_check CHECK (
    (scope = 'ADMIN' AND owner_id IS NULL) OR (scope = 'MEMBER' AND owner_id IS NOT NULL)
  ),
  CONSTRAINT report_settings_due_time_check CHECK (due_time ~ '^(?:[01][0-9]|2[0-3]):[0-5][0-9]$')
);

CREATE UNIQUE INDEX report_settings_member_owner_key
  ON report_settings(scope, owner_id)
  WHERE scope = 'MEMBER';
CREATE UNIQUE INDEX report_settings_admin_singleton_key
  ON report_settings(scope)
  WHERE scope = 'ADMIN';

CREATE TABLE report_fields (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  scope varchar(10) NOT NULL,
  owner_id uuid REFERENCES users(id) ON DELETE CASCADE,
  report_type varchar(10) NOT NULL,
  label varchar(160) NOT NULL,
  help_text varchar(300) NOT NULL DEFAULT '',
  field_type varchar(12) NOT NULL DEFAULT 'TEXT',
  required boolean NOT NULL DEFAULT true,
  sort_order integer NOT NULL DEFAULT 0,
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT report_fields_scope_check CHECK (scope IN ('MEMBER', 'ADMIN')),
  CONSTRAINT report_fields_owner_check CHECK (
    (scope = 'ADMIN' AND owner_id IS NULL) OR (scope = 'MEMBER' AND owner_id IS NOT NULL)
  ),
  CONSTRAINT report_fields_report_type_check CHECK (report_type IN ('DAILY', 'WEEKLY')),
  CONSTRAINT report_fields_field_type_check CHECK (field_type IN ('TEXT', 'NUMBER', 'BOOLEAN'))
);

CREATE INDEX report_fields_scope_owner_idx
  ON report_fields(scope, owner_id, report_type, sort_order);

CREATE TABLE report_submissions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  submitter_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  recipient_id uuid REFERENCES users(id) ON DELETE SET NULL,
  report_type varchar(10) NOT NULL,
  report_date date NOT NULL,
  answers jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT report_submissions_report_type_check CHECK (report_type IN ('DAILY', 'WEEKLY')),
  UNIQUE (submitter_id, report_type, report_date)
);

CREATE INDEX report_submissions_recipient_date_idx
  ON report_submissions(recipient_id, report_date DESC);
CREATE INDEX report_submissions_submitter_date_idx
  ON report_submissions(submitter_id, report_date DESC);
