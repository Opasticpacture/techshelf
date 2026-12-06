ALTER TABLE techshelf.users
  ADD COLUMN totp_secret CHAR(40) NULL,
  ADD COLUMN mfa_enabled BOOLEAN NOT NULL DEFAULT FALSE;
DESCRIBE techshelf.users;
