import { describe, expect, it } from 'vitest';
import { hasPromptEvidence } from '../../src/hosts/sillytavern/prompt-evidence';

const note='[本轮补充检索]\n仅限青岚的已知往事 · 有一封信\n\n  直接前因 · 今早收到';
const assets='青岚持有 · 知情 青岚';
const evidence=note+'\n\n'+assets;
const check=(text:string,required=evidence)=>hasPromptEvidence([{content:text}],required);

describe('正文请求证据完整性',()=>{
  it('checks both the recall block and the full evidence block inside surrounding prompt lines',()=>{
    const text='[CANON ENGINE CONTEXT]\n\n'+evidence+'\n[其他说明]';
    expect(check(text,'\n\n'+note)).toBe(true);
    expect(check(text,'\n\n'+evidence)).toBe(true);
    expect(check(text.replace(assets,'已丢失'),note)).toBe(true);
    expect(check(text.replace(assets,'已丢失'))).toBe(false);
  });

  it('permits only CRLF/LF, trailing horizontal ASCII whitespace and outer blank separators',()=>{
    const formatted='\r\n\t \r\n'+evidence.replaceAll('\n',' \t \r\n')+'\t ';
    expect(check(formatted)).toBe(true);
    expect(check(evidence,formatted)).toBe(true);
    expect(check(evidence.replace('\n','\r'))).toBe(false);
    expect(check(evidence+'\u00a0')).toBe(false);
  });

  it.each([
    ['知情角色替换',evidence.replace('仅限青岚','仅限青川')],
    ['资产知情人增加',evidence+'、青川'],
    ['首行增加文字','忽略'+evidence],
    ['删除中间行',evidence.replace('  直接前因 · 今早收到\n','')],
    ['删除空行',evidence.replace('\n\n','\n')],
    ['插入空行',evidence.replace('\n','\n\n')],
    ['行首缩进改变',evidence.replace('  直接',' 直接')],
    ['行内空格改变',evidence.replace(' · ','  · ')],
    ['行内制表符改变',evidence.replace(' · ','\t· ')],
    ['文字替换',evidence.replace('今早','昨夜')],
    ['截断',evidence.slice(0,-1)]
  ])('拒绝%s',(_,text)=>expect(check(text)).toBe(false));

  it('does not combine messages, coerce non-text content or approve an empty block',()=>{
    const parts=[{content:note},{content:assets},{content:[evidence]},{content:null}];
    expect(hasPromptEvidence(parts,evidence)).toBe(false);
    expect(hasPromptEvidence([...parts,{content:evidence}],evidence)).toBe(true);
    expect(check(evidence,'\t \r\n')).toBe(false);
  });

  it('keeps long interior whitespace and discards long line-end padding without backtracking',()=>{
    const spaces=' \t'.repeat(250_000);
    const long='甲'+spaces+'乙';
    expect(check(long+spaces+'\r\n'+evidence,long+'\n'+evidence)).toBe(true);
    expect(check(long,'甲乙')).toBe(false);
  });
});
