BEGIN;

ALTER TABLE jobs ADD COLUMN laptop_broker_id uuid
  REFERENCES asset_brokers(id) ON DELETE SET NULL;
CREATE INDEX jobs_laptop_broker_idx ON jobs(laptop_broker_id);

-- Recover selections saved by the old address dropdown. Prefer an exact label
-- match, and leave duplicate matches and free-form addresses untouched.
WITH matches AS (
  SELECT j.id, (array_agg(b.id))[1] AS broker_id
  FROM jobs j JOIN asset_brokers b
    ON j.laptop_address = b.name || ' - ' || COALESCE(NULLIF(b.location,''),'Location not added')
  GROUP BY j.id HAVING count(*) = 1
)
UPDATE jobs j SET laptop_broker_id=m.broker_id FROM matches m WHERE j.id=m.id;

-- A broker's location may already have changed. A unique, complete name prefix
-- identifies that old selection without guessing between same-named brokers.
WITH matches AS (
  SELECT j.id, (array_agg(b.id))[1] AS broker_id
  FROM jobs j JOIN asset_brokers b
    ON left(j.laptop_address,length(b.name)+3) = b.name || ' - '
  WHERE j.laptop_broker_id IS NULL
  GROUP BY j.id HAVING count(*) = 1
)
UPDATE jobs j SET laptop_broker_id=m.broker_id FROM matches m WHERE j.id=m.id;

COMMIT;
