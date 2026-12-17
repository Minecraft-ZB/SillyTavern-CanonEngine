/** Authoring metadata. Never part of a prompt, event identity or extraction cache. */
export const storyLabels={main:'主线',side:'支线',past:'人物往事',fiction:'虚构作品',rule:'世界规则',unknown:'待确认'} as const;
export type StoryKind=keyof typeof storyLabels;
export type StoryReality='canon_present'|'canon_past'|'in_world_fiction'|'dream_vision'|'hypothetical';
export type StoryDomain='plot_beat'|'world_rule'|'entity'|'relation'|'secret';
export type StoryTrackKind='main'|'side'|'companion'|'seasonal_daily'|'backstory'|'unclassified';
export interface StoryClass {kind:StoryKind;reason:string;manual?:boolean;reality?:StoryReality;domain?:StoryDomain;trackKind?:StoryTrackKind}
type Row={title:string;summary:string;editNote?:string;timeNote?:string;story?:StoryClass};
type Source={heading:string;body:string;quote?:string;route?:boolean;itemKind?:string};
const defaults:Record<StoryKind,{reality:StoryReality;domain:StoryDomain;trackKind:StoryTrackKind}>={
  main:{reality:'canon_present',domain:'plot_beat',trackKind:'main'},
  side:{reality:'canon_present',domain:'plot_beat',trackKind:'side'},
  past:{reality:'canon_past',domain:'plot_beat',trackKind:'backstory'},
  fiction:{reality:'in_world_fiction',domain:'plot_beat',trackKind:'unclassified'},
  rule:{reality:'canon_present',domain:'world_rule',trackKind:'unclassified'},
  unknown:{reality:'canon_present',domain:'plot_beat',trackKind:'unclassified'},
};
const verdict=(kind:StoryKind,reason:string,extra?:Partial<Pick<StoryClass,'reality'|'domain'|'trackKind'>>):StoryClass=>
  ({kind,reason,...defaults[kind],...extra});
const side=/支线|可选(?:事件|任务|剧情)|伴星|同伴(?:剧情|任务|故事)|(?:人物|角色|个人)故事|番外|外传|后日谈|サブ(?:クエスト|ストーリー)|\b(?:optional (?:event|quest)|side[ _-]?(?:story|quest)|companion (?:story|quest)|character story|epilogue)\b/i;
const companion=/伴星|同伴(?:剧情|任务|故事)|(?:人物|角色|个人)故事|\b(?:companion (?:story|quest)|character story)\b/i;
const past=/人物往事|过往经历|童年经历|前史|昔日经历|身世回顾|过去的经历|バックストーリー|\b(?:backstory|flashback|early life|personal history)\b/i;
const profile=/角色(?:档案|资料|小传|传记|生平)|人物(?:档案|资料|小传|传记|生平)|<Character(?:[ _>:-])|\b(?:character[ _-](?:profile|bio|sheet)|biography|dossier)\b/i;
const chapter=/<Story[ _>:-]|主线(?:事件|剧情|任务)?|原作(?:剧情|事件)|章节(?:目标|梗概|标题)|剧情大纲|第[零〇一二三四五六七八九十百千万\d]+[章回幕]|メインストーリー|\b(?:main (?:plot|story|quest|event)|canon event|chapter\s*\d+|episode\s*\d+|act\s*\d+)\b/i;
const internal=/书中书|剧中剧|戏中戏|故事中的故事|(?:游戏|卡片|卡|作品|世界|设定)内(?:的)?(?:虚构)?(?:作品|小说|戏剧|漫画|电影|剧本|故事|游戏|童话|寓言|动画|绘本|歌剧|传说|神话)|虚构(?:作品|小说|戏剧|电影|剧本|游戏|童话|寓言|动画|绘本|歌剧|传说|神话)|(?:电子|桌上|桌面|卡牌|卡内|掌机|街机|棋牌|网络|文字|角色扮演|小)游戏|(?:民间|当地|古老|世界内|睡前|儿童|虚构)?(?:童话|寓言|绘本|歌剧)(?:故事|集|作品|情节|节选)?|(?:世界内|设定内|虚构|民间|当地)(?:动画|传说|神话)(?:故事|作品|情节|节选)?|(?:动画|绘本)(?:片|作品|短片|剧|集|故事)|(?:动画|传说|神话)\s*《|(?:传说|神话)(?:故事|节选|内情节|剧本|集)|小说(?:节选|内情节|正文|梗概)|作中作|劇中劇|\b(?:in[ -](?:world|universe|game) (?:book|novel|fiction|play|movie|film|story|game|tale|fable|anime|animation|picture book|opera|legend|myth)|fictional (?:book|novel|play|movie|game|tale|fable|legend|myth)|(?:video|board|card|tabletop|mini)[ -]?game|fairy[ -]?tale|fable|story within a story|novel excerpt)\b/i;
const workType=/(?:^|\n)\s*[-#>*\s]*(?:类型|类别|种类|体裁|type|genre)\s*[:：]\s*(?:[\p{Script=Han}]{0,8}(?:小说|漫画|戏剧|舞台剧|电影|剧本|童话集|童话|寓言|动画片|动画|绘本|歌剧|传说|神话|游戏)|(?:web |fictional |video |board |card |tabletop |mini |fairy )?(?:novel|play|film|comic|movie|game|tale|fable|anime|animation|picture book|opera|legend|myth)\b)/iu;
const dream=/梦境|噩梦|幻梦|模拟体验|梦中(?:世界|情节|场景|景象|经历)|\b(?:dream(?:scape|world| sequence)?|nightmare|hallucination|simulated experience|simulation)\b/i;
const dreamType=/(?:^|\n)\s*[-#>*\s]*(?:类型|类别|种类|体裁|type|genre)\s*[:：]\s*(?:[\p{Script=Han}]{0,8}(?:梦境|噩梦|幻梦|模拟体验)|(?:dream|nightmare|simulation)\b)/iu;
const dreamWake=/醒来|苏醒|惊醒|脱离梦境|离开梦境|退出模拟|返回现实|回到现实|\b(?:wakes? up|awakens?|exits? (?:the )?(?:dream|simulation)|returns? to reality)\b/i;
const ruleTopic=/规则|制度|机制|条例|公约|禁令|习俗|常设|保留条件|准入条件|开放条件|研究条件|交易规则|盘后|权限|\b(?:rules?|policies|policy|regulation|protocol|laws?|taboo|custom)\b/i;
const ruleModal=/经常|必须|仅在|允许|禁止|不得|得以保留|长期|周期|每日|每周|每月|每年|一律|凡是|规定|\b(?:always|must|only when|never|prohibited|forbidden|allowed|required|shall|daily|weekly|long[ -]term)\b/i;
const realAction=/(?:阅读|读完|翻阅|借阅|借出|撰写|续写|写下|出版|署名|创作|出售|购买|买下|捡到|拾取|发现|收到|排练|彩排|登台|观看|演出|讨论|调查|讲述|谈起|回忆起|追问|查阅|目睹|见证|进入回忆|返回现实)|\b(?:reads?|writes?|publishes?|rehearses?|performs?|buys?|finds?|discusses?|recalls?|witnesses?)\b/i;
// An adaptation can name all its real scenes after the source novel's chapters.
// Book title punctuation and a chapter number alone say nothing about nesting.
const explicitFiction=/^[【\[]?(?:小说内|书中(?:情节|剧情|故事)|剧中(?:情节|剧情)|虚构剧情|作品内|小说节选|游戏内(?:情节|剧情|故事)|梦境(?:情节|剧情|内容)|噩梦(?:情节|剧情|内容)|幻梦(?:情节|剧情|内容)|模拟体验(?:情节|剧情|内容))/;
const normalize=(s:string)=>s.normalize('NFKC').trim();
const word=(s:string)=>normalize(s).toLowerCase().replace(/[^\p{L}\p{N}]/gu,'');
const workAction=/(?:阅读|读完|翻阅|借阅|借出|撰写|续写|写下|出版|创作|购买|出售|签售|排练|彩排|出演|演出|登台|观看|讨论|游玩|试玩|通关|体验|玩(?!家)|reads?|writes?|buys?|publishes?|rehearses?|performs?|plays?).{0,18}(?:《|本书|书籍|小说|电影|话剧|剧本|游戏|童话|寓言|动画|绘本|歌剧|梦境|模拟|novel|book|movie|play|game|opera|anime\b)/i;

// A memory sequence can have separate rows for entering it, the events in
// the subject's life and returning to the present. Only the middle is past.
function inMemory(header:string,text:string,body:string){
  if(!/记忆中|回忆中|幻梦调查|追溯.{1,10}(?:身世|过往)|inside .{0,25}memor(?:y|ies)/i.test(header)||
     /调查|在场|亲眼|看见|见证|醒来|苏醒|回到|离开幻|记忆中|回忆中|幻梦中|转述|讲述/.test(text))return false;
  const at=body.search(/(?:在|进入|他的|她的).{0,10}(?:记忆中|回忆中)|inside .{0,25}memor(?:y|ies)/i);
  if(at<0)return false;
  const memory=body.slice(at,at+700).split(/醒来|苏醒|回到现实|离开回忆|\n\s*(?:::|##|> )/)[0];
  for(let i=0;i+6<=Math.min(300,text.length);i++)if(memory.includes(text.slice(i,i+6)))return true;
  return false;
}

// Use only the matching section. A chapter can contain both a required
// investigation and a completely optional outing, or quote a novel in full.
function section(title:string,text:string,quote:string,body:string){
  let at=quote.length>=4?body.indexOf(quote):-1;
  if(at<0&&title.length>=3)at=body.indexOf(title);
  if(at<0){
    // Old reference lines retain a paraphrase but not the original quote.
    for(const s of text.split(/[，。；、：,:;？！\n]/)){
      if(s.trim().length<6)continue;
      at=body.indexOf(s.trim());
      if(at>=0)break;
    }
  }
  const headers=Array.from(body.matchAll(/^[ \t:*#>\-]*(?:\d+[.、)．]\s*)?(?:[【\[(]\s*)?(主线(?:剧情|事件|任务)?|原作(?:剧情|事件)|支线(?:事件|剧情|任务)?|可选任务|番外|外传|伴星|后日谈事件|过往经历|近期经历|人物往事|当前状态|小说节选|书中情节|梦境(?:情节|内容)|main (?:story|event|quest)|side[ -]?(?:quest|story)|flashback|backstory|novel excerpt|epilogue)[ \t#]*\d*[ \t]*(?:[:：】\])]|$)[ \t]*([^\n\r]{0,110})/gim));
  const target=word(title);
  const exact=headers.find(h=>h[2]&&word(h[2])===target);
  return (exact??(at>=0?headers.filter(h=>h.index!<=at).at(-1):undefined))?.[1]??'';
}

export function classifyStory(row:Row,source?:Source):StoryClass{
  if(row.story&&Object.hasOwn(storyLabels,row.story.kind))return row.story;
  const title=normalize(row.title),head=normalize(source?.heading||'');
  const body=normalize(source?.body||''),note=row.editNote||'';
  const current=realAction.test(title);
  const text=normalize(row.summary.replace(/^原作参考（[^\n]*\n/u,''));
  const at=section(title,text,normalize(source?.quote||''),body);
  const bodyHead=body.slice(0,2000),firstLine=body.split('\n',1)[0];
  const fictionSource=internal.test(head)||workType.test(bodyHead)||internal.test(firstLine);
  const dreamHit=dream.test(head)||dream.test(at)||dream.test(firstLine)||dream.test(title)||dreamType.test(bodyHead);
  if(explicitFiction.test(title)||at==='书中情节'||internal.test(at)||/明确为虚构|非实际事件.{0,12}小说|虚构小说.{0,72}非实际事件/.test(note))
    return verdict('fiction','标题、所在小节或已有编排说明明确这是作品内部的情节。',!fictionSource&&dreamHit?{reality:'dream_vision'}:undefined);
  if(fictionSource&&!workAction.test(title))return verdict('fiction','来源标注为世界内作品，情节只保留为作品资料。');
  if(internal.test(title)&&!current&&!workAction.test(title))return verdict('fiction','本条标题指向作品内部的剧情。');
  if(dreamHit&&!fictionSource&&!current&&!workAction.test(title)&&!dreamWake.test(title))
    return verdict('fiction','标题、所在小节或来源指向梦境、幻象或模拟体验，不作为现实事件。',{reality:'dream_vision'});
  if(fictionSource&&workAction.test(title))return verdict('unknown','涉及现实中的创作、阅读、游玩或演出，不能把整段作品情节当作行动。');
  if(source?.itemKind==='rule')return verdict('rule','条目来源标记为世界规则，作为常设规则保留。');
  if(/近期经历|当前状态/.test(at)||profile.test(head+' '+body.slice(0,130))&&/近况|近期|目前|平时|日常习惯/.test(title))
    return verdict('unknown','人物近况或日常状态，缺少作为必经剧情的依据。');
  if(!current&&inMemory(row.summary.split('\n',1)[0],text,body))
    return verdict('past','原作前提和对应原文指向记忆中的人生经历，场外的见证和回归仍可作为剧情。');
  const inChapter=chapter.test(at);
  if(past.test(at)||(!inChapter&&(past.test(head)||/世界历史|历史年表|背景故事|前情回顾/.test(head)))||
    /非现实当下|仅为过去|只属往事|保留旧事时间/.test(note)||(!current&&!inChapter&&(
    /^(?:回忆(?!起)|追忆|前情|童年|幼年|昔日|往事|倒叙|早年|少年时代|前史|闪回|人物生平|回顾|忆起)/.test(title)||
    past.test(title)||
    /原文时距推定/.test(row.timeNote||'')&&/(?:年|月|周|天|日)前|\bago\b/i.test(title+' '+text.slice(0,60)))))
    return verdict('past','来源或时间依据指向已发生的经历，不能再要求角色经历一次。');
  if(profile.test(head+' '+body.slice(0,140))&&!inChapter){
    const bioScope=head+' '+title+' '+text.slice(0,200)+' '+at;
    if(/往事|生平|过往经历|早年|童年|幼年|少年时代|生前|传记|小传|个人经历|身世回顾|biography|backstory|early life/i.test(bioScope)||/年前|岁时|小时候/.test(title))
      return verdict('past','出自人物生平或过往档案，作为人物背景保留。');
    return verdict('unknown','来自人物档案，未找到独立的主线动作。');
  }
  if(side.test(head)&&!(chapter.test(head)&&inChapter)||side.test(at)||/^(?:支线|可选任务|番外|伴星|外传|后日谈|side[ _-]?(?:story|quest)\b)/i.test(title)||
     /^原作参考（原作进程·本章伴星/.test(row.summary)){
    const isCompanion=companion.test(head+' '+at+' '+title)||/^原作参考（原作进程·本章伴星/.test(row.summary);
    return verdict('side',/后日谈|epilogue/i.test(head+' '+at)?'原文标为后日谈，建议单列，是否必经仍可调整。':'条目或本段明确标注支线、外传或可选任务。',isCompanion?{trackKind:'companion'}:undefined);
  }
  if(!at&&/(?:^|\n)[ \t:#*\d.、-]*后日谈事件/.test(body)&&!body.includes('主线事件'))
    return verdict('side','该章节只列出后日谈，建议单列。');
  if(inChapter||chapter.test(head)||chapter.test(title)||/<Story[ _>:-]|章节核心目标/.test(body)){
    if(/(?:目标|梗概).{0,90}支线/.test(body)&&body.split('\n').some(l=>{
      const phrase=/[「“"]([^”」"]{3,36})[」”"]的?支线/.exec(l)?.[1];
      if(!phrase)return false;
      for(let i=0;i+4<=phrase.length;i++)if(title.includes(phrase.slice(i,i+4)))return true;
      return false;
    }))return verdict('unknown','章节目标称此处为支线，但事件编排包含主线步骤。请保留通向后续的线索。');
    return verdict('main',inChapter?'所对应的小节明确标注主线或原作事件。':'来自剧情章节，未见独立支线、档案或作品内情节标记。');
  }
  if((source?.route||/^原作参考（原作进程/.test(row.summary))&&!profile.test(head))
    return verdict('main','已有原作进程标记，分类依据有限，可按原文调整。');
  const ruleText=head+' '+title+' '+text+' '+body.slice(0,600);
  if(ruleTopic.test(ruleText)&&ruleModal.test(ruleText))
    return verdict('rule','条目未见单次剧情或章节标记，且包含常设规则与约束表述，作为世界规则保留。');
  return verdict('unknown','未找到可靠的主线、支线、人物往事、世界规则或作品内情节标记。');
}

/** A saved sequence is historical evidence. Do not reclassify it on replay.
 * An untyped row keeps its prior behaviour except for explicit in-world fiction. */
export function drivesStory(row:Row){
  return row.story?row.story.kind==='main':classifyStory(row).kind!=='fiction';
}
export function sameWorld(a:Row,b:Row){
  return (classifyStory(a).kind==='fiction')===(classifyStory(b).kind==='fiction');
}
