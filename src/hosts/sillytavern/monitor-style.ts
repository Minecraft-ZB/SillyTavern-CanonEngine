export const style=`
#ce-monitor {--bg:var(--ce-bg);--card:var(--ce-card);--ink:var(--ce-ink);--muted:var(--ce-muted);--line:var(--ce-line);--mint:var(--ce-good);--blue:var(--ce-accent);--red:var(--ce-bad);--gold:var(--ce-caution);
position:fixed;inset:0;box-sizing:border-box;width:min(880px,94vw);height:min(900px,92dvh);max-height:96dvh;max-width:100vw;padding:0;margin:auto;
background:var(--bg);color:var(--ink);border:1px solid var(--ce-border);border-radius:19px;box-shadow:0 18px 80px #0008;
font:14px/1.55 var(--ce-font);text-align:left;overflow:hidden;color-scheme:dark;text-shadow:none;}
#ce-monitor[open]{display:flex;flex-direction:column}
#ce-monitor::backdrop{background:#0208139c;backdrop-filter:blur(3px)}
#ce-monitor *{box-sizing:border-box;min-width:0;overflow-wrap:anywhere;text-shadow:none}
#ce-monitor button{display:inline-flex;align-items:center;justify-content:center;gap:6px;color:var(--ink);background:var(--ce-raised);border:1px solid var(--ce-border);padding:7px 12px;border-radius:9px;margin:0;cursor:pointer;line-height:1.4;min-height:40px;white-space:normal;font:inherit;box-shadow:none}
#ce-monitor button:hover{filter:brightness(1.18)}
#ce-monitor button:focus-visible,#ce-monitor summary:focus-visible{outline:2px solid var(--mint);outline-offset:-2px}
#ce-monitor button:disabled{opacity:.5;cursor:default}
#ce-monitor header,#ce-monitor footer,#ce-monitor .bar{display:flex;align-items:center;gap:10px;flex-shrink:0}
#ce-monitor header{padding:17px 20px 13px;justify-content:space-between}
#ce-monitor .title{font-weight:720;font-size:19px;letter-spacing:.3px;display:flex;align-items:center;gap:9px}
#ce-monitor .title svg{width:23px;height:23px;color:var(--ce-accent);flex:none}
#ce-monitor .small{color:var(--muted);font-size:12px}
#ce-monitor .bar{margin:0 20px 15px;padding:14px 16px;background:var(--card);box-shadow:inset 3px 0 var(--tone,var(--ce-accent));border:1px solid var(--line);border-radius:12px;justify-content:space-between}
#ce-monitor .headline{font-size:16px;font-weight:650}
#ce-monitor .bigtime{font:650 22px/1.2 system-ui;font-variant-numeric:tabular-nums;flex:none}
#ce-monitor nav{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:3px;padding:0 18px;border-bottom:1px solid var(--line)}
#ce-monitor nav button{border:0;border-radius:7px 7px 0 0;background:transparent;color:var(--muted);min-height:41px;padding:6px 2px}
#ce-monitor nav button[aria-pressed=true]{color:var(--ce-accent);background:var(--ce-selected);box-shadow:inset 0 -2px var(--ce-accent);font-weight:650}
#ce-monitor .body{flex:1;min-height:0;overflow-y:auto;overscroll-behavior:contain;scrollbar-width:thin;scrollbar-color:var(--ce-border) transparent;padding:10px 20px 20px}
#ce-monitor .step{--tone:var(--mint);border:1px solid transparent;border-bottom-color:var(--line);padding:1px 6px}
#ce-monitor [data-state=pending]{--tone:var(--blue);background:var(--ce-selected);border-radius:9px}
#ce-monitor [data-state=cancelled],#ce-monitor [data-state=skipped]{--tone:var(--muted)}
#ce-monitor [data-state=failed],#ce-monitor [data-state=blocked]{--tone:var(--red)}
#ce-monitor [data-state=retry],#ce-monitor [data-state=fallback],#ce-monitor [data-state=fixed]{--tone:var(--gold)}
#ce-monitor .tone{color:var(--tone,var(--mint))}
#ce-monitor .summary{display:grid;grid-template-columns:34px 1fr 73px 104px;gap:10px;align-items:center;min-height:47px;padding:7px 5px;cursor:pointer;list-style:none}
#ce-monitor .summary::-webkit-details-marker{display:none}
#ce-monitor .num{font:12px ui-monospace,monospace;background:var(--ce-raised);border-radius:7px;text-align:center;padding:6px 2px;color:var(--tone)}
#ce-monitor .step[open] .num{box-shadow:inset 0 0 0 1px var(--tone)}
#ce-monitor .time{text-align:right;color:var(--muted);font-size:13px;font-variant-numeric:tabular-nums}
#ce-monitor .state{font-size:12px;text-align:center;border-radius:6px;padding:3px;color:var(--tone);background:#ffffff08}
#ce-monitor .state::before{content:"";display:inline-block;width:6px;height:6px;border-radius:50%;background:currentColor;margin-right:5px;vertical-align:2px}
#ce-monitor .sub{padding:4px 10px 13px 49px;color:var(--ce-muted);white-space:pre-wrap;font-size:13px}
#ce-monitor .box{background:var(--card);border:1px solid var(--line);border-radius:10px;padding:12px 14px;margin:0 0 10px;white-space:pre-wrap}
#ce-monitor .problem{background:#32272e;border-color:#763f48;color:#ffccc7}
#ce-monitor .warn{background:#322e25;border-color:#625338;color:var(--gold)}
#ce-monitor .jump{font-size:13px;background:transparent;color:inherit;border-color:currentColor;margin-top:7px}
#ce-monitor .ok{color:var(--mint)}
#ce-monitor .spread{display:flex;gap:10px;justify-content:space-between;align-items:center;flex-wrap:wrap}
#ce-monitor .history{width:100%;margin:0 0 8px;text-align:left;display:flex;justify-content:space-between}
#ce-monitor .history span{display:block}
#ce-monitor footer{padding:11px 20px 16px;border-top:1px solid var(--line);flex-wrap:wrap}
#ce-monitor footer .feedback{flex:1 1 190px;line-height:1.4}
#ce-monitor .primary{background:var(--ce-accent);border-color:var(--ce-accent);color:var(--ce-on);font-weight:700}
#ce-monitor .close{width:42px;height:42px;font-size:21px;padding:0}
#ce-monitor .preview{display:block;width:100%;height:40dvh;white-space:pre-wrap;font:13px/1.65 ui-monospace,monospace;text-align:left;padding:11px;background:var(--ce-control);border:1px solid var(--line);color:var(--ink);user-select:text}
#ce-monitor [hidden]{display:none!important}
#ce-monitor .group-title{display:flex;align-items:center;gap:8px;padding:10px 2px 7px;color:var(--ce-muted);font-size:12px;letter-spacing:.04em;font-weight:650}
#ce-monitor .group-title::before{content:"";display:block;width:6px;height:6px;border-radius:50%;background:currentColor}
#ce-monitor .group-title[data-group="0"]{color:var(--ce-accent)}
#ce-monitor .group-title[data-group="1"]{color:var(--ce-bad)}
#ce-monitor .group-title[data-group="2"]{color:var(--ce-caution)}
#ce-monitor .step[open]{background:var(--ce-card);border-color:var(--ce-border);border-radius:9px}
#ce-monitor .step:hover{background:var(--ce-raised)}
#ce-monitor .history i{width:6px;height:6px;flex:none;border-radius:50%;background:var(--ce-accent)}
#ce-monitor .history span:first-of-type{flex:1}
#ce-monitor .tool,#ce-monitor .kinds{display:flex;gap:6px;align-items:center;flex-wrap:wrap;padding:10px 20px;border-bottom:1px solid var(--line);background:var(--ce-panel)}
#ce-monitor .tool select{width:auto;appearance:auto;min-height:40px;margin:0;flex:none;background:var(--ce-raised);border:1px solid var(--ce-border);border-radius:9px;font:inherit;font-size:14px;color:var(--ink);padding:6px 9px}
#ce-monitor .kinds button{font-size:13px;padding:6px 2px;flex:1}
#ce-monitor .tool button{font-size:13px;margin-left:auto}
#ce-monitor :is(.kinds,.tool) button[aria-pressed=true]{border-color:var(--ce-accent);color:var(--ce-accent);background:var(--ce-selected)}
#ce-monitor footer{background:var(--ce-panel)}
@media(max-width:650px),(max-height:520px){
#ce-monitor{margin:auto 0 0;width:100vw;max-width:100vw;height:100dvh;max-height:calc(100dvh - env(safe-area-inset-top,0px));border-radius:0;padding-inline:env(safe-area-inset-left,0px) env(safe-area-inset-right,0px)}
#ce-monitor header{padding:10px 12px 7px}
#ce-monitor .title{font-size:17px}
#ce-monitor .bar{margin:0 12px 8px;padding:9px 10px}
#ce-monitor .headline{font-size:14px}
#ce-monitor .bigtime{font-size:15px}
#ce-monitor nav{padding:0 6px}
#ce-monitor .body{padding:4px 10px 12px}
#ce-monitor .step{padding-inline:3px}
#ce-monitor .tool,#ce-monitor .kinds{padding:6px 10px}
#ce-monitor .tool select{font-size:16px;min-height:44px}
#ce-monitor .close{width:44px}
#ce-monitor .title+.small{display:none}
#ce-monitor .summary{grid-template-columns:25px 1fr 57px 61px;gap:5px;padding:8px 1px;min-height:49px;font-size:13px}
#ce-monitor .state::before{display:none}
#ce-monitor .time{font-size:12px}
#ce-monitor .sub{padding:2px 5px 12px 30px}
#ce-monitor footer{padding:8px 12px calc(10px + env(safe-area-inset-bottom,0px));gap:6px}
#ce-monitor button{min-height:44px}
#ce-monitor footer .feedback{flex-basis:100%;font-size:11px}
#ce-monitor footer button{flex:1;font-size:13px;padding:7px}
#ce-monitor footer .primary{flex:1.7}
}
@media(max-height:520px){
 #ce-monitor{height:100dvh;border-radius:0}
 #ce-monitor header{padding-block:2px}
 #ce-monitor .bar{position:absolute;left:166px;right:58px;top:4px;height:40px;padding:3px 10px;margin:0 5px}
 #ce-monitor .bar .small span+span{display:none}
 #ce-monitor .bar .small{font-size:11px;line-height:1.2}
 #ce-monitor .bar .headline{line-height:1.2;overflow:hidden;white-space:nowrap;text-overflow:ellipsis}
 #ce-monitor .tool,#ce-monitor .kinds{padding-block:2px}
 #ce-monitor footer{padding-block:4px}
 #ce-monitor footer .feedback{flex-basis:150px}
}
@media(max-height:520px) and (max-width:560px){#ce-monitor .bar{position:static;margin:0 10px;height:auto}#ce-monitor footer .feedback{display:none}}
`;
