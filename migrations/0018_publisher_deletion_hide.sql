-- Take down everywhere makes a post private where the platform can, and deletes it where it can't. Until it's done this
-- says which was asked for, and once the state is 'deleted' which happened: 1 for a post still there, only private.
ALTER TABLE publisher_deletions ADD COLUMN hide INTEGER NOT NULL DEFAULT 0 CHECK (hide IN (0,1));
