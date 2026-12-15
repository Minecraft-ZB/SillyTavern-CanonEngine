import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import type { Intent, Receipt, Snapshot, World } from './contracts.ts';
import { ensure, PhaseError } from './contracts.ts';
import { digest, validate } from './state.ts';

// Prototype transport. SQL is piped via stdin, never interpolated into shell commands.
// All identifiers are constants. All request values are encoded as UTF-8 hex literals.
function lit(s: string) {
  return "convert_from(decode('" + Buffer.from(s).toString('hex') + "','hex'),'UTF8')";
}
function doc(v: unknown) { return lit(JSON.stringify(v)) + '::jsonb'; }
type Key = Pick<Snapshot,'world'|'branch'>;

export function psql(container?: string) {
  if (container) ensure(/^[a-zA-Z0-9_-]+$/.test(container),'BAD_CONTAINER');
  return async (sql: string) => new Promise<string>((resolve, reject) => {
    const args = ['-X','-w','-qAt','-v','ON_ERROR_STOP=1'];
    const proc = container
      ? spawn('docker',['exec','-i',container,'psql','-U','postgres','-d','postgres',...args],{windowsHide:true})
      : spawn('psql',args,{windowsHide:true});
    const timer = setTimeout(()=>proc.kill(), 20000);
    let out = '', err = '';
    proc.stdout.setEncoding('utf8').on('data',s=>{ out+=s; });
    proc.stderr.setEncoding('utf8').on('data',s=>{ err+=s; });
    proc.on('error',()=>reject(new PhaseError('UNAVAILABLE')));
    proc.on('close',code=>{
      clearTimeout(timer);
      if (code === 0) resolve(out.trim());
      else reject(new PhaseError(err.match(/STALE_SNAPSHOT|SAVE_UNCERTAIN|OPERATION_CONFLICT|one_pending/)?.[0] ?? 'DB_ERROR'));
    });
    proc.stdin.on('error',()=>reject(new PhaseError('UNAVAILABLE')));
    proc.stdin.end("SET client_encoding='UTF8'; SET search_path=ce_v2,pg_catalog; SET statement_timeout='12s';\n"+sql);
  });
}

// The caller binds the authenticated identity once, never from a model request.
export class PgWorldStore {
  private owner: string;
  private sql: ReturnType<typeof psql>;
  constructor(owner: string, sql: ReturnType<typeof psql>) {
    ensure(owner, 'SCOPE_DENIED');
    this.owner = owner;
    this.sql = sql;
  }
  async migrate() {
    await this.sql(readFileSync(new URL('./001.sql',import.meta.url),'utf8'));
  }
  private key(k: Key) {
    ensure(k.world && k.branch,'BAD_KEY');
    return [this.owner,k.world,k.branch].map(lit).join(',');
  }
  private where(k: Key) {
    return '(owner_id,world_id,branch_id)=('+this.key(k)+')';
  }
  async create(k: Key, state: World, parent?: Snapshot) {
    validate(state);
    const head = lit(randomUUID());
    if (parent) {
      ensure(k.world === parent.world && parent.branch !== k.branch,'SCOPE_DENIED');
      const source = await this.read(parent,parent.head);
      ensure(digest(source.state)===digest(state),'STALE_SNAPSHOT');
    }
    await this.sql(`BEGIN;
      INSERT INTO branch VALUES (${this.key(k)},${head},0);
      INSERT INTO history VALUES (${this.key(k)},${head},${parent ? lit(parent.head) : 'NULL'},0,
        ${doc(state)},${lit(digest(state.messages))});
      COMMIT;`);
    return this.read(k);
  }
  async read(k: Key, id?: string): Promise<Snapshot> {
    const s = await this.sql(`SELECT json_build_object('head',id,'revision',revision,'fingerprint',fingerprint,'state',state)
      FROM history WHERE ${this.where(k)} AND id=${id ? lit(id) : '(SELECT head FROM branch WHERE '+this.where(k)+')'};`);
    ensure(s,'SCOPE_DENIED');
    return {world:k.world,branch:k.branch,...JSON.parse(s)};
  }
  async searchTags(k: Snapshot, tags: string[]): Promise<string[]> {
    const s = await this.sql(`SELECT coalesce(json_agg(DISTINCT event_id),'[]') FROM tag
      WHERE ${this.where(k)} AND id=${lit(k.head)}
      AND id=(SELECT head FROM branch WHERE ${this.where(k)}) AND tag IN (SELECT jsonb_array_elements_text(${doc(tags)}));`);
    return JSON.parse(s);
  }
  async reindex(k: Snapshot) {
    await this.sql(`BEGIN;
      DELETE FROM tag WHERE ${this.where(k)} AND id=${lit(k.head)};
      SELECT index_history(h) FROM history h WHERE ${this.where(k)} AND id=${lit(k.head)};
      COMMIT;`);
  }
  async prepare({operation,base,next}: Intent): Promise<Receipt> {
    validate(next);
    ensure(operation && next.pack === base.state.pack && Number.isSafeInteger(base.revision),'STALE_SNAPSHOT');
    const expected=digest(next.messages), hash=digest([base.head,base.revision,next]);
    await this.sql(`BEGIN; DO $tx$
      DECLARE b branch; old intent;
      BEGIN
        SELECT * INTO b FROM branch WHERE ${this.where(base)} FOR UPDATE;
        IF NOT FOUND THEN RAISE EXCEPTION 'STALE_SNAPSHOT'; END IF;
        SELECT * INTO old FROM intent WHERE ${this.where(base)} AND operation=${lit(operation)};
        IF FOUND THEN
          IF old.payload_hash<>${lit(hash)} OR old.status='cancelled' THEN RAISE EXCEPTION 'OPERATION_CONFLICT'; END IF;
          RETURN;
        END IF;
        IF b.head<>${lit(base.head)} OR b.revision<>${base.revision}
          OR NOT EXISTS (SELECT 1 FROM history WHERE ${this.where(base)} AND id=b.head
            AND fingerprint=${lit(base.fingerprint)} AND state=${doc(base.state)})
        THEN RAISE EXCEPTION 'STALE_SNAPSHOT'; END IF;
        IF EXISTS (SELECT 1 FROM intent WHERE ${this.where(base)} AND status='prepared')
          THEN RAISE EXCEPTION 'SAVE_UNCERTAIN'; END IF;
        INSERT INTO intent VALUES (${this.key(base)},${lit(operation)},b.head,${lit(hash)},${doc(next)},${lit(expected)},'prepared');
      END $tx$; COMMIT;`);
    return {world:base.world, branch:base.branch, operation, fingerprint:expected};
  }
  async pending(k: Key): Promise<string | null> {
    return (await this.sql(`SELECT operation FROM intent WHERE ${this.where(k)} AND status='prepared';`)) || null;
  }
  async cancel(k: Key, operation: string) {
    await this.sql(`UPDATE intent SET status='cancelled',candidate=NULL WHERE ${this.where(k)}
      AND operation=${lit(operation)} AND status='prepared';`);
  }
  // Receipt must be computed from the host's durable readback, never just the expected draft.
  async confirm(receipt: Receipt) {
    const r=receipt, op=lit(r.operation), where=this.where(r);
    await this.sql(`BEGIN; DO $tx$
      DECLARE b branch; p intent;
      BEGIN
        SELECT * INTO b FROM branch WHERE ${where} FOR UPDATE;
        SELECT * INTO p FROM intent WHERE ${where} AND operation=${op} FOR UPDATE;
        IF NOT FOUND OR p.status='cancelled' OR p.expected<>${lit(r.fingerprint)}
          THEN RAISE EXCEPTION 'SAVE_UNCERTAIN'; END IF;
        IF p.status='committed' THEN RETURN; END IF;
        IF b.head<>p.base_head THEN RAISE EXCEPTION 'STALE_SNAPSHOT'; END IF;
        INSERT INTO history VALUES (${this.key(r)},${op},b.head,b.revision+1,p.candidate,p.expected);
        UPDATE branch SET head=${op}, revision=b.revision+1 WHERE ${where};
        UPDATE intent SET status='committed',candidate=NULL WHERE ${where} AND operation=${op};
        INSERT INTO outbox VALUES (${this.key(r)},${op},'turn.committed');
      END $tx$; COMMIT;`);
    return this.read(r,r.operation);
  }
}
