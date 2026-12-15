// Run with node tests/e2e/v2-memory-stack.mjs from the repo root.
// Synthetic save + real built service + real PostgreSQL, no host session or provider.
import {execFileSync} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {basename, dirname, join} from 'node:path';
import {copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import assert from 'node:assert/strict';

const parent = dirname(process.cwd());
const project = 'ceverify' + randomUUID().replaceAll('-', '');
const dir = mkdtempSync(join(parent, 'ce-verify-'));
const compose = (...args) => execFileSync('docker', [
  'compose', '--project-directory', dir, '-p', project,
  '-f', 'compose.yaml', '-f', 'compose.canon.yaml', ...args,
], {cwd:dir, stdio:'inherit'});
let started = false;
try {
  const chat = join(dir, 'data/demo/chats/Harbor/Probe.jsonl');
  mkdirSync(dirname(chat), {recursive:true});
  mkdirSync(join(dir,'config'));
  copyFileSync('server/canon-memory/compose.yaml', join(dir,'compose.canon.yaml'));
  writeFileSync(join(dir,'config/canon-memory-init.sh'),
    readFileSync('server/canon-memory/init.sh','utf8').replaceAll('\r\n','\n'));
  writeFileSync(join(dir,'compose.yaml'), [
    'services:',
    '  luker:',
    '    image: ghcr.io/funnycups/luker:dev',
    '    pull_policy: never',
    '    network_mode: none',
    '    entrypoint: ["node"]',
    '    working_dir: /home/node/app',
    '    volumes:',
    '      - ./plugins:/home/node/app/plugins:ro',
    '      - ./data:/home/node/app/data:ro',
  ].join('\n')+'\n');

  const anchor = {messageId:'m',variantId:'v',contentHash:'h',role:'gm'};
  const event = {title:'灯塔',account:'港口',origin:'gm',time:{lo:1,hi:1},
    actors:[],affected:[],locations:[],causes:[],refPhrases:[],outcome:''};
  const campaign = {enabled:true,chatId:'Probe',sessionId:'s',branchId:'b',packHash:'p',revision:1,
    manifest:[anchor],
    ledgerRecords:[{sequence:1,recordId:'r',occurrences:['public','restricted','secret'].map(mode=>({
      ...event,occurrenceId:mode,visibility:{mode,knower_ids:[]},
    }))}],
    assetJournal:[{id:'x',anchor,at:1,ops:[{op:'open',owner:'p',name:'demo',currency:'coin',amount:'3'}]}],
  };
  const save = () => writeFileSync(chat,JSON.stringify({chat_metadata:{canonEngine:campaign}})+'\n');
  save();
  execFileSync(process.execPath, ['scripts/build.mjs','--checkpoint',chat,
    join(dir,'plugins/checkpoint.js'),'--with-memory'], {stdio:'inherit'});
  assert.ok(readFileSync(join(dir,'plugins/checkpoint.js'),'utf8').includes(
    JSON.parse(readFileSync(join(dir,'plugins/canon-memory/scope.json'),'utf8')).scope));
  writeFileSync(join(dir,'plugins/probe.mjs'), `
    import assert from 'node:assert/strict';
    import {readFileSync} from 'node:fs';
    import {init,exit} from './canon-memory/index.mjs';
    const {scope,file,character}=JSON.parse(readFileSync(new URL('./canon-memory/scope.json',import.meta.url),'utf8'));
    let handle;
    await init({post(path,fn){assert.equal(path,'/search');handle=fn;}});
    const query=async(body={},owner='demo')=>{
      const req={body:{terms:['灯塔'],scope,file,character,...body},
        user:{profile:{handle:owner},directories:{chats:'/home/node/app/data/demo/chats'}}};
      const res={code:200,set(){},status(n){this.code=n;return this;},
        sendStatus(n){this.code=n;},json(data){this.data=data;}};
      await handle(req,res);
      return res;
    };
    try{
      assert.equal((await query({},'other')).code,403);
      assert.equal((await query({assetRules:'old'})).code,409);
      assert.equal((await query({readIds:['a','a']})).code,400);
      const {code,data}=await query({readIds:['public','restricted','secret']});
      assert.equal(code,200);
      assert.match(data.assetRules,/^[a-f0-9]{64}$/);
      assert.equal(data.revision,Number(process.argv[2]));
      assert.equal(data.count,2);
      assert.deepEqual(data.hits, data.revision===1 ? ['public','restricted'] : []);
      assert.deepEqual(data.evidence,['public']);
      assert.equal(data.assetCount,data.revision===1 ? 2 : 0);
      assert.equal((await query({assetRules:data.assetRules})).data.proof,data.proof);
      console.log('Verified event and asset indexes at synthetic revision',data.revision);
    }finally{await exit();}
  `);
  compose('config','--quiet');
  started = true;
  compose('up','--pull','never','-d','--wait','--wait-timeout','60','canon-memory-db');
  const probe = () => compose('run','--rm','--no-deps','-T','luker','plugins/probe.mjs',String(campaign.revision));
  probe();
  // Change the selected reply on disk. Old assets and terms must disappear.
  campaign.revision++;
  campaign.manifest = [{...anchor,variantId:'v2'}];
  for(const e of campaign.ledgerRecords[0].occurrences)e.title='码头';
  save();
  probe();
} finally {
  // Only the randomly named, isolated test project can reach this cleanup.
  assert.equal(dirname(dir),parent);
  assert.ok(basename(dir).startsWith('ce-verify-'));
  if(started)compose('down','--volumes');
  rmSync(dir,{recursive:true,force:true});
}
