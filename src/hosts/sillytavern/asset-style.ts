export const assetStyle=`
#ce-workshop[data-assets=yes] :is(.tabs,.grid),#ce-workshop:not([data-assets=yes]) .as-root{display:none}
#ce-workshop .as-root{flex:1;min-height:0;overflow:auto;overscroll-behavior:contain}
#ce-workshop [data-book]{height:100%}
#ce-workshop .as-layout{display:grid;grid-template-columns:minmax(190px,19fr) minmax(320px,53fr) minmax(310px,28fr);height:100%}
#ce-workshop .as-layout>:is(aside,section,form){display:block;min-height:0;padding:20px;overflow:auto}
#ce-workshop .as-layout :is(aside,form){background:var(--ce-panel)}
#ce-workshop .as-layout aside{border-right:1px solid var(--line)}
#ce-workshop .as-kinds{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:5px;margin-top:12px}
#ce-workshop .as-kinds button{padding:6px 1px;font-size:13px;font-variant-numeric:tabular-nums}
#ce-workshop .as-kinds [aria-pressed=true]{color:var(--green);border-color:var(--ce-border);background:var(--ce-selected);font-weight:bold}
#ce-workshop .as-layout aside select{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
#ce-workshop .as-source{margin-block:12px;padding-inline-start:12px;border-inline-start:3px solid var(--green)}
#ce-workshop .as-source b{color:var(--green);font-size:13px}
#ce-workshop .as-source .as-sub{font-size:13px}
#ce-workshop .as-compare{padding:4px 0 8px;border-bottom:1px solid var(--line);margin-bottom:10px}
#ce-workshop .as-layout form{border-left:1px solid var(--line);margin:0}
#ce-workshop .as-layout :is(input,select,button.go){width:100%;margin-top:4px}
#ce-workshop .as-layout label{display:block;color:var(--ce-muted);font-size:13px;margin-bottom:12px}
#ce-workshop .as-layout summary{color:var(--green);cursor:pointer;margin:8px 0}
#ce-workshop .as-layout small{display:block;font-size:12px;margin:10px 0;color:var(--soft);text-align:center}
#ce-workshop .as-tools{display:flex;flex-wrap:wrap;gap:6px;margin:13px 0}
#ce-workshop .as-tools button{flex:1 0 100%}
#ce-workshop .as-tools b{width:100%;font-size:12px;color:var(--soft);margin:6px 0}
#ce-workshop .as-tools [data-asset=undo]{margin-top:7px;background:transparent;border-style:dashed;color:var(--ce-caution)}
#ce-workshop [data-asset^="ask:"]:first-of-type{background:var(--ce-selected);color:var(--ce-accent);border-color:var(--ce-border)}
#ce-workshop .as-layout :is(form,section,aside,.as-scroll){scrollbar-width:thin;scrollbar-color:var(--ce-border) transparent}
#ce-workshop .as-layout form{scroll-margin-top:8px}
#ce-workshop .as-layout form .go{min-height:46px}
#ce-workshop .as-layout form .title{color:var(--ce-accent)}
#ce-workshop .as-layout .as-line .row{gap:6px}
#ce-workshop .as-layout .as-line .row button{font-size:13px}
#ce-workshop .as-line .row button:is([data-asset^="sell:"],[data-asset^="consume:"]){background:transparent;color:var(--ce-caution)}
#ce-workshop .as-pair{display:grid;grid-template-columns:3fr 2fr;gap:9px}
#ce-workshop .as-lead{display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap}
#ce-workshop .as-lead strong{font-size:24px}
#ce-workshop .as-lead button{color:var(--green);border-color:var(--ce-border);background:var(--ce-selected)}
#ce-workshop .as-layout nav{display:flex;background:var(--base);position:sticky;top:0;z-index:1;gap:2px;border-bottom:1px solid var(--line);margin:14px 0}
#ce-workshop .as-layout nav button{flex:auto;padding:9px 3px;border:0;border-radius:0;color:var(--soft);background:none}
#ce-workshop .as-layout nav button.as-active{color:var(--green);box-shadow:inset 0 -2px var(--green);font-weight:bold}
#ce-workshop .as-line{padding:15px 16px;border:1px solid var(--line);border-radius:12px;background:var(--card);margin:9px 0}
#ce-workshop .as-line b{font-size:16px}
#ce-workshop .as-sub{margin:6px 0;color:var(--ce-muted)}
#ce-workshop .as-empty{text-align:center;padding:clamp(20px,10vh,105px) 12px;color:var(--soft)}
#ce-workshop .as-empty b{font-size:18px;color:var(--ink)}
#ce-workshop .as-empty p{margin:6px 0 16px}
#ce-workshop .as-warn{padding:10px;margin:8px 0;color:#ffddae;background:#3b3027;border-radius:8px}
#ce-workshop [data-review]{display:flex;flex-direction:column;height:100%}
#ce-workshop [data-review] :is(.approval-title,.approval-note,.approval-choices){max-width:584px;margin-inline:auto}
#ce-workshop .as-root .as-review{max-width:620px;padding:18px;margin:0 auto}
#ce-workshop .as-review article{white-space:pre-wrap}
@media(min-width:1021px) and (min-height:541px){
 #ce-workshop .as-layout>section[data-as-body]{display:flex;flex-direction:column;overflow:hidden;padding:0}
 #ce-workshop .as-lead{flex:none;padding:16px 20px 0}
 #ce-workshop .as-lead>div:first-child{min-width:0;overflow-wrap:anywhere}
 #ce-workshop .as-lead strong{display:block;max-width:100%;max-height:2.9em;overflow:auto;line-height:1.4}
 #ce-workshop .as-layout nav{position:static;flex:none;margin:10px 20px 0}
 #ce-workshop .as-scroll{flex:1;min-height:0;overflow:auto;overscroll-behavior:contain;padding:4px 20px 20px}
}
@media(max-width:1020px),(max-height:540px){
 #ce-workshop .as-layout{display:block;height:auto}
 #ce-workshop .as-layout>:is(aside,section,form){padding:12px;overflow:visible;border:0}
 #ce-workshop .as-layout aside{display:grid;grid-template-columns:1fr 1fr;gap:6px}
 #ce-workshop .as-layout aside :is(p,.title){display:none}
 #ce-workshop .as-kinds{grid-column:span 2;grid-template-columns:repeat(4,minmax(0,1fr));margin:0}
 #ce-workshop .as-kinds button{min-height:44px;font-size:12px;padding:3px 0}
 #ce-workshop .as-tools{margin:0;grid-column:span 2;display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:5px}
 #ce-workshop .as-tools b{display:none}
 #ce-workshop .as-tools button{padding:6px 2px;font-size:13px}
 #ce-workshop .as-tools [data-asset=undo]{grid-column:1/-1;margin-top:0}
 #ce-workshop .as-layout label{font-size:14px}
 #ce-workshop .as-layout :is(input,select){min-height:44px}
 #ce-workshop .as-layout nav button{font-size:13px}
 #ce-workshop .as-lead{gap:6px}
 #ce-workshop .as-lead strong{font-size:19px}
 #ce-workshop .as-layout nav{margin:6px -12px 0;padding:0 12px}
 #ce-workshop .as-empty{padding:14px 6px}
 #ce-workshop .as-empty button{display:none}
 #ce-workshop .as-line{padding:10px}
}
@media(max-width:430px){
 #ce-workshop .top{padding:6px 8px;gap:3px}
 #ce-workshop .top .row{gap:4px}
 #ce-workshop .top button{padding:6px 8px}
 #ce-workshop .top .brand{font-size:14px}
 #ce-workshop .as-layout nav button{font-size:12px}
}
@media(max-width:354px){#ce-workshop .top button{padding:5px;min-width:44px}#ce-workshop .as-tools button{font-size:12px}#ce-workshop .as-layout nav button{padding-inline:1px}}
`;
