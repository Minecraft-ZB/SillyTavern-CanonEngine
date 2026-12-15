// A single outline set for the composer and its panels. No icon font dependency.
const lines={
  prompts:'M14 3H5v18h14v-9M9 14l1-4 9-9 3 3-9 9-4 1M9 17h6',
  wallet:'M20 8H5a2 2 0 0 1 0-4h13v4M3 6v12a2 2 0 0 0 2 2h15V8m0 4h-5v4h5',
  minimize:'M5 12h14',
  grip:'M9 5h.1M15 5h.1M9 12h.1M15 12h.1M9 19h.1M15 19h.1',
  power:'M12 2v10M6 5a9 9 0 1 0 12 0',
  overview:'M4 4h16a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1Zm11 0v16m-5-11-3 3 3 3',
  people:'M15 20v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2M5 7.5a3.5 3.5 0 1 0 7 0 3.5 3.5 0 1 0-7 0M16 4a3.5 3.5 0 0 1 0 7m2 3a4 4 0 0 1 4 4v2',
  arrow:'m9 6 6 6-6 6',
  clock:'M2 12a10 10 0 1 0 20 0 10 10 0 1 0-20 0M12 6v6l4 2',
  graph:'M6 3v12m12-9c0 9-12 3-12 11 M3 18a3 3 0 1 0 6 0 3 3 0 1 0-6 0M15 5a3 3 0 1 0 6 0 3 3 0 1 0-6 0',
  assets:'m3 7 9-5 9 5v10l-9 5-9-5z M3 7l9 5 9-5m-9 5v10M8 4.5l9 5',
  workshop:'M4 3h16a1 1 0 0 1 1 1v16a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1ZM8 3v18m4-13 4 4-4 4',
  monitor:'M2 12h5l3-9 4 18 3-9h5',
  more:'M4 7h4m4 0h8M4 17h9m4 0h3M8 7a2 2 0 1 0 4 0 2 2 0 1 0-4 0m5 10a2 2 0 1 0 4 0 2 2 0 1 0-4 0',
  recall:'M3 6 12 2l9 4-9 4zM3 12l9 4 9-4M3 18l9 4 9-4',
  inspect:'M16 16l5 5M3 10.5a7.5 7.5 0 1 0 15 0 7.5 7.5 0 1 0-15 0',
  close:'M6 6l12 12M6 18 18 6',
  leap:'M12 7v5l3 2M4 6a10 10 0 1 1-1 10M4 2v5h5',
  refresh:'M4 7a9 9 0 0 1 16 2M4 3v5h5m11 9a9 9 0 0 1-16-2m16 6v-5h-5',
  copy:'M9 9h12v12H9zM15 6V3H3v12h3',
};
export function symbol(name:keyof typeof lines){
  return `<svg class="ce-symbol" aria-hidden="true" viewBox="0 0 24 24" width="18" height="18" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" stroke-linecap="round" fill="none"><path d="${lines[name]}"/></svg>`;
}
