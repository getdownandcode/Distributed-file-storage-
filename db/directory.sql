CREATE TABLE IF NOT EXISTS users(id TEXT PRIMARY KEY);
CREATE TABLE IF NOT EXISTS workspaces(id TEXT PRIMARY KEY);
CREATE TABLE IF NOT EXISTS members(
  workspace_id TEXT REFERENCES workspaces(id),
  user_id TEXT REFERENCES users(id),
  role TEXT NOT NULL CHECK(role IN ('editor','viewer')),
  PRIMARY KEY(workspace_id,user_id)
);
INSERT OR IGNORE INTO users VALUES ('alex'),('sam');
INSERT OR IGNORE INTO workspaces VALUES ('studio'),('private');
INSERT OR IGNORE INTO members VALUES ('studio','alex','editor'),('studio','sam','viewer');
