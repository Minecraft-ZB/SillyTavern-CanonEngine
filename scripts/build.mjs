import { build } from 'esbuild';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, dirname, isAbsolute, relative, join, sep } from 'node:path';
import { createHash } from 'node:crypto';
const [, , mode, file, output, extra] = process.argv;
// Both processes must replay the same asset journal, including any new operation fields.
const hashFiles = (...files) => {
  const h = createHash('sha256');
  for (const f of files) h.update(f + '\0').update(readFileSync(f, 'utf8').replace(/\r\n/g, '\n')).update('\0');
  return h.digest('hex');
};
const rules = {
  __CANON_ASSET_RULES__: JSON.stringify(createHash('sha256')
    .update(readFileSync('src/core/runtime/assets.ts','utf8').replace(/\r\n/g,'\n')).digest('hex')),
  __CANON_SERVER_RULES__: JSON.stringify(hashFiles(
    'schemas/canon-pack.schema.json',
    'src/core/domain/pack.ts',
    'src/core/domain/identity-links.ts',
    'src/core/runtime/assets.ts',
    'src/v2/search-index.ts',
    'src/core/domain/entity-id.ts',
    'src/hosts/sillytavern/atlas-original.ts',
    'src/hosts/sillytavern/atlas-chronology.ts',
    'src/hosts/sillytavern/atlas-sequence.ts',
    'src/hosts/sillytavern/atlas-pipeline.ts',
    'src/hosts/sillytavern/atlas-channel.ts',
    'src/core/runtime/story-class.ts',
    'server/canon-memory/index.mjs',
    'server/canon-memory/db-config.mjs',
    'server/canon-memory/sync.mjs',
    'server/canon-memory/jobs.mjs',
    'server/canon-memory/job-models.mjs',
    'server/canon-memory/job-plan.mjs',
    'server/canon-memory/job-evidence.mjs',
    'server/canon-memory/job-queue.mjs',
  )),
};
let outfile = 'dist/index.js';
let define = {__CANON_CHECKPOINT__:JSON.stringify(''),__CANON_FAMILY__:JSON.stringify(''),__CANON_CHARACTER__:JSON.stringify('')};
if(mode==='--server'){
  if(!file||!isAbsolute(file)||output)throw Error('Use --server <absolute output directory>');
  await build({entryPoints:['server/canon-memory/index.mjs'],outfile:join(file,'index.mjs'),format:'esm',platform:'node',bundle:true,external:['pg'],define:rules});
  process.exit(0);
}
if (mode === '--checkpoint') {
  if (!file || !output || !isAbsolute(output) || !relative(process.cwd(),output).startsWith('..'+sep) ||
      !output.endsWith('.js') || !file.endsWith('.jsonl')) {
    throw Error('Use --checkpoint <chat.jsonl> <absolute local .js output outside this repository>');
  }
  const header = JSON.parse(readFileSync(file, 'utf8').split('\n', 1)[0].replace(/^\uFEFF/,''));
  const md = header.chat_metadata, c = md?.canonEngine;
  if (c?.chatId?.replace(/\.jsonl$/i,'') !== basename(file,'.jsonl')) throw Error('Open the checkpoint in the host once before binding');
  const fields = [basename(file,'.jsonl'), c?.sessionId, c?.branchId, c?.packHash];
  if (!c?.enabled || fields.some(f=>typeof f !== 'string' || !f)) throw Error('No enabled checkpoint binding');
  const digest = createHash('sha256').update(JSON.stringify(fields)).digest('hex');
  const hash=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
  const family=hash([c.sessionId,c.checkpointRoot||c.branchId,c.packHash]);
  mkdirSync(dirname(output),{recursive:true});
  writeFileSync(join(dirname(output),'checkpoint.local.json'),JSON.stringify({
    version:1,scope:digest,family,character:hash(basename(dirname(file)))
  }));
  define = {__CANON_CHECKPOINT__:JSON.stringify(digest),__CANON_FAMILY__:JSON.stringify(family),
    __CANON_CHARACTER__:JSON.stringify(hash(basename(dirname(file))))};
  outfile = output;
  if(extra==='--with-memory'){
    const chats=dirname(dirname(file));
    if(basename(chats)!=='chats')throw Error('Expected <account>/chats/<character>/<chat>.jsonl');
    const folder=join(dirname(output),'canon-memory');
    await build({entryPoints:['server/canon-memory/index.mjs'],outfile:join(folder,'index.mjs'),
      format:'esm',platform:'node',bundle:true,external:['pg'],define:rules});
    writeFileSync(join(folder,'scope.json'),JSON.stringify({owner:basename(dirname(chats)),
      character:basename(dirname(file)),file:basename(file),scope:digest,family}));
  }else if(extra)throw Error('Unknown build option');
} else if (mode) throw Error('Unknown build option');
await build({
  entryPoints: ['src/hosts/sillytavern/index.ts'],
  bundle: true,
  format: 'esm',
  target: 'es2022',
  outfile, define:{...define,...rules},
  sourcemap: false,
  legalComments: 'none',
  external: ['/script.js', '/scripts/*'],
  banner: { js: '/* Canon Engine v1 - built bundle. Source: src/hosts/sillytavern (the SillyTavern host) and src/core (the engine). Do not edit by hand. */' },
});
console.log(mode ? 'built local checkpoint bundle' : 'built dist/index.js');
