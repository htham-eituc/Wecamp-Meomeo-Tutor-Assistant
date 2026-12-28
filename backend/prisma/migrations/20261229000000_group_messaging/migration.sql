ALTER TYPE conversation_kind ADD VALUE IF NOT EXISTS 'GROUP';
ALTER TABLE conversations ADD COLUMN name TEXT;
ALTER TABLE conversations DROP CONSTRAINT conversation_kind_check;
ALTER TABLE conversations ADD CONSTRAINT conversation_kind_check CHECK (
  (kind = 'CLASS' AND class_id IS NOT NULL AND direct_key IS NULL)
  OR (kind IN ('DIRECT', 'GROUP') AND class_id IS NULL AND direct_key IS NOT NULL AND btrim(direct_key) <> '')
);
