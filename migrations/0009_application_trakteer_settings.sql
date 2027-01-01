ALTER TABLE applications ADD COLUMN trakteer_settings_enabled INTEGER NOT NULL DEFAULT 0
  CHECK (trakteer_settings_enabled IN (0, 1));
ALTER TABLE applications ADD COLUMN trakteer_is_anonym INTEGER NOT NULL DEFAULT 1
  CHECK (trakteer_is_anonym IN (0, 1));
ALTER TABLE applications ADD COLUMN trakteer_is_private INTEGER NOT NULL DEFAULT 1
  CHECK (trakteer_is_private IN (0, 1));
ALTER TABLE applications ADD COLUMN trakteer_is_showing_email INTEGER NOT NULL DEFAULT 0
  CHECK (trakteer_is_showing_email IN (0, 1));
ALTER TABLE applications ADD COLUMN trakteer_support_message_enabled INTEGER NOT NULL DEFAULT 0
  CHECK (trakteer_support_message_enabled IN (0, 1));
ALTER TABLE applications ADD COLUMN trakteer_support_message_template TEXT NOT NULL DEFAULT '';
ALTER TABLE applications ADD COLUMN trakteer_random_name_enabled INTEGER NOT NULL DEFAULT 0
  CHECK (trakteer_random_name_enabled IN (0, 1));
ALTER TABLE applications ADD COLUMN trakteer_random_message_enabled INTEGER NOT NULL DEFAULT 0
  CHECK (trakteer_random_message_enabled IN (0, 1));
