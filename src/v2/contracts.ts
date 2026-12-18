// Internal records never cross the model boundary. Only projections may be sent.
export type StoryMinute = number;
export type Category = 'food' | 'conversation' | 'joke' | 'promise' | 'major' | 'rescue';
export type Ability = 'ordinary' | 'specialist' | 'perfect' | 'forgetful';
export interface Profile {
  from: StoryMinute;
  ability: Ability;
  specialty?: Category;
}
export interface Event {
  id: string;
  at: StoryMinute;
  account: string;
  tags: string[];
  causes: string[];
  source: string;
  due?: number;
  resolvedBy?: string;
  // An imported interval is not an exact timestamp. The original low endpoint
  // remains in at. Only an already replayed occurrence may carry these fields.
  evidence?: {
    recordId:string; title:string; origin:string; hi:number; precision:string;
    actors:string[]; affected:string[]; places:string[]; visibility:string; knowers:string[];
    channel?:string; channelNote?:string; anonymous?:true; unverified?:true;
    bootstrapPackId?:string; missingCauses:string[]; outcome:unknown[];
  };
}
export interface Change {
  source: string;
  at: StoryMinute;
  action: 'block' | 'release' | 'reinforce' | 'erase' | 'protect' | 'unprotect';
  target?: string;
}
export interface Fragment {
  id: string;
  owner: string;
  source: string; // acquisition event, not necessarily the underlying event
  learned: StoryMinute;
  category: Category;
  origin: 'observed' | 'heard' | 'inferred' | 'recorded';
  detail: string;
  gist?: string;
  protected?: boolean;
  private?: boolean;
  changes: Change[];
}
export interface Message {
  id: string;
  variant: string;
  text: string;
  role: 'user' | 'gm';
  originalHash?: string;
}
export interface ImportedHistory {
  mode:'review-only';
  version:string; branch:string; fingerprint:string; revision:number;
  player?:string;
  originDate:{y:number;m:number;d:number}|null;
  entities:{id:string;name:string;aliases:string[];kind:string}[];
  records:{id:string;kind:string;seq:number;refs:string[];bootstrap:boolean;packEvent?:string;changes:unknown[];disposition?:string}[];
  facts:[string,unknown][];
  panels:{floor:number;rows:{name:string;affinity:number;trust:number;bond:string}[]}[];
}
export interface World {
  schemaVersion: 1;
  pack: string;
  now: StoryMinute;
  messages: Message[];
  events: Event[];
  profiles: Record<string, Profile[]>;
  memories: Fragment[];
  imported?: ImportedHistory;
}
export interface Snapshot {
  world: string;
  branch: string;
  head: string;
  revision: number;
  fingerprint: string;
  state: World;
}
export interface Intent {
  operation: string;
  base: Snapshot;
  next: World;
}
export type Receipt = Pick<Snapshot, 'world' | 'branch' | 'fingerprint'> & {operation: string};
export class PhaseError extends Error {
  constructor(code: string) { super(code); this.name = 'PhaseError'; }
}
export function ensure(value: unknown, code: string): asserts value {
  if (!value) throw new PhaseError(code);
}

export function canonical(value:unknown) {
  return JSON.stringify(value, (_key, v) =>
    v && typeof v === 'object' && !Array.isArray(v)
      ? Object.fromEntries(Object.keys(v).sort().map(k => [k,v[k]])) : v);
}
