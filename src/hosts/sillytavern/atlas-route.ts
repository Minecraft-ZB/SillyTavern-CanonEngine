// Only connection metadata belongs here. Never copy a provider preset wholesale:
// it may include credentials, tools, generation flags or the active story prompt.
const names:Record<string,string>={google:'makersuite',gemini:'makersuite',anthropic:'claude'};
const simple=new Set(['openai','deepseek','makersuite','claude','mistralai','xai','custom','openai_responses','groq','cohere','moonshot','chutes','aimlapi','electronhub','nanogpt']);
function advanced(p:any){
  return p&&(p.proxy&&!['None','<None>','无'].includes(p.proxy)||
    Object.entries(p).some(([k,v])=>v&&v!=='0'&&
      /^(?:proxy-url|proxy-password|network-proxy.*|rpm-limit|request-timeout.*|custom-(?:include|exclude).*|include-body|exclude-body)$/i.test(k)));
}
export function connection(c:any,profile:any,story:any,model:string){
  if(!model||profile?.mode==='tc'||(!story&&!profile))return;
  const cm=c.extensionSettings?.connectionManager;
  const active=story?cm?.profiles?.find((p:any)=>p.id===cm.selectedProfile):profile;
  // Route through the host when it must resolve credentials, throttling,
  // provider-specific options, macros or a proxy. Never silently bypass these.
  if(advanced(active)||story?.reverse_proxy||story?.custom_include_body||story?.custom_exclude_body||
    story?.custom_include_headers||story?.network_proxy||story?.request_timeout_ms||
    profile&&!profile['secret-id'])return;
  const api=story?.chat_completion_source??profile?.api;
  const source=names[api]??api;
  if(!simple.has(source))return;
  const base=story?.base_url??profile?.['base-url'];
  const url=story?.custom_url??profile?.['api-url'];
  const responses=story?.responses_url??profile?.['api-url'];
  if(source==='custom'&&!url||source==='openai_responses'&&!responses)return;
  if(base&&source!=='custom'&&(!['openai','deepseek','makersuite','claude','mistralai','xai','moonshot'].includes(source)||
    !/^https?:\/\/[^/\s]+/.test(base)))return;
  // The active story uses the host's active key. Do not apply a stale
  // connection-manager secret to a manually changed endpoint.
  return {chat_completion_source:source,model,secret_id:profile?.['secret-id'],
    ...(source==='custom'?{custom_url:url}:source==='openai_responses'?{responses_url:responses}:base?{base_url:base}:{}),
    ...(['makersuite','claude'].includes(source)?{use_sysprompt:true}:{})};
}
