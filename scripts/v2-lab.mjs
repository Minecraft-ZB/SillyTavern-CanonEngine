// Local, single-user lab. Only fictional fixture branches, no real chat bindings.
import { createServer } from 'node:http';
import { once } from 'node:events';
import { randomUUID } from 'node:crypto';
import { mkdtemp, readFile, writeFile, rename, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { setTimeout as wait } from 'node:timers/promises';
import { temporary } from './v2-postgres.mjs';
import { PgWorldStore } from '../src/v2/postgres.ts';
import { trial } from '../src/v2/trial.ts';
import { localAnalysis, newTrace, simulate } from '../src/v2/turn.ts';
import { ensure, PhaseError } from '../src/v2/contracts.ts';
import { viewer } from './v2-import.mjs';

async function listen(server,port=0) {
  server.listen(port,'127.0.0.1');
  await once(server,'listening');
  return server.address().port;
}
async function body(req) {
  let text='';
  req.setEncoding('utf8');
  for await(const data of req) {
    text+=data;
    ensure(text.length<=32768,'LIMIT');
  }
  return JSON.parse(text);
}
export async function lab(sql,visit,port=0) {
  const store=new PgWorldStore('local-demo',sql);
  await store.migrate();
  const dir=await mkdtemp(join(tmpdir(),'canon-harbour-'));
  const host={
    async save(key,operation,messages) {
      const staged=join(dir,operation+'.tmp');
      await writeFile(staged,JSON.stringify({operation,messages}),{mode:0o600});
      await rename(staged,join(dir,key+'.json'));
    },
    async read(key) {
      try { return JSON.parse(await readFile(join(dir,key+'.json'),'utf8')); }
      catch(e) {
        if(e.code==='ENOENT') return null;
        throw new PhaseError('SAVE_UNCERTAIN');
      }
    },
  };
  const mock=createServer(async(req,res)=>{
    try {
      ensure(req.method==='POST' && req.url==='/task' && !req.headers.origin,'BAD_REQUEST');
      const task=await body(req);
      await wait(25);
      res.end(JSON.stringify(simulate(task)));
    } catch { res.writeHead(400).end(); }
  });
  let app;
  try {
    const model=localAnalysis(await listen(mock));
    const nonce=randomUUID();
    const replayPage=await viewer();
    const html=(await readFile(new URL('../src/v2/lab.html',import.meta.url),'utf8')).replaceAll('NONCE_VALUE',nonce);
    let busy=false;
    app=createServer(async(req,res)=>{
      const origin='http://127.0.0.1:'+app.address().port;
      if(req.headers.host!==new URL(origin).host) return res.writeHead(403).end();
      res.setHeader('Cache-Control','no-store');
      if(req.method==='GET' && req.url==='/replay') {
        // The viewer's own CSP allows only its hashed script and forbids network IO.
        res.setHeader('Content-Security-Policy',"frame-ancestors 'none'");
        return res.writeHead(200,{'Content-Type':'text/html; charset=utf-8'}).end(replayPage);
      }
      res.setHeader('Content-Security-Policy',"default-src 'none'; script-src 'nonce-"+nonce+"'; style-src 'nonce-"+nonce+"'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'");
      if(req.method==='GET' && req.url==='/') return res.writeHead(200,{'Content-Type':'text/html; charset=utf-8'}).end(html);
      if(req.method!=='POST' || req.headers.origin!==origin || req.headers['x-trial']!==nonce || req.url!=='/trial') {
        return res.writeHead(403).end();
      }
      res.setHeader('Content-Type','application/json');
      if(busy) return res.writeHead(409).end(JSON.stringify({error:'BUSY'}));
      busy=true;
      const trace=newTrace(), controller=new AbortController();
      res.once('close',()=>{ if(!res.writableFinished) controller.abort(); });
      try {
        const {selection,action,question}=await body(req);
        ensure(['ask','view','interrupt','recover'].includes(action) && typeof question==='string','BAD_REQUEST');
        res.end(JSON.stringify(await trial(store,host,model,selection,action,question,trace,controller.signal)));
      } catch(e) {
        res.writeHead(400).end(JSON.stringify({error:e instanceof PhaseError?e.message:'UNAVAILABLE',trace}));
      } finally { busy=false; }
    });
    const address='http://127.0.0.1:'+await listen(app,port);
    await visit(address);
  } finally {
    for (const server of [app,mock]) if(server){ server.close(); server.closeAllConnections(); }
    await rm(dir,{recursive:true,force:true});
  }
}
if(import.meta.main) await temporary(sql=>lab(sql,async url=>{
  console.log('Canon Engine 2.0 码头试验  '+url+'  ·  Ctrl+C 结束并清理临时数据');
  await new Promise(resolve=>{ process.once('SIGINT',resolve); process.once('SIGTERM',resolve); });
},18762));
