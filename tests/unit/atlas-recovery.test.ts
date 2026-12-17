import {describe,expect,it} from 'vitest';
import {decodeAtlasText,submitResult} from '../../src/hosts/sillytavern/atlas-channel';
import {execute,plan,problems,type Cache,type Send} from '../../src/hosts/sillytavern/atlas-pipeline';
import {AtlasRun} from '../../src/hosts/sillytavern/atlas-run';
import type {Unit} from '../../src/hosts/sillytavern/atlas-source';

const u:Unit={body:'船主说“明日出发”。',hash:'h',lane:'综合',keys:[],refs:[{uid:'2',book:'港',title:'船主',part:1}]};
const record={kind:'person',name:'船主',text:u.body,quote:u.body};
const rows=[{id:1,items:[record],skip:''}];
const extract=JSON.stringify({entries:rows});
const invoke='<invoke name="canon_atlas_extract">\n<parameter name="entries">'+JSON.stringify(rows)+'</parameter>\n</invoke>';
async function read(send:Send,retry=false){
  const signal=new AbortController().signal,cache:Cache={};
  const run=new AtlasRun({rpm:0,calls:4,retries:1,usd:0,timeout:10,split:false},signal,{scout:1,extract:1,review:1});
  if(retry)run.retryFormat=()=> '按原格式改正';
  const failed=await execute({all:[u],batches:plan([u],cache,'quality'),cache,run,signal,parallel:1,send,
    model:()=>'extract',reviewer:'audit',progress:async()=>{}});
  return {failed,block:cache.h,attempts:run.attempted};
}
describe('world-book single-segment delivery',()=>{
  it('reads a single text invoke, preserving literal quotes inside source evidence',()=>{
    const smart=invoke.replace(/"([^"]*)"/g,'“$1”');
    for(const text of [invoke,'<tool_call>'+invoke+'</tool_call>',smart,invoke.replace(/name="(\w+)"/g,'name=“$1”')])
      expect(decodeAtlasText(text,'extract',true)).toEqual(extract);
    expect(()=>decodeAtlasText(invoke,'extract',false)).toThrow();
    for(const text of [invoke+invoke,invoke+' ok',invoke.slice(0,-5),invoke.replace('entries','reviews'),
      invoke.replace('canon_atlas_extract','other'),smart.replace('明日出发”','明日出发')])
      expect(()=>decodeAtlasText(text,'extract',true)).toThrow();
  });
  it('recovers only a known broken closing delimiter after a complete nonempty list',()=>{
    const issues=['漏掉船主','日期错误'];
    const valid=JSON.stringify({reviews:[{id:1,issues}]});
    for(const suffix of [']]}]}','}]}]}',']}]','}]}']){
      const raw=valid.slice(0,-4)+suffix;
      expect(decodeAtlasText(raw,'review',false)).toBe(valid);
      expect(submitResult('review',[{function:{name:'canon_atlas_review',arguments:raw}}])).toBe(valid);
    }
    expect(submitResult('extract',[{function:{name:'canon_atlas_extract',arguments:extract.slice(0,-1)}}])).toBe(extract);
    for(const bad of ['{"reviews":[{"id":1,"issues":[]}]','{"reviews":[{"id":1,"issues":["未完',
      '{"reviews":[{"issues":["没有编号"]}]','{"reviews":[{"id":1,"issues":[null]}]',valid.slice(0,-3)])
      expect(()=>decodeAtlasText(bad,'review',true)).toThrow();
    for(const bad of [extract.slice(0,-2),extract.slice(0,-1).replace('"quote"','"other"'),'{"entries":['])
      expect(()=>decodeAtlasText(bad,'extract',true)).toThrow();
  });
  it('keeps more than sixteen objections and does not autoapprove or relax citations',async()=>{
    const issues=Array.from({length:23},(_,i)=>'意见 '+i);
    const result=await read(async (stage,_,messages)=>{
      expect(messages[0].content).toContain('id 必须是 1');
      return stage==='atlas_review'?JSON.stringify({reviews:[{id:1,issues}]}):
        decodeAtlasText(invoke.replace('"quote":"'+u.body+'"','"quote":"编造的引文"'),'extract',true);
    });
    expect(result).toMatchObject({failed:0,attempts:2,block:{approved:false,reviewed:true,issues}});
    expect(problems(result.block.items[0],u).join()).toContain('连续原文');
  });
  it('refuses duplicate, foreign, missing or malformed single review rows',async()=>{
    for(const reviews of [[{id:1,issues:[]},{id:2,issues:['被忽略的问题']}],[{id:1,issues:[]},{id:1,issues:[]}],
      [{issues:[]}],[{id:1,issues:[null]}],[{id:1,issues:['<script>']}],[{id:1,issues:['过'.repeat(501)]}]]){
      const result=await read(async stage=>stage==='atlas_review'?JSON.stringify({reviews}):extract);
      expect(result).toMatchObject({failed:1,block:{approved:false,reviewed:false}});
    }
  });
  it('does not carry a rejected item forward to a successful corrected attempt',async()=>{
    let first=true;
    const result=await read(async stage=>{
      if(stage==='atlas_review')return '{"reviews":[{"id":1,"issues":[]}]}';
      if(first){first=false;return extract.replace('person','unknown');}
      return extract;
    },true);
    expect(result).toMatchObject({failed:0,attempts:3,block:{approved:false,reviewed:true,items:[record]}});
  });
});
