import pg from 'pg'
export const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL ?? 'postgres://tuples:tuples@localhost:55433/tuples', max: 8 })
export const SCHEMA = `
CREATE TABLE IF NOT EXISTS tuples (
  obj_type text NOT NULL, obj_id text NOT NULL, relation text NOT NULL,
  subj_type text NOT NULL, subj_id text NOT NULL, subj_relation text NOT NULL DEFAULT '',
  PRIMARY KEY (obj_type, obj_id, relation, subj_type, subj_id, subj_relation));
CREATE INDEX IF NOT EXISTS tuples_by_subject ON tuples (subj_type, subj_id, subj_relation);
CREATE TABLE IF NOT EXISTS ops (
  rev bigserial PRIMARY KEY, op_id text UNIQUE NOT NULL, client_id text NOT NULL,
  page_id text NOT NULL, field text NOT NULL, value jsonb, hlc bigint NOT NULL);
CREATE INDEX IF NOT EXISTS ops_page ON ops (page_id, field, hlc DESC, client_id DESC);`
export async function init() { await pool.query(SCHEMA) }
export async function reset() { await pool.query('TRUNCATE tuples, ops RESTART IDENTITY') }
