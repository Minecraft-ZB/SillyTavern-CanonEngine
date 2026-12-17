// Isolated Luker image, synthetic user and loopback provider. Zero host mounts or external network.
import {execFileSync} from 'node:child_process';
import {build} from 'esbuild';
const code=(await build({entryPoints:['server/canon-memory/job-models.mjs'],bundle:true,platform:'node',format:'esm',write:false})).outputFiles[0].text;
const entry=`
import fs from 'node:fs';
import crypto from 'node:crypto';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
globalThis.DATA_ROOT='/tmp';
globalThis.COMMAND_LINE_ARGS={};
(await import('./src/util.js')).setConfigFilePath('./default/config.yaml');
fs.mkdirSync('./plugins/canon-memory',{recursive:true});
const parts=[];
for await(const chunk of process.stdin)parts.push(chunk);
fs.writeFileSync('./plugins/canon-memory/mock.mjs',Buffer.concat(parts));
const {lukerModels,modelRequest}=await import('./plugins/canon-memory/mock.mjs');
const {SecretManager,SECRET_KEYS}=await import('./src/endpoints/secrets.js');
const user={profile:{handle:'reader'},directories:{root:'/tmp'}};
const m=new SecretManager(user.directories);
const put=key=>m.writeSecret(key,crypto.randomUUID());
const secret=put(SECRET_KEYS.DEEPSEEK);
put(SECRET_KEYS.CUSTOM);
const requests=[];
const server=createServer(async(req,res)=>{
  let data='';
  for await(const chunk of req)data+=chunk;
  requests.push(JSON.parse(data));
  res.writeHead(200,{'content-type':'application/json'});
  res.end(JSON.stringify({choices:[{message:{content:'saved'}}]}));
});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const url='http://127.0.0.1:'+server.address().port+'/v1';
const story={chat_completion_source:'custom',custom_url:url,custom_model:'mock-review'};
const profile={id:'aa',api:'deepseek',model:'deepseek-flash','secret-id':secret,'base-url':url};
fs.writeFileSync('/tmp/settings.json',JSON.stringify({main_api:'openai',oai_settings:story,extension_settings:{connectionManager:{profiles:[profile]}}}));
const fp=a=>crypto.createHash('sha256').update(JSON.stringify(a)).digest('hex');
const routes={extract:{id:'profile:aa',source:profile.api,model:profile.model,fingerprint:fp([profile.api,profile.model,url,null,secret])},
  review:{id:'story',source:'custom',model:story.custom_model,fingerprint:fp(['custom',story.custom_model,null,url,null])}};
const {senders,pins}=await lukerModels(user,routes);
const ch={tools:true,effort:'default',prefix:''};
for(const [stage,r] of Object.entries(routes)){
  const request=modelRequest(stage,r,{channels:{extract:ch,review:ch}},[{role:'system',content:'mock'},{role:'user',content:'[]'}]);
  const res=await senders[stage](request,new AbortController());
  assert.equal(res.status,200);
  assert.equal(res.data.choices[0].message.content,'saved');
  assert.equal(requests.at(-1).tools.length,1);
  assert.equal(requests.at(-1).model,r.model);
}
assert.equal(requests.length,2);
const order=modelRequest('review',routes.review,{line:true,channels:{review:ch}},[{role:'system',content:'mock'},{role:'user',content:'[]'}]);
assert.equal((await senders.review(order,new AbortController())).status,200);
const schema=requests.at(-1).tools[0].function.parameters.properties.reviews.items;
assert.deepEqual(schema.required,['id','day','time','cause','why','merge']);
assert.ok(!JSON.stringify(requests[1].tools).includes('merge'));
put(SECRET_KEYS.CUSTOM);
await assert.rejects(()=>lukerModels(user,routes,pins));
console.log('PASS isolated Luker dispatch: saved DeepSeek / custom story + tools, pinned credential rotation blocked');
process.exit(0);`;
const out=execFileSync('docker',['run','--rm','--pull=never','--network','none','-i','--entrypoint','node',
  process.env.CE_TEST_LUKER_IMAGE||'ghcr.io/funnycups/luker:dev','--input-type=module','-e',entry],
  {windowsHide:true,input:code,encoding:'utf8',timeout:30000});
console.log(out.trim().split('\n').at(-1));
