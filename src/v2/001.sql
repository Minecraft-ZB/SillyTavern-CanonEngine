BEGIN;
CREATE SCHEMA IF NOT EXISTS ce_v2;
SET LOCAL search_path = ce_v2, pg_catalog;
CREATE TABLE IF NOT EXISTS migration(version integer PRIMARY KEY);
INSERT INTO migration VALUES (1) ON CONFLICT DO NOTHING;
CREATE TABLE IF NOT EXISTS branch (
  owner_id text NOT NULL, world_id text NOT NULL, branch_id text NOT NULL,
  head text NOT NULL, revision bigint NOT NULL DEFAULT 0,
  PRIMARY KEY(owner_id,world_id,branch_id)
);
CREATE TABLE IF NOT EXISTS history (
  owner_id text NOT NULL, world_id text NOT NULL, branch_id text NOT NULL,
  id text NOT NULL, parent text, revision bigint NOT NULL, state jsonb NOT NULL,
  fingerprint text NOT NULL,
  PRIMARY KEY(owner_id,world_id,branch_id,id),
  UNIQUE(owner_id,world_id,branch_id,revision),
  FOREIGN KEY(owner_id,world_id,branch_id) REFERENCES branch,
  CHECK (state->>'schemaVersion' = '1')
);
CREATE TABLE IF NOT EXISTS intent (
  owner_id text NOT NULL, world_id text NOT NULL, branch_id text NOT NULL,
  operation text NOT NULL, base_head text NOT NULL, payload_hash text NOT NULL,
  candidate jsonb, expected text NOT NULL,
  status text NOT NULL CHECK(status IN ('prepared','committed','cancelled')),
  PRIMARY KEY(owner_id,world_id,branch_id,operation),
  FOREIGN KEY(owner_id,world_id,branch_id,base_head) REFERENCES history
);
CREATE UNIQUE INDEX IF NOT EXISTS one_pending ON intent(owner_id,world_id,branch_id) WHERE status='prepared';
CREATE TABLE IF NOT EXISTS outbox (
  owner_id text NOT NULL, world_id text NOT NULL, branch_id text NOT NULL,
  id text NOT NULL, kind text NOT NULL,
  PRIMARY KEY(owner_id,world_id,branch_id,id,kind),
  FOREIGN KEY(owner_id,world_id,branch_id,id) REFERENCES history
);
CREATE TABLE IF NOT EXISTS tag (
  owner_id text NOT NULL, world_id text NOT NULL, branch_id text NOT NULL,
  id text NOT NULL, tag text NOT NULL, event_id text NOT NULL,
  PRIMARY KEY(owner_id,world_id,branch_id,id,tag,event_id),
  FOREIGN KEY(owner_id,world_id,branch_id,id) REFERENCES history
);
CREATE OR REPLACE FUNCTION index_history(h history) RETURNS void LANGUAGE sql AS $$
  INSERT INTO ce_v2.tag
    SELECT h.owner_id,h.world_id,h.branch_id,h.id,t.value,e.value->>'id'
    FROM jsonb_array_elements(h.state->'events') AS e
    CROSS JOIN LATERAL jsonb_array_elements_text(e.value->'tags') AS t
    ON CONFLICT DO NOTHING;
$$;
CREATE OR REPLACE FUNCTION add_tags() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM ce_v2.index_history(NEW);
  RETURN NEW;
END $$;
CREATE OR REPLACE TRIGGER index_events AFTER INSERT ON history
  FOR EACH ROW EXECUTE FUNCTION add_tags();
COMMIT;
