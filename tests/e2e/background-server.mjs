import {registerSync} from '../../server/canon-memory/sync.mjs';
import {registerJobs} from '../../server/canon-memory/jobs.mjs';

// Compiled as a standalone module for the disposable, network-isolated Luker container.
export function testService(db){
  let hold=true,lose=false,release,lineFault='';
  const posts={},calls=[],router={post:(k,fn)=>posts[k]=fn};
  const config={owner:'reader'};
  registerSync(router,db,config,true);
  const models=async(_,routes)=>({pins:{},senders:Object.fromEntries(Object.keys(routes).map(k=>[k,async body=>{
    const input=JSON.parse(body.messages.at(-1).content);
    if(input.chapters||input.events){
      calls.push(['line',input.chapters?'outline':'detail']);
      if(input.chapters&&lineFault==='empty'){lineFault='';return {status:200,data:{choices:[{message:{content:'{"reviews":[]}'}}]}};}
      if(input.events&&lineFault==='drop'){lineFault='';throw Error('lost detail');}
      const reviews=(input.events||input.chapters).map((_,i)=>({id:i+1,day:i,time:'09:20',cause:i,why:'港口记录',merge:0}));
      const message=input.events&&body.tools?{tool_calls:[{function:{name:body.tools[0].function.name,arguments:JSON.stringify({reviews})}}]}:{content:JSON.stringify({reviews})};
      return {status:200,data:{choices:[{message}],usage:{prompt_tokens:10,completion_tokens:5}}};
    }
    const rows=input;
    calls.push([k,rows.map(r=>r.title)]);
    if(hold)await new Promise(resolve=>{release=resolve;});
    if(lose){lose=false;throw Error('reply lost');}
    const output=k==='scout'?{rows:rows.map(({id,body})=>({id,kind:'person',scope:'global',confidence:'high',core:true,quote:body,why:'登记',links:[]}))}:k==='review'?{reviews:rows.map(({id})=>({id,issues:[]}))}:
      {entries:rows.map(({id,title,body})=>({id,items:[{kind:'history',name:title,text:body,quote:body,result:'已登记'}]}))};
    return {status:200,data:{choices:[{message:{content:JSON.stringify(output)}}],usage:{prompt_tokens:10,completion_tokens:5}}};
  }]))});
  let shutdown=registerJobs(router,db,config,models);
  return async(req,res)=>{
    const {body}=req;
    if(body.control){
      if(body.control==='release'){hold=false;release?.();}
      if(body.control==='lose')lose=true;
      if(['empty','drop'].includes(body.control))lineFault=body.control;
      if(body.control==='hold')hold=true;
      if(body.control==='shutdown'){await shutdown();shutdown=registerJobs(router,db,config,models);}
      return res.json({calls});
    }
    return posts[body.jobs?'/jobs':'/sync'](req,res);
  };
}
