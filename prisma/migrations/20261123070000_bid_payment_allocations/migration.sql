BEGIN;

CREATE TABLE bid_payment_allocations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  request_id uuid NOT NULL REFERENCES bid_payment_requests(id) ON DELETE CASCADE,
  member_id uuid REFERENCES users(id) ON DELETE SET NULL,
  -- Retain identity and the original breakdown after account deletion.
  member_key uuid NOT NULL,
  member_name varchar(120) NOT NULL,
  member_email varchar(254) NOT NULL,
  amount numeric(36,18) NOT NULL CHECK (amount > 0 AND amount <> 'NaN'::numeric),
  position integer NOT NULL CHECK (position >= 0),
  UNIQUE(request_id, member_key),
  UNIQUE(request_id, position),
  UNIQUE(id, request_id)
);
CREATE INDEX bid_payment_allocations_member_idx ON bid_payment_allocations(member_id);

INSERT INTO bid_payment_allocations(request_id,member_id,member_key,member_name,member_email,amount,position)
SELECT id,requester_id,COALESCE(requester_id,id),requester_name,requester_email,amount,0
FROM bid_payment_requests;

ALTER TABLE bid_payment_transactions ADD COLUMN allocation_id uuid;
UPDATE bid_payment_transactions t SET allocation_id=a.id
FROM bid_payment_allocations a WHERE a.request_id=t.request_id;
ALTER TABLE bid_payment_transactions
  ALTER COLUMN allocation_id SET NOT NULL,
  DROP CONSTRAINT bid_payment_transactions_request_id_key,
  ADD CONSTRAINT bid_payment_transactions_allocation_id_key UNIQUE(allocation_id),
  ADD CONSTRAINT bid_payment_transactions_allocation_request_fkey
    FOREIGN KEY(allocation_id,request_id) REFERENCES bid_payment_allocations(id,request_id) ON DELETE RESTRICT;
CREATE INDEX bid_payment_transactions_request_idx ON bid_payment_transactions(request_id);

ALTER TABLE user_notifications DROP CONSTRAINT user_notifications_request_id_key;
CREATE UNIQUE INDEX user_notifications_user_request_key ON user_notifications(user_id,request_id);

COMMIT;
