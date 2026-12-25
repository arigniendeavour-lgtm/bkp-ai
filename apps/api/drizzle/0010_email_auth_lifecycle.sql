ALTER TABLE users
  ADD COLUMN email_verified boolean NOT NULL DEFAULT true;
--> statement-breakpoint
CREATE TABLE auth_tokens (
  token_hash varchar(64) PRIMARY KEY NOT NULL,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  purpose varchar(30) NOT NULL,
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT auth_tokens_purpose_check CHECK (purpose IN ('email_verification', 'password_reset'))
);
--> statement-breakpoint
CREATE INDEX auth_tokens_user_purpose_idx ON auth_tokens(user_id, purpose);
--> statement-breakpoint
CREATE INDEX auth_tokens_expires_at_idx ON auth_tokens(expires_at);
