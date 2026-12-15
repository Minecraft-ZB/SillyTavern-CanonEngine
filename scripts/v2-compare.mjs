// Diagnostic, never a real-provider performance claim. Same five steps, fixed mock latency.
import assert from 'node:assert/strict';
import {setTimeout as delay} from 'node:timers/promises';
import {simulate, turn} from '../src/v2/turn.ts';
import {harbour,question} from '../src/v2/harbour.ts';

const mock=async task=>{await delay(25);return simulate(task);};
const run=parallelism=>turn(harbour(),question,mock,{actors:['岚','舟'],parallelism});
const elapsed={1:[],2:[]};
const baseline=await run(1);
for(let i=0;i<12;i++){
  for(const mode of i%2?[2,1]:[1,2]){
    const answer=await run(mode);
    assert.equal(answer.text,baseline.text);
    assert.equal(answer.trace.inputChars,baseline.trace.inputChars);
    assert.equal(answer.trace.calls.length,5);
    elapsed[mode].push(answer.trace.elapsed);
  }
}
function median(values){
  values.sort((a,b)=>a-b);
  return (values[5]+values[6])/2;
}
const serial=median(elapsed[1]),parallel=median(elapsed[2]);
console.log(JSON.stringify({fixture:'harbour',mockDelayMs:25,pairs:12,requests:5,inputChars:baseline.trace.inputChars,
  serialMedianMs:+serial.toFixed(1),parallelMedianMs:+parallel.toFixed(1),
  medianReductionPct:+((1-parallel/serial)*100).toFixed(1)}));
