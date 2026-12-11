ALTER TABLE candidates ADD COLUMN whatsapp_number_2 varchar(40) NOT NULL DEFAULT '';

UPDATE candidates
SET whatsapp_number_2 = left(discord_id, 40)
WHERE btrim(discord_id) <> '';

ALTER TABLE candidates DROP COLUMN discord_id;

ALTER TABLE interviews ADD COLUMN scheduled_date date NOT NULL DEFAULT CURRENT_DATE;

UPDATE interviews
SET scheduled_date = created_at::date;
