import type { OverviewNode } from './overview-model';
import type { PlayLink } from './alignment';

export type Verdict = {
  playId:string; kind:'match'|'partial'|'diverged'|'aside'|'uncertain'; originalId?:string;
  reason:string; playQuote?:string; originalQuote?:string;
  impact?:string;
  impactQuote?:string;
  impactSource?:'summary'|'reply'|'followup';
  playSource?:'reply'|'summary';
  originalSource?:'source';
};
export type StoryCase = {
  link:PlayLink;
  // Relevant excerpts of the selected, visible replies only. Never reasoning or raw card data.
  excerpt:string;
  intent?:string;
  followup?:string;
  hints?:string[];
  preferred?:string[];
};
export type StoryContext = {
  original:OverviewNode[];
  causes:{from:string;to:string;note?:string}[];
  played:StoryCase[];
  sources?:Map<string,string>;
  lookahead?:number;
};
export type PromptMessage = {role:string;content:string};
export type ReviewBatch = {
  ids:string[];
  messages:PromptMessage[];
  /** Maps local, 1-based prompt numbers to the original events in this request. */
  references?:string[];
};
export type ReviewPlan = {
  total:number; groups:number; maximum:number; characters:number;
  saved:number; pending:number; skipped:number;
  recheck?:number; reasons?:string[]; sourceCount?:number; sourceWarning?:string;hasRecords?:boolean;
  models:{id:string;label:string}[]; model:string;
};
export type ReviewProgress = {
  done:number; total:number; requests:number; maximum:number; stage:string;
};
export type ReviewResult = {saved:number; uncertain:number; failed:number; message:string};
export interface AlignmentReview {
  plan():ReviewPlan;
  run(model:string,signal:AbortSignal,update:(p:ReviewProgress)=>void):Promise<ReviewResult>;
  undo():Promise<void>;
  deferPending?():Promise<void>;
}
