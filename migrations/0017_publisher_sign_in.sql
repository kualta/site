-- The owner's sign-ins to the publisher: one row per browser, holding only its token's hash.
CREATE TABLE IF NOT EXISTS publisher_sessions (
  token_hash TEXT PRIMARY KEY,
  did TEXT NOT NULL,
  expires_at INTEGER NOT NULL
);
-- Sign-ins waiting for the account's host to answer, each usable once and only by the browser that began it.
CREATE TABLE IF NOT EXISTS publisher_sign_ins (
  state TEXT PRIMARY KEY,
  browser_hash TEXT NOT NULL,
  value TEXT NOT NULL,
  expires_at INTEGER NOT NULL
);
