// ST may convert CRLF and strip spaces/tabs at line ends. Scan each suffix
// once: a whitespace run followed by text must not trigger regex backtracking.
function evidenceLines(text:string){
  const lines=text.split('\n');
  for(let i=0;i<lines.length;i++){
    const line=lines[i];
    let end=line.length;
    if(i<lines.length-1&&line.endsWith('\r'))end--;
    while(end&&(line[end-1]===' '||line[end-1]==='\t'))end--;
    if(end!==line.length)lines[i]=line.slice(0,end);
  }
  return lines;
}

/** The entire block must occur on contiguous, complete lines in one message. */
export function hasPromptEvidence(messages:readonly {content:unknown}[],required:string){
  const lines=evidenceLines(required);
  // The injected block starts with blank separator lines, which ST can trim.
  let first=0,end=lines.length;
  while(first<end&&!lines[first])first++;
  while(end>first&&!lines[end-1])end--;
  if(first===end)return false;
  const block='\n'+lines.slice(first,end).join('\n')+'\n';
  return messages.some(m=>typeof m.content==='string'&&
    ('\n'+evidenceLines(m.content).join('\n')+'\n').includes(block));
}
