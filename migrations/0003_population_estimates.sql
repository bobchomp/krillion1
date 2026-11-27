-- Score distribution estimated from krillion.io answer popularity, used until a day has enough OpenKrillion results.
CREATE TABLE IF NOT EXISTS population_estimates (
  date TEXT PRIMARY KEY,
  fetched_at INTEGER NOT NULL,
  as_of TEXT,
  answers INTEGER,
  scores TEXT
);
