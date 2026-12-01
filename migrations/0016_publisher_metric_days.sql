-- The analytics overview's daily views came from scanning every metric snapshot on each load, and the snapshots grow
-- with every reading of every destination: on 2026-12-01 that ran out D1's free daily reads. Instead, each destination
-- keeps its last views reading of each day, for each reader's clock that has asked (days begin at midnight where the
-- reader is), so the overview reads a row per destination per day. A clock asking for the first time fills its days
-- from the snapshots once; every reading saved after that updates the days of each clock asked for so far.
CREATE TABLE publisher_metric_offsets (
  utc_offset INTEGER PRIMARY KEY -- minutes east of UTC
);
CREATE TABLE publisher_metric_days (
  utc_offset INTEGER NOT NULL,
  target_id TEXT NOT NULL REFERENCES publisher_targets(id),
  day INTEGER NOT NULL, -- days since 1970-01-01 on that clock
  observed_at INTEGER NOT NULL,
  views INTEGER NOT NULL,
  PRIMARY KEY (utc_offset, target_id, day)
);
