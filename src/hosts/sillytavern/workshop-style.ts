export const workshopStyle=`
#ce-workshop{--ink:var(--ce-ink);--soft:var(--ce-muted);--line:var(--ce-line);--green:var(--ce-accent);--card:var(--ce-card);--base:var(--ce-bg);
  color-scheme:dark;color:var(--ink);background:var(--base);text-align:left;font:14px/1.6 var(--ce-font);text-shadow:none;overflow:hidden}
#ce-workshop[open]{display:flex;flex-direction:column}
#ce-workshop::backdrop{background:#070c14bd;backdrop-filter:blur(4px)}
#ce-workshop *{box-sizing:border-box;min-width:0;text-shadow:none;overflow-wrap:anywhere}
#ce-workshop :is(button,select,input,textarea){margin:0;padding:9px 12px;border:1px solid var(--ce-line);background:var(--ce-raised);color:var(--ink);border-radius:9px;box-shadow:none;font:inherit;line-height:1.5;min-height:40px;cursor:pointer;white-space:normal}
#ce-workshop select{white-space:nowrap;overflow:hidden;text-overflow:ellipsis;line-height:1.3}
#ce-workshop .top button{display:inline-flex;align-items:center;justify-content:center;min-width:42px;min-height:42px}
#ce-workshop .top button:is([data-act=close],[data-act=refresh]){background:transparent;padding:6px}
#ce-workshop .top-nav,#ce-workshop .top-sys{display:flex;align-items:center;gap:8px;flex:none}
#ce-workshop [data-danger=yes]{background:var(--ce-error);color:var(--ce-bad)}
#ce-workshop .brand span{white-space:nowrap}
#ce-workshop .list .item b{font-variant-numeric:tabular-nums}
#ce-workshop button:hover:not(:disabled){filter:brightness(1.18)}
#ce-workshop :focus-visible{outline:2px solid var(--green);outline-offset:-2px}
#ce-workshop button:disabled{opacity:.45;cursor:default}
#ce-workshop :is(input,textarea){cursor:text;display:block;width:100%;background:var(--ce-control);user-select:text}
#ce-workshop textarea{resize:vertical;white-space:pre-wrap;max-height:43dvh;min-height:84px;height:105px}
#ce-workshop textarea[readonly]{color:#c7d7e5;background:transparent;border:0;padding:3px;min-height:33px}
#ce-workshop button.go{color:var(--ce-on);background:var(--green);border-color:var(--green);font-weight:700}
#ce-workshop button.warm{background:#493725;border-color:#956836;color:#ffdaa3}
#ce-workshop .row{display:flex;gap:8px;align-items:center;flex-wrap:wrap}
#ce-workshop .spread{justify-content:space-between}
#ce-workshop .quiet{color:var(--soft);font-size:12px}
#ce-workshop .accent{color:var(--green)}
#ce-workshop .top{display:flex;align-items:center;gap:8px;padding:12px 18px;border-bottom:1px solid var(--line);background:var(--ce-panel)}
#ce-workshop .brand{display:flex;align-items:center;gap:11px;font-weight:700;font-size:18px;margin-right:auto}
#ce-workshop .brand svg{color:var(--green);width:26px;height:26px}
#ce-workshop .brand small{border-left:1px solid var(--ce-line);padding-left:12px;font-weight:400}
#ce-workshop .hint{padding:8px 20px;color:var(--soft);background:var(--ce-card);border-bottom:1px solid var(--line);max-height:16dvh;overflow:auto}
#ce-workshop .hint[data-error=yes]{color:#ffc4be;background:#402935}
#ce-workshop .hint[data-saved=yes]{color:#a1f4d1;background:#153931;font-weight:650}
#ce-workshop .sync-warning{background:#412f1d;color:#ffe3b0;display:flex;align-items:center;justify-content:space-between;font-size:13px;gap:10px;padding:6px 12px}
#ce-workshop .sync-warning span{overflow:auto;max-height:13dvh}
#ce-workshop .sync-warning button{flex:none;color:#302309;background:#ffcf72;font-weight:700}
#ce-workshop .hint b{color:var(--green)}
#ce-workshop .grid{display:grid;grid-template-columns:minmax(260px,27fr) minmax(310px,40fr) minmax(300px,33fr);flex:1;min-height:0}
#ce-workshop .pane{display:flex;flex-direction:column;min-height:0;overflow:hidden}
#ce-workshop .pane+.pane{border-left:1px solid var(--line)}
#ce-workshop .pane:nth-child(2){background:var(--ce-panel)}
#ce-workshop .modelbar{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:7px;padding:13px 14px 6px}
#ce-workshop .modelbar select{width:100%;font-size:13px;padding:7px 26px 7px 9px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;
  appearance:none;background:linear-gradient(45deg,transparent 50%,var(--green) 51%) right 14px center/5px 5px no-repeat,
  linear-gradient(135deg,var(--green) 50%,transparent 51%) right 9px center/5px 5px no-repeat var(--ce-raised)}
#ce-workshop .modelbar select:last-child{width:96px}
#ce-workshop .sessions{display:grid;grid-template-columns:minmax(0,1fr) auto auto;gap:6px;padding:3px 14px 11px;background:var(--ce-panel);border-bottom:1px solid var(--line)}
#ce-workshop .sessions select{width:100%;min-width:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;height:38px;line-height:1.25}
#ce-workshop .sessions :is(select,button){font-size:13px;padding:6px 9px;min-height:38px}
#ce-workshop [data-history-error]{color:#ffd0c9;padding:6px 12px;background:#402935}
#ce-workshop .chattext{overflow-wrap:anywhere}
@media(min-width:640px) and (max-height:540px){
 #ce-workshop .grid .pane:nth-child(2)[data-on=yes]{display:grid;grid-template-columns:1fr 40%;grid-template-rows:auto auto minmax(0,1fr)}
 #ce-workshop .pane:nth-child(2) .dock{grid-area:1/2/4/3;border-left:1px solid var(--line);max-height:100%;align-self:stretch}
 #ce-workshop .pane:nth-child(2) [data-thread]{min-height:0}
 #ce-workshop [data-history-error]:not([hidden]){grid-row:3}
}
#ce-workshop .pad{padding:15px 17px}
#ce-workshop .scroll{overflow:auto;overscroll-behavior:contain;scrollbar-width:thin;scrollbar-color:var(--ce-border) transparent;min-height:0;flex:1}
#ce-workshop .title{display:flex;justify-content:space-between;align-items:center;gap:6px;font-size:16px;font-weight:650;margin-bottom:11px}
#ce-workshop .tile{background:var(--card);padding:13px 15px;margin:0 0 12px;border:1px solid var(--line);border-radius:11px}
#ce-workshop .list{padding:0 12px 14px}
#ce-workshop button.item{background:transparent;width:100%;text-align:left;border:1px solid transparent;border-bottom-color:var(--ce-line);padding:11px 10px;display:block}
#ce-workshop button.item:hover,#ce-workshop button.item[data-active=yes]{background:var(--ce-selected);border-color:var(--ce-accent)}
#ce-workshop .item span{display:block;white-space:nowrap;text-overflow:ellipsis;overflow:hidden}
#ce-workshop .item b{font-size:12px;color:var(--green)}
#ce-workshop .pill{font:12px system-ui;color:var(--green);min-height:33px;padding:6px 9px;background:var(--ce-selected);border-color:var(--ce-border)}
#ce-workshop .chattext{white-space:pre-wrap;user-select:text;line-height:1.75;padding-top:7px}
#ce-workshop .user{margin-left:10%;background:var(--ce-selected);border-color:var(--ce-border)}
#ce-workshop .dock{border-top:1px solid var(--line);padding:12px 16px;background:var(--ce-panel);max-height:54%;overflow:auto}
#ce-workshop .dock[data-actions]:has(.approval){padding:0;flex:none;max-height:none;border:0;overflow:visible}
#ce-workshop .approval{--action:var(--ce-good);--tint:var(--ce-ok);flex:none;background:var(--tint);padding:13px 16px 16px;border-top:2px solid var(--action);box-shadow:0 -5px 18px #08121d40}
#ce-workshop .approval:is([data-step=confirm],[data-step=paid]){--action:var(--ce-caution);--tint:#352c21}
#ce-workshop .approval-title{display:flex;align-items:center;gap:9px;color:var(--action);font-size:16px}
#ce-workshop .approval-title b{display:inline-block;border-radius:6px;font-size:13px;line-height:23px;background:var(--action);color:#14212d;padding:0 8px}
#ce-workshop .approval-note{font-size:13px;color:var(--ink);margin:3px 0 10px}
#ce-workshop .receipt-row{display:flex;align-items:flex-start;gap:10px;padding:11px 0;border-top:1px solid var(--line);user-select:text}
#ce-workshop .receipt-row b{flex:none;width:24px;line-height:24px;text-align:center;border-radius:7px;color:var(--green);background:var(--ce-selected);font-size:12px}
#ce-workshop .approval-choices{display:flex;align-items:stretch;gap:10px}
#ce-workshop .approval-choices button{min-height:50px;background:transparent;border-color:#ffffff47;color:var(--ink)}
#ce-workshop .approval-choices button:last-child{flex:1;font-size:17px;font-weight:750;background:var(--action);border-color:var(--action);color:#14212d;padding:8px 4px}
#ce-workshop .approval-choices button:focus-visible{outline:3px solid #4087e8}
#ce-workshop .tabs button[data-pending=yes]{color:#ffda93;background:#382f26;font-weight:bold;box-shadow:inset 0 -3px #ffd074;padding-inline:2px}
#ce-workshop .dock .row+.row,#ce-workshop .dock textarea+.row{margin-top:9px}
#ce-workshop .diff{white-space:pre-wrap;user-select:text;border-radius:7px;padding:9px 10px;background:#392b33;color:#ffc8bb;margin:7px 0;max-height:26dvh;overflow:auto}
#ce-workshop .diff.add{background:#173935;color:#abf1d7}
#ce-workshop .editfield{margin-bottom:14px}
#ce-workshop .editfield .row{margin-bottom:5px}
#ce-workshop .tabs{display:none}
#ce-workshop .choice{margin-top:10px;display:block;text-align:left;width:100%;color:var(--ce-accent)}
#ce-workshop .modelbar.is-focused select{border-color:var(--green);box-shadow:0 0 0 2px rgba(184,181,255,.35)}
#ce-workshop .ce-err-card,#ce-workshop .ce-empty-state{margin:0 0 12px;max-width:100%}
#ce-workshop .ce-err-card button,#ce-workshop .ce-empty-state button{min-height:38px}
#ce-workshop [hidden]{display:none!important}
@media(max-height:610px){
 #ce-workshop .approval{padding:7px 10px 9px}
 #ce-workshop .approval-note{margin:0 0 5px;font-size:12px}
 #ce-workshop .approval-choices button{min-height:44px;padding-inline:8px}
}
@media(min-width:600px) and (max-height:540px){
 #ce-workshop .approval{display:grid;grid-template-columns:1fr 52%;column-gap:10px}
 #ce-workshop .approval-choices{grid-area:1/2/3/3}
 #ce-workshop .approval-note{margin:0}
}
@media(max-width:1000px),(max-height:540px){
 #ce-workshop .top{padding:8px 10px;gap:6px;flex-wrap:nowrap}
 #ce-workshop .brand{font-size:15px;gap:6px}
 #ce-workshop .brand small,#ce-workshop .brand svg{display:none}
 #ce-workshop .top button{padding:6px 8px;font-size:13px;min-height:44px;min-width:42px}
 #ce-workshop .top-nav,#ce-workshop .top-sys{gap:5px}
 #ce-workshop .sessions :is(select,button),#ce-workshop .modelbar select{min-height:44px}
 #ce-workshop .sessions select,#ce-workshop .modelbar select{font-size:15px;height:44px;line-height:1.25;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
 #ce-workshop .modelbar select:last-child{width:110px}
 #ce-workshop .top button .ce-symbol{display:block;width:20px;height:20px}
 #ce-workshop .tabs{display:grid;grid-template-columns:repeat(3,1fr);border-bottom:1px solid var(--line)}
 #ce-workshop .tabs button{border:0;border-radius:0;background:transparent;color:var(--soft);min-height:44px}
 #ce-workshop .tabs [aria-pressed=true]{color:var(--green);background:var(--ce-selected);box-shadow:inset 0 -2px var(--green)}
 #ce-workshop .grid{display:flex;flex-direction:column}
 #ce-workshop .pane{flex:1}
 #ce-workshop .pane+.pane{border-left:none}
 #ce-workshop .pane:not([data-on=yes]){display:none}
 #ce-workshop .pad,#ce-workshop .dock{padding:12px}
 #ce-workshop .hint{padding:7px 12px;font-size:12px}
 #ce-workshop :is(input,textarea,select){font-size:16px}
 #ce-workshop .dock textarea{height:75px}
 #ce-workshop .modelbar{padding:8px 10px 4px}
 #ce-workshop .sessions{padding:3px 10px 7px}
 #ce-workshop button{min-height:44px}
 #ce-workshop .pill{min-height:40px}
}
@media(max-width:640px){
 #ce-workshop .top{display:grid;grid-template-columns:minmax(0,1fr) auto;align-items:center;gap:6px 8px;padding:7px 10px}
 #ce-workshop .brand{grid-column:1;grid-row:1;margin-right:0}
 #ce-workshop .top-sys{grid-column:2;grid-row:1;gap:4px}
 #ce-workshop .top-sys button{min-height:40px;min-width:40px;padding:5px}
 #ce-workshop .top-nav{grid-column:1/-1;grid-row:2;flex-wrap:wrap;gap:5px}
 #ce-workshop .top-nav button{flex:1 1 auto;min-height:36px;min-width:0;padding:5px 7px;font-size:12.5px;white-space:nowrap}
}
@media(max-height:540px){#ce-workshop .top,#ce-workshop .pad,#ce-workshop .dock,#ce-workshop .modelbar,#ce-workshop .sessions{padding-block:4px}#ce-workshop .dock textarea{min-height:45px;height:52px}#ce-workshop .dock{max-height:62%}#ce-workshop .dock .row{margin-top:2px!important}#ce-workshop .modelbar select,#ce-workshop .sessions select{min-height:33px;height:33px}#ce-workshop .pane:nth-child(2){overflow:auto}#ce-workshop [data-thread]{min-height:125px}#ce-workshop .dock{flex-shrink:0}}
`;
