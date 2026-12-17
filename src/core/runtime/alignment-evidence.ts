import {hashObject} from '../domain/util';
import type {OverviewNode} from '../ui/overview-model';
import type {StoryCase} from '../ui/alignment-review';
import type {CheckedVerdict} from './alignment-marks';

// Only match a scene within its recorded book, entry and part. A shared book
// label is not sufficient. Many ordered scenes can originate in a single part.
function terms(raw:string){
  const out=new Set<string>();
  for(const token of raw.normalize('NFKC').toLowerCase().match(/[\p{L}\p{N}]+/gu)||[]){
    if(/[\p{Script=Han}\p{Script=Katakana}\p{Script=Hiragana}\p{Script=Hangul}]/u.test(token)){
      for(let i=1;i<token.length;i++)out.add(token.slice(i-1,i+1));
    }else if(token.length>2)out.add(token);
  }
  return out;
}
function shared(a:Set<string>,b:Set<string>){
  let n=0;
  for(const t of a)if(b.has(t))n++;
  return n;
}
function body(n:OverviewNode){return n.summary.replace(/^原作参考（[^\n]+）\n/,'').slice(0,800)}
type Segment={text:string;terms:Set<string>};
function segments(raw:string):Segment[]{
  return raw.split(/\n+|(?<=[。！？.!?])\s*/u)
    .map(s=>s.trim().replace(/^[-*•]\s*/,''))
    .filter(s=>s.length>=6&&s.length<=600&&!/[<>{}⟨⟩]|^(?:#+|\[|【|::|目标\d|地点\/环境|主角状态|伴随NPC|指引行为|描写重点|执行引导|必然触发)/.test(s))
    .map(text=>({text,terms:terms(text)}));
}

/** Anchor quoted/summarised sentences first. Leave ambiguous fragments out;
 * only attach neighbouring context close to a strong local anchor. */
export function sourcePassages(original:OverviewNode[],books?:Map<string,string>){
  const passages=new Map<string,Segment[]>();
  if(!books?.size)return passages;
  const groups=new Map<string,OverviewNode[]>();
  for(const n of original)if(n.source&&books.has(n.source)){
    if(!groups.has(n.source))groups.set(n.source,[]);
    groups.get(n.source)!.push(n);
  }
  for(const [label,nodes] of groups){
    const pieces=segments(books.get(label)!);
    const ranked=nodes.filter(n=>n.rank);
    const scenes=(ranked.length?ranked:nodes).map(n=>({n,words:terms(body(n)+' '+n.title)}));
    const owners=pieces.map(p=>{
      let best=0,owner:OverviewNode|undefined;
      for(const {n,words} of scenes){
        const score=shared(p.terms,words);
        if(score<3||score<Math.min(9,p.terms.size*.42))continue;
        if(score>best){owner=n;best=score;}else if(score===best)owner=undefined;
      }
      return owner;
    });
    pieces.forEach((p,i)=>{
      let n=owners[i];
      if(!n&&ranked.length){
        const prev=owners.slice(Math.max(0,i-4),i).reverse().find(Boolean);
        const next=owners.slice(i+1,i+5).find(Boolean);
        if(prev&&(!next||prev===next||next.rank===prev.rank!+1))n=prev;
      }
      if(!n||n.phase==='next'||n.phase==='pending')return;
      if(!passages.has(n.id))passages.set(n.id,[]);
      passages.get(n.id)!.push(p);
    });
  }
  return passages;
}

// Detect an observable change or a realised consequence, not a mere mention of
// a character. Never turn these multilingual clues directly into a verdict.
const state=/失去|丧失|剥夺|废除|剥离|丧命|死亡|阵亡|身亡|重伤|断肢|失明|失忆|背叛|叛逃|倒戈|退队|离队|脱离(?:组织|队伍)|逐出|被捕|被俘|被封印|封印了|解除封印|被任命|接任|继任|复活|复明|恢复(?:了)?(?:能力|力量|记忆|意识|视觉)|重获|觉醒了?|学会了|吸尽|夺取|汲取|劣化|能力.{0,6}(?:消失|改变|转移|恢复)|获得.{0,10}(?:身份|技能|魔法|能力|力量|权限)|\b(?:lost|loses?|stripped of|unable to|permanently|died|killed|betrayed|exiled|blinded|resigned|revived|regained|transferred|replaced|defected|joined|left the party)\b|失った|を失い|死亡した|힘을 잃/iu;
const consequence=/代替|替代|接替|顶替|改由|转而由|错过|未能赴约|约定.{0,6}(?:过时|作废|取消|未到)|无法再|再也无法|不再能|被迫|不得不|因此|从此|导致|致使|取而代之|由此|只好独自|instead of|in place of|no longer|as a result|forced to|代わりに/iu;
const sceneCue=/约定|会合|汇合|赴约|代替|同(?:行|频)|信物|受托|解锁|幻(?:影|象)|屏障|调查|失联|失踪|约好|集结|护送|启程|返程|抵达|交付|委托|线索|clue|quest|arriv|rendezvous|deliver|escort|meet(?:ing)?\b/iu;
const describe=(p:StoryCase)=>p.link.play.title+' '+p.link.play.summary.slice(0,440);
export type CaseInfo={floor:number; actors:string[]; ordinal:number; facts:string[]};
type Related={item:StoryCase;support:string;score:number};
function related(i:number,played:StoryCase[],info:Map<string,CaseInfo>,words:Set<string>[],change:boolean){
  const a=info.get(played[i].link.play.id)!;
  const best:Related[]=[];
  for(let j=Math.max(0,i-30);j<=Math.min(i+72,played.length-1);j++){
    if(i===j)continue;
    const item=played[j],b=info.get(item.link.play.id)!;
    if(a.floor===b.floor||!Number.isFinite(b.floor))continue;
    const text=describe(item);
    const effect=consequence.test(text),alter=state.test(text);
    if(!effect&&!alter)continue;
    const common=shared(words[i],words[j]);
    // A single ubiquitous player is insufficient to link scenes.
    const same=a.actors.filter(x=>b.actors.includes(x)).length;
    if(common<2&&same<2||common<4&&!same||!change&&!effect&&common<5)continue;
    const support='经历 #'+b.floor+'「'+item.link.play.summary.replace(/\s+/g,' ').slice(0,195)+'」';
    best.push({item,support,score:Math.min(common,10)+Math.min(2,same)*2+(effect?8:0)+(j>i?3:0)-Math.abs(i-j)*.065});
  }
  const floors=new Set<number>();
  return best.sort((a,b)=>b.score-a.score).filter(x=>{
    const floor=info.get(x.item.link.play.id)!.floor;
    if(floors.has(floor))return false;
    floors.add(floor);return true;
  }).slice(0,3);
}

export function reviewEvidence(original:OverviewNode[],played:StoryCase[],info:Map<string,CaseInfo>,books?:Map<string,string>){
  const passages=sourcePassages(original,books);
  const sources=new Map<string,string>(),pick=new Map<string,Map<Segment,number>>();
  const eligible=original.filter(n=>n.phase!=='next'&&n.phase!=='pending');
  const order=eligible.filter(n=>n.rank);
  const termsByScene=new Map(eligible.map(n=>[n.id,terms(n.title+' '+body(n))]));
  const words=played.map(p=>terms(describe(p)));
  const floorOf=(p:StoryCase)=>info.get(p.link.play.id)!.floor;
  const behind:number[]=[],ahead:number[]=[];
  for(let i=0,j=played.length-1,lo=0,hi=0;i<played.length;i++,j--){
    behind[i]=lo; ahead[j]=hi;
    if(played[i].link.kind!=='guess')lo=played[i].link.original?.rank??lo;
    if(played[j].link.kind!=='guess')hi=played[j].link.original?.rank??hi;
  }
  function inspect(i:number,prior?:CheckedVerdict){
    const p=played[i],l=p.link,s=describe(p),clues=info.get(l.play.id)!;
    const hints:string[]=[];
    const hasChange=state.test(s)||consequence.test(s)||/(?:吸收|转移|吸入).{0,10}(?:魔力|能力|力量|能量|共鸣力|法力)/u.test(s);
    const ambiguous=l.ai&&l.unclear;
    const subject=words[i];
    const extra=terms(p.excerpt.slice(0,560));
    const near=order.length?order.filter(n=>(!behind[i]||n.rank!>=behind[i]-1)&&(!ahead[i]||n.rank!<=ahead[i]+1)):eligible;
    const top:{n:OverviewNode;score:number;exact:number}[]=[];
    // Do not turn lexical similarity into a stored match. These are local
    // retrieval suggestions that still require two-sided evidence.
    const rawMatches:{n:OverviewNode;piece:Segment;score:number}[]=[];
    for(const n of near){
      const plain=shared(subject,termsByScene.get(n.id)!);
      let score=plain;
      for(const piece of passages.get(n.id)||[]){
        const direct=shared(subject,piece.terms);
        const strength=direct+.65*Math.min(8,shared(extra,piece.terms));
        if(direct>=2&&strength>=4)rawMatches.push({n,piece,score:strength});
        score=Math.max(score,strength);
      }
      if(score>=3)top.push({n,score,exact:plain});
    }
    top.sort((a,b)=>b.score-a.score);
    const first=top[0];
    if(ambiguous)hints.push('上次待判断');
    if(l.ai&&l.kind==='match'&&l.original&&!l.original.rank&&first?.n.rank&&first.exact>=4)hints.push('补充资料可能对应有编号的幕');
    if(l.kind==='aside'&&l.ai){
      if(hasChange)hints.push('人物状态或行动条件变化');
      const objective=/打听|问路|带路|位置|线索|寻人|方位|way to|directions? to/iu.test(s);
      const everyday=/午饭|晚饭|吃什么|点餐|洗澡|就寝|lunch|dinner|breakfast/iu.test(l.play.title);
      if(first&&(!everyday||objective)&&(first.exact>=9||sceneCue.test(l.play.title)&&first.score>=5||first.score>=7&&first.exact<4||
        objective&&first.score>=3))
        hints.push('插曲与原作有重合');
    }
    const relatedItems=hasChange||ambiguous||sceneCue.test(s)?related(i,played,info,words,hasChange):[];
    const followup=relatedItems.map(r=>r.support);
    if(clues.facts.length&&Number.isFinite(floorOf(p)))
      followup.unshift('回复 #'+floorOf(p)+'「'+clues.facts.join(' ').slice(0,190)+'」');
    if(followup.length)p.followup=followup.join('\n');
    const evidence=relatedItems.filter(r=>floorOf(r.item)>floorOf(p)&&consequence.test(describe(r.item))&&r.score>=16);
    const reviewed=hashObject(['linked-186',hasChange?evidence.map(r=>r.item.link.play.id):[]]);
    if(prior?.reviewed&&prior.reviewed!==reviewed&&hasChange&&evidence.length&&l.ai)
      hints.push('后文出现新的实际后果');
    if(hints.length)p.hints=hints;
    const preferred=[...top.slice(0,2).map(x=>x.n.id),...(l.original?[l.original.id]:[])];
    if(preferred.length)p.preferred=[...new Set(preferred)];
    function select(){
      for(const {n,piece,score} of rawMatches){
        if(!p.preferred?.includes(n.id))continue;
        if(!pick.has(n.id))pick.set(n.id,new Map());
        const map=pick.get(n.id)!;
        map.set(piece,Math.max(map.get(piece)||0,score+(hints.includes('插曲与原作有重合')?5:0)));
      }
    }
    return {hints,reviewed,select,relatedIds:relatedItems.map(r=>r.item.link.play.id)};
  }
  function finish(){
    for(const [id,ranked] of pick){
      const kept:Segment[]=[];
      for(const [part] of [...ranked].sort((a,b)=>b[1]-a[1])){
        if(kept.reduce((s,p)=>s+p.text.length+1,0)+part.text.length<=540)kept.push(part);
      }
      const passage=passages.get(id)!.filter(p=>kept.includes(p)).map(p=>p.text).join('\n');
      if(passage)sources.set(id,passage);
    }
    return sources;
  }
  return {inspect,finish};
}
