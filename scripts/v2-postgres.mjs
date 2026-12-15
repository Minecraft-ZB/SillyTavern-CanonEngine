// Isolated integration test. Uses an existing local image only, no published port or bind mounts.
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import assert from 'node:assert/strict';
import { setTimeout as wait } from 'node:timers/promises';
import { PgWorldStore, psql } from '../src/v2/postgres.ts';
import { harbour } from '../src/v2/harbour.ts';
import { backup, restore, digest } from '../src/v2/state.ts';
import { trial } from '../src/v2/trial.ts';
import { simulate } from '../src/v2/turn.ts';

const docker = (...args) => execFileSync('docker',args,{encoding:'utf8',windowsHide:true}).trim();
export async function temporary(run) {
  const image = process.env.CE_TEST_PG_IMAGE || 'pgvector/pgvector:0.8.0-pg15-trixie';
  const id = docker('run','--pull=never','--rm','-d','--network','none','--tmpfs','/var/lib/postgresql/data',
    '-e','POSTGRES_HOST_AUTH_METHOD=trust',image);
  assert.match(id,/^[a-f0-9]{64}$/);
  try {
    for (let i=0;i<60;i++) {
      if (docker('exec',id,'sh','-c','cat /proc/1/comm')==='postgres' &&
          docker('exec',id,'pg_isready','-U','postgres').includes('accepting')) break;
      await wait(250);
    }
    await run(psql(id));
  } finally { docker('stop','-t','2',id); }
}

export async function check(sql) {
  const store = new PgWorldStore('alice',sql);
  await store.migrate(); await store.migrate();
  const k = {world:randomUUID(),branch:"main'港"};
  const original = await store.create(k,harbour());
  assert.equal(original.revision,0);
  await assert.rejects(new PgWorldStore('bob',sql).read(k),/SCOPE_DENIED/);
  assert.deepEqual(await store.searchTags(original,['早餐']),['meal']);
  const fork = await store.create({...k,branch:'fork'},original.state,original);
  const next = harbour('船主');
  const payload = {operation:randomUUID(),base:original,next};
  const other = {...payload, operation:randomUUID()};
  const race = await Promise.allSettled([store.prepare(payload),store.prepare(other)]);
  assert.equal(race.filter(x=>x.status==='fulfilled').length,1);
  assert.match(race.find(x=>x.status==='rejected').reason.message,/SAVE_UNCERTAIN/);
  const req = race[0].status==='fulfilled' ? payload : other;
  const receipt = await store.prepare(req);
  assert.equal(await store.pending(k),req.operation);
  assert.equal((await store.read(k)).head, original.head);
  await assert.rejects(store.prepare({...req,next:harbour()}),/OPERATION_CONFLICT/);
  await assert.rejects(store.confirm({...receipt,fingerprint:'different'}),/SAVE_UNCERTAIN/);
  const reopened = new PgWorldStore('alice',sql);
  const readback = {...receipt, fingerprint:digest(next.messages)};
  const [a,b] = await Promise.all([store.confirm(readback),reopened.confirm(readback)]);
  assert.deepEqual(a,b); assert.equal(a.revision,1);
  assert.equal(await store.pending(k),null);
  assert.equal(await sql('SELECT count(*) FROM outbox;'),'1');
  assert.deepEqual(a.state,next);
  assert.deepEqual((await store.read(fork)).state,original.state);
  assert.deepEqual((await store.read(k,original.head)).state,original.state);
  await assert.rejects(store.prepare({...payload,operation:randomUUID()}),/STALE_SNAPSHOT/);
  await store.reindex(a);
  assert.deepEqual(await store.searchTags(a,['救']),['rescue']);
  assert.deepEqual(await store.searchTags(original,['救']),[]);
  const restored=await store.create({...k,world:randomUUID()},restore(backup(a.state)));
  assert.deepEqual(restored.state,a.state);
  const cancelled = await store.prepare({...payload,base:a,operation:randomUUID()});
  await store.cancel(a,cancelled.operation);
  await assert.rejects(store.confirm(cancelled),/SAVE_UNCERTAIN/);
  assert.equal((await store.read(a)).revision,1);
  const selection={rescuer:'玩家',days:3,ability:'ordinary',blocked:false};
  const model=async task=>simulate(task);
  let disk=null;
  const host={
    read: async()=>disk,
    save: async()=>{ throw Error('failed before save'); },
  };
  const run=action=>trial(store,host,model,selection,action,'早餐吃了什么');
  await assert.rejects(run('ask'),/SAVE_FAILED/);
  assert.equal((await run('view')).pending,false);
  host.save=async(_,operation,messages)=>{ disk={operation,messages}; throw Error('ack lost'); };
  await assert.rejects(run('ask'),/SAVE_UNCERTAIN/);
  assert.equal((await run('view')).pending,true);
  assert.equal((await run('recover')).revision,1);
  assert.equal((await run('recover')).revision,1);
  console.log('PostgreSQL OK: migration, isolation, fork, race, receipt recovery, cancellation, reindex, restore, failed save and lost ack');
}
if (import.meta.main) await temporary(check);
