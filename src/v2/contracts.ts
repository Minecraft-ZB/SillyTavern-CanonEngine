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
  origin: 'observed' | 'heard' | 'inferred';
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
}
export interface World {
  schemaVersion: 1;
  pack: string;
  now: StoryMinute;
  messages: Message[];
  events: Event[];
  profiles: Record<string, Profile[]>;
  memories: Fragment[];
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
