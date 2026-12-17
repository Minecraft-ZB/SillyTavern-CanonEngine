import {type Gate,type Scalar} from '../../core';

// Only a small, data-only expression language is recognised. A card never gets
// to run a function here. Unsupported expressions stay locked even in an else.
const protectedName=/__proto__|constructor|prototype|password|api.?key|token|cookie|credential|secret.?id|authorization|私钥|密码|密钥|凭据|令牌|session.?id/i;
const manual=(text:string):Gate=>({manual:text.replace(/\s+/g,' ').slice(0,260)||'未识别的条件'});
export function condition(expr:string):Gate{
  if(expr.length>1500||protectedName.test(expr)||/(?:sk-|ghp_)[\w-]{12,}|https?:\/\//i.test(expr))return manual('复杂或含敏感字段的条件');
  let rest=expr.trim(),nodes=0;
  function take(re:RegExp){
    const m=rest.match(re);if(m)rest=rest.slice(m[0].length).trimStart();return m;
  }
  function atom():Gate{
    if(++nodes>48)throw Error();
    if(take(/^!(?!=)/))return {not:atom()};
    if(take(/^\(/)){const g=or();if(!take(/^\)/))throw Error();return g;}
    const read=take(/^(?:getvar|getmessagevar)\(\s*(['"])(stat_data[.\[][^'"\\]+)\1\s*\)/i);
    let key=read?.[2]??take(/^stat_data(?:\.[\p{L}\p{N}_-]+|\[(?:\d+|"[^"\\]+"|'[^'\\]+')\])+/u)?.[0];
    if(!key)throw Error();
    key=key.replace(/\[(?:'([^']+)'|"([^"]+)"|(\d+))\]/g,(_,a,b,c)=>'.'+(a||b||c));
    const path=key.split('.').slice(1);
    if(!path.length||path.length>16||!path.every(k=>/^[\p{L}\p{N}_ -]{1,90}$/u.test(k)))throw Error();
    const op=take(/^(?:===|!==|==|!=|>=|<=|>|<)/)?.[0];
    if(!op)return {path,op:'===',value:true};
    const val=take(/^(true|false|-?\d+(?:\.\d+)?|"[^"\\\r\n]{0,100}"|'[^'\\\r\n]{0,100}')/);
    if(!val)throw Error();
    const value:Scalar=val[0].startsWith("'")?val[0].slice(1,-1):JSON.parse(val[0]);
    if(typeof value==='number'&&!Number.isFinite(value))throw Error();
    return {path,op,value};
  }
  function and():Gate{
    const all=[atom()];while(take(/^&&/))all.push(atom());return all.length===1?all[0]:{all};
  }
  function or():Gate{
    const any=[and()];while(take(/^\|\|/))any.push(and());return any.length===1?any[0]:{any};
  }
  try{const g=or();if(!rest)return g;}catch{/* Unrecognised syntax cannot open a gate. */}
  return manual(expr);
}
export type Portion={body:string;gate?:Gate};
export function manualOnly(g:Gate):boolean{
  return 'manual' in g||('not' in g?manualOnly(g.not):'all' in g?g.all.some(manualOnly):'any' in g&&g.any.some(manualOnly));
}
export type Reason='format'|'mechanism'|'unsafe'|'empty';
export type PreprocessOptions={allowNaturalUnlock?:boolean};
export type Result={portions:Portion[];reason?:Reason;changed?:boolean;warning?:string;unlockHints?:string[]};
const skip=(reason:Reason,warning?:string):Result=>({portions:[],reason,warning});
const placeholder=(s:string)=>!s.replace(/<\/?[\w.:\-\p{L}]+(?:\s*\/)?>/gu,'').replace(/^\s*(?:#{1,6}\s+.{0,90}|[-=*_─━\s]+)$/gm,'').trim();
const tag=/<\s*(script|style|iframe|UpdateVariable|JSONPatch|StatusPlaceHolder|StatusBar|status_current_variable|status|variableupdate|initvar)(?=[\s/>])[^>]*?(?:\/\s*>|>[\s\S]*?<\s*\/\s*\1\s*>)/gi;
const templateComment=/\{\{!--[\s\S]*?--\}\}|\{\{\/\/[\s\S]*?\}\}/g;
const sensitive=/data:\w+\/[^,]+;base64,|(?:sk-|ghp_|github_pat_)[a-z0-9_-]{16,}/i;
const marker=/\bstat_data\b|\bgetMvuData\b|\[InitVar\]|<\s*\/?\s*(?:UpdateVariable|JSONPatch|StatusPlaceHolder|StatusBar|status_current_variable|status|script|iframe|style)\b/i;
const logic=/\{\{(?!user\}\}|char\}\})|\{%|%\}|<%|%>|\b(?:getvar|setvar|setMvuData|insert_or_assign)\s*\(/i;
const naturalExpr=(expr:string,g:Gate)=>'manual' in g&&!/<%|\{%|\{\{|\b(?:stat_data|getvar|getmessagevar)\b|https?:\/\/|[><≥≤=!&|{}]/i.test(expr)&&!protectedName.test(expr);
function runPreprocess(title:string,content:string,legacy:boolean,options?:PreprocessOptions):Result{
  if(!content)return skip('empty');
  if(sensitive.test(content+' '+title)||logic.test(title))return skip('unsafe','含敏感字串或动态标题');
  let stripped=content.replace(tag,'\n').replace(/<!--[\s\S]*?-->/g,'\n');
  if(!legacy)stripped=stripped.replace(templateComment,'\n');
  const clean=stripped.trim();
  if(!clean)return skip('mechanism');
  const mechanic=/initvar|mvu[_ -]?(?:update|plot|init)|变量更新|变量列表|变量初始化|变量结构|变量格式|状态栏|行动选项|输出格式|提示词|系统指令|排版规则/i.test(title);
  const bio=/角色档案|人物设定|人物档案|角色设定|character[_ :]|<npc_|人物简介/i.test(title+' '+clean.slice(0,300));
  if((mechanic&&!bio&&(!/状态栏/i.test(title)||clean===content))||/^(?:---\s*)?(?:#*\s*)?(?:系统指令|变量输出边界|变量更新规则|变量输出格式(?:强调)?)\s*[:：]/.test(clean))return skip('mechanism');
  if(placeholder(clean))return skip('format');
  const declared=clean.match(/^(?:#{1,4}\s*)?(?:解锁条件|开放条件|unlock(?:\s+condition)?)\s*[:：]\s*([^\n]+)\n([\s\S]+)$/i);
  let unlockHints:string[]|undefined;
  let wrapDeclared=!!declared;
  if(declared&&!legacy){
    const rawExpr=declared[1].trim();
    const declaredGate=condition(declared[1]);
    if(naturalExpr(declared[1],declaredGate)){
      if(rawExpr)unlockHints=[rawExpr];
      if(options?.allowNaturalUnlock)wrapDeclared=false;
    }
  }
  if(!wrapDeclared&&!logic.test(clean)&&!marker.test(clean)){
    return {portions:[{body:clean}],changed:clean!==content,...(unlockHints?{unlockHints}:{})};
  }
  // Decode only standalone control tokens. Literal substitutions have no host value.
  const text=declared&&wrapDeclared?'{{#if '+declared[1]+'}}'+declared[2]+'{{/if}}':clean;
  const plain=text.replace(/\{%[-\s]*(if\s+|elif\s+|else\b|endif\b)([^%]*?)[-\s]*%\}/gi,
    (_,k,rest)=>'{{'+(k.trim().toLowerCase()==='elif'?'else if':k.trim())+' '+rest+'}}')
    .replace(/(\{\{#?if(?:::|\s+)\s*)\{\{\s*getvar::(stat_data\.[^{}]+)\}\}/gi,'$1$2');
  const stack:{prior:Gate[];current:Gate;closed:boolean}[]=[];
  const out:Portion[]=[];
  let broken=false,uncertain=false,removed=false;
  function add(text:string){
    const body=text.trim();
    if(!body||placeholder(body.replaceAll('〔动态值〕','')))return;
    if(logic.test(body)||marker.test(body)){removed=true;return;}
    const guards=stack.map(s=>s.current);
    out.push({body,...(guards.length?{gate:guards.length===1?guards[0]:{all:guards}}:{})});
  }
  const control=/<%([_=-]?)([\s\S]*?)[_\-]?%>|\{\{(?!user\}\}|char\}\})([^{}]*)\}\}/gi;
  let start=0,literal='';
  for(const token of plain.matchAll(control)){
    literal+=plain.slice(start,token.index);
    start=token.index!+token[0].length;
    const ejs=token[2]!==undefined;
    const code=(ejs?token[2]:token[3]).trim();
    if(ejs&&['=','-'].includes(token[1])||!ejs&&/^(?:getvar|getglobalvar|stat_data[.])/i.test(code)){
      literal+='〔动态值〕';continue;
    }
    add(literal);literal='';
    const branch=ejs?code.match(/^(\}\s*else\s+)?if\s*\(([\s\S]+)\)\s*\{\s*$/):
      code.match(/^(else\s*)?#?if(?:\s*::\s*|\s+)([\s\S]+)$/i);
    const last=stack.at(-1);
    if(branch){
      const g=condition(branch[2]);
      if('manual' in g)uncertain=true;
      if(branch[1]){
        if(!last||last.closed){broken=true;continue;}
        last.current={all:[...last.prior.map(not=>({not})),g]};last.prior.push(g);
      }else stack.push({prior:[g],current:g,closed:false});
      if(stack.length>16||stack.at(-1)!.prior.length>24)return skip('unsafe','条件过于复杂，需核对原书');
    }else if(ejs?/^}\s*else\s*\{$/.test(code):/^else$/i.test(code)){
      if(!last||last.closed){broken=true;continue;}
      last.current={all:last.prior.map(not=>({not}))};last.closed=true;
    }else if(ejs?/^};?$/.test(code):/^(?:\/if|endif)$/i.test(code)){
      if(!stack.pop())broken=true;
    }else broken=true;
  }
  add(literal+plain.slice(start));
  if(!out.length)return skip(marker.test(clean)?'mechanism':'unsafe','没有可安全分离的正文');
  const warning=broken||stack.length||removed?'存在无法安全还原的动态结构，整条仅供核对':uncertain?'有未识别的解锁条件，相关内容保持锁定':undefined;
  const merged=new Map<string,Portion>();
  for(const p of out){
    if(broken||stack.length||removed)p.gate=manual('请在原书核对动态结构');
    const key=JSON.stringify(p.gate||null);
    const prev=merged.get(key);
    if(prev)prev.body+='\n'+p.body;else merged.set(key,p);
  }
  return {portions:[...merged.values()],changed:true,warning,...(unlockHints?{unlockHints}:{})};
}
export function preprocessLegacy(title:string,content:string):Result{
  return runPreprocess(title,content,true);
}
export function preprocess(title:string,content:string,options?:PreprocessOptions):Result{
  return runPreprocess(title,content,false,options);
}
