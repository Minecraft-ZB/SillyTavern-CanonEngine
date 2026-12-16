import type {Status} from './atlas-run';
// The atlas owns only this request. Do not patch the host's fetch, open another
// WebSocket or resend a generation on a missing response.
const endpoint='/api/backends/chat-completions/generate';
type Post=(url:string,init:RequestInit)=>Promise<Response>;
const sender=(status?:Status):Post=>(url,init)=>{
  const signal=init.signal;
  signal?.throwIfAborted();
  return new Promise<Response>((resolve,reject)=>{
    const xhr=new XMLHttpRequest();
    xhr.open('POST',url,true);
    new Headers(init.headers).forEach((v,k)=>xhr.setRequestHeader(k,v));
    function abort(){xhr.abort();reject(signal!.reason);}
    xhr.onloadend=()=>signal?.removeEventListener('abort',abort);
    xhr.onerror=()=>reject(Error('解析专线网络错误 · network error'));
    xhr.onload=()=>{
      if(!xhr.status)return reject(Error('解析专线未收到服务响应'));
      const headers=new Headers();
      for(const key of ['x-luker-generation-id','x-luker-generation-attempt']){
        const value=xhr.getResponseHeader(key);
        if(value)headers.set(key,value);
      }
      if(xhr.getResponseHeader('x-luker-generation-id'))status?.('模型处理中');
      resolve(new Response(xhr.status===204?null:xhr.responseText,{status:xhr.status,headers}));
    };
    signal?.addEventListener('abort',abort,{once:true});
    xhr.send(init.body as string|undefined);
  });
};

export async function isolatedPost(body:object,headers:HeadersInit,signal:AbortSignal,status?:Status){
  signal.throwIfAborted();
  const host=globalThis as typeof globalThis & {__lukerDelivery?:{subscribe:Function};__lukerFetchProxyDisposer?:unknown};
  const delivery=host.__lukerDelivery;
  const post=sender(status);
  const target={fetch:post,Headers,Response};
  // Luker acknowledges with {} and a job id, then delivers the real status and
  // body over its session socket. Install the host adapter on a private object
  // so it also owns cancellation, job ids, replay and server attempt headers.
  if(delivery||host.__lukerFetchProxyDisposer){
    try{
      if(typeof delivery?.subscribe!=='function')throw Error();
      const url='/scripts/ws-delivery.js';
      const {installFetchProxy}=await import(/* @vite-ignore */ url);
      installFetchProxy(delivery,{targetWindow:target,originalFetch:post,getExtraHeaders:()=>Object.fromEntries(new Headers(headers))});
      if(target.fetch===post)throw Error();
    }catch{throw Error('Luker 实时通道未就绪，本次未发送。请刷新酒馆或关闭解析专线。');}
  }
  signal.throwIfAborted();
  const response=await target.fetch(endpoint,{method:'POST',headers,signal,body:JSON.stringify(body)});
  if(!response.ok){
    await response.body?.cancel().catch(()=>{});
    throw Error('解析专线 HTTP '+response.status);
  }
  const raw=await response.text();
  status?.('解析结果');
  signal.throwIfAborted();
  let data;
  try{data=JSON.parse(raw);}catch{throw Error('解析专线未收到有效 JSON，请检查连接和登录状态');}
  if(response.headers.has('x-luker-generation-id')&&data&&Object.keys(data).length===0)
    throw Error('仅收到 Luker 任务回执，未收到模型结果。已发送的请求可能计费，请检查实时连接。');
  return data;
}

/** Even a host sender which ignores abort must release the atlas queue. */
export function untilAbort<T>(signal:AbortSignal,request:Promise<T>):Promise<T>{
  return new Promise((resolve,reject)=>{
    const abort=()=>reject(signal.reason);
    signal.addEventListener('abort',abort,{once:true});
    if(signal.aborted)abort();
    request.then(resolve,reject).finally(()=>signal.removeEventListener('abort',abort));
  });
}
