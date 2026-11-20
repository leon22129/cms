CREATE TABLE bid_payment_rejections (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  request_id uuid NOT NULL UNIQUE REFERENCES bid_payment_requests(id) ON DELETE RESTRICT,
  denied_by_id uuid REFERENCES users(id) ON DELETE SET NULL,
  denied_by_name varchar(120) NOT NULL,
  note varchar(2000) NOT NULL CHECK (length(btrim(note)) > 0),
  denied_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE user_notifications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  request_id uuid NOT NULL UNIQUE REFERENCES bid_payment_requests(id) ON DELETE CASCADE,
  title varchar(120) NOT NULL,
  message text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  read_at timestamptz
);
CREATE INDEX user_notifications_user_date_idx ON user_notifications(user_id, created_at);
