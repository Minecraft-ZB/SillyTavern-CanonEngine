import { redactDiagnostic } from '../runtime/diagnostics';

// An impact may be reused as story context. Check reads too, including imported chats.
export function alignmentImpact(raw:unknown){
  if(typeof raw!=='string')return;
  const s=raw.replace(/\s+/g,' ').trim();
  if(!s||s.length>120||/[<>{}\x60\p{Cc}]/u.test(s)||redactDiagnostic(s)!==s)return;
  return s;
}
