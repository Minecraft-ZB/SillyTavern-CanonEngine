// Offline Playwright multi-viewport & dark/light E2E + visual audit for WorldLoom M21:
// Community GraphRAG ("势力格局" / "Factions" sub-view, bidirectional network focus & coloring,
// progressive empty state + 1-click canon base overlay, M15 blind vs spoiler parity,
// 920-node/1,600-edge scale gate, and 320px 7-tab ZH/EN single-row layout gate).
// Zero network, zero ST server, zero paid LLM calls. Writes ZERO files unless `--shots <dir>` (or M21_SHOTS_DIR) is passed.
import { createRequire } from 'node:module';
import { mkdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import assert from 'node:assert/strict';

const { chromium } = createRequire(process.env.PLAYWRIGHT_PATH || import.meta.url)('playwright');

function parseShotsDir() {
  const args = process.argv.slice(2);
  const idx = args.indexOf('--shots');
  if (idx >= 0 && args[idx + 1]) return resolve(args[idx + 1]);
  const eq = args.find((a) => a.startsWith('--shots='));
  if (eq) return resolve(eq.slice('--shots='.length));
  if (process.env.M21_SHOTS_DIR) return resolve(process.env.M21_SHOTS_DIR);
  return '';
}

const SHOTS_DIR = parseShotsDir();
if (SHOTS_DIR) mkdirSync(SHOTS_DIR, { recursive: true });

// Sanity-verify built dist/index.js, dist/canon-core.mjs & style.css include M21 markers
const distIndexText = readFileSync('dist/index.js', 'utf8');
const distCoreText = readFileSync('dist/canon-core.mjs', 'utf8');
const styleCssText = readFileSync('style.css', 'utf8');
assert.ok(distIndexText.includes('cg-factions-wrap'), 'dist/index.js missing M21 cg-factions-wrap (rebuild required)');
assert.ok(distIndexText.includes('cn-comm-pill'), 'dist/index.js missing M21 cn-comm-pill (rebuild required)');
assert.ok(distIndexText.includes('faction-focus-community'), 'dist/index.js missing M21 faction-focus-community');
assert.ok(distCoreText.includes('buildFactionOverview'), 'dist/canon-core.mjs missing M21 buildFactionOverview');
assert.ok(distCoreText.includes('cg-factions-wrap'), 'dist/canon-core.mjs missing M21 cg-factions-wrap');
assert.ok(styleCssText.includes('--cn-comm-0'), 'style.css missing M21 --cn-comm-0 palette tokens');

const rawDemoPack = JSON.parse(readFileSync('examples/demo/demo.canon.json', 'utf8'));

const LIGHT_THEME_CSS = `
  html.m21-light body { background: #eef1f6 !important; color: #181c26 !important; }
  html.m21-light :is(
    .canon-status,#canon-engine-settings,.canon-graph-panel,.canon-inspector,.ci-big,.canon-report,
    .canon-modal-backdrop,.canon-tip,#ce-hub,#ce-guide,#ce-bridge,#ce-workshop,#ce-monitor,#ce-recall,
    #ce-overview,#ce-prompts,#ce-lore-manager,#ce-checkup,#ce-studio,#ce-atlas
  ) {
    --ce-bg:#f4f6fa; --ce-panel:#ffffff; --ce-card:#f7f9fc; --ce-raised:#ebeef5;
    --ce-line:#d3dae6; --ce-border:#b6c0d4; --ce-ink:#181c26; --ce-muted:#4d566b;
    --ce-accent:#4f46e5; --ce-on:#ffffff; --ce-selected:#e7e8fe; --ce-control:#ffffff;
    --ce-good:#0f766e; --ce-ok:#e0f4f0; --ce-bad:#b91c1c; --ce-error:#fde8e8; --ce-caution:#a16207;
    color-scheme: light;
  }
`;

// In-page fixture & harness helpers (runs completely offline using dist/canon-core.mjs)
const HARNESS_MODULE_JS = `
import * as Core from '/canon-core.mjs';

export { Core };

let seqCounter = 10;
const nextSeq = () => seqCounter++;

function basePack(demoTpl) {
  const p = structuredClone(demoTpl);
  p.events = [];
  p.edges = [];
  p.arcs = [];
  p.relations = [];
  p.identity_links = [];
  p.entities = [];
  p.sandbox = { hints: [] };
  p.combat = { none: 'offline m21 e2e synthetic fixture' };
  p.coverage = { start: { day: 0, minute: 0 }, end: { day: 20, minute: 1439 }, notes: 'm21-e2e' };
  p.initial_state = { at: { day: 0, minute: 0 }, facts: [] };
  p.predicates = [
    { id: 'alive', description: 'is alive', value_type: 'boolean' },
    { id: 'members', description: 'organization members', value_type: 'entity_set' },
    { id: 'leader', description: 'organization leader', value_type: 'entity_ref' },
    { id: 'affiliation', description: 'organization affiliation', value_type: 'entity_ref' },
    { id: 'status', description: 'status text', value_type: 'string' },
    { id: 'location', description: 'current location', value_type: 'entity_ref' },
    { id: 'role', description: 'public role or title', value_type: 'string' },
  ];
  return p;
}

function addPerson(p, id, name, desc = '角色') {
  const src = p.sources[0].id;
  p.entities.push({ id, name, aliases: [], kind: 'person', static_description: desc, source_refs: [src] });
}

function addPlace(p, id, name) {
  const src = p.sources[0].id;
  p.entities.push({ id, name, aliases: [], kind: 'place', static_description: name, source_refs: [src] });
}

function addOrg(p, id, name, members, leader) {
  const src = p.sources[0].id;
  p.entities.push({ id, name, aliases: [], kind: 'organization', static_description: name, source_refs: [src] });
  if (members.length) {
    p.initial_state.facts.push({
      fact: { entity_id: id, predicate: 'members', value: members },
      source_refs: [src],
      note: 'initial members',
    });
  }
  if (leader) {
    p.initial_state.facts.push({
      fact: { entity_id: id, predicate: 'leader', value: leader },
      source_refs: [src],
      note: 'initial leader',
    });
  }
}

function addPackRel(p, a, b, bond) {
  const src = p.sources[0].id;
  p.relations.push({
    people: [a, b],
    source_refs: [src],
    stages: [{ from_event: null, bond, views: [] }],
  });
}

function addDefaultEvent() {
  // Valid sandbox pack requires 0 synthetic pack events (keeps pack schema strictly minimal).
}

function makePlayerRecord(playerId, name, orgId) {
  return {
    recordId: 'rec-player-' + nextSeq(),
    kind: 'persona_seed',
    storyTime: { lo: 1440, hi: 1440, precision: 'minute' },
    sourceRefs: [],
    factsSetOrUnset: orgId
      ? [{ op: 'add', entity_id: orgId, predicate: 'members', value: [playerId] }]
      : [],
    eventOccurrenceIds: [],
    visibility: { mode: 'public', knower_ids: [] },
    summary: 'Player ' + name,
    evidenceKind: 'direct',
    runtimeEntities: [{ id: playerId, name, aliases: [], kind: 'person', description: '主角旅人' }],
  };
}

function makeRelRecord(a, b, bond, tick = 1500, vis = { mode: 'public', knower_ids: [] }) {
  const id = 'rec-rel-' + nextSeq();
  return {
    recordId: id,
    kind: 'relation',
    storyTime: { lo: tick, hi: tick, precision: 'minute' },
    sourceRefs: [],
    factsSetOrUnset: [],
    eventOccurrenceIds: [],
    visibility: vis,
    summary: a + '-' + b + ': ' + bond,
    evidenceKind: 'direct',
    relations: [{ people: [a, b], bond, views: [], quote: bond, source: 'play' }],
  };
}

function makeGrudgeRecord(holder, target, why, tick = 1540, vis = { mode: 'public', knower_ids: [] }) {
  const id = 'rec-grd-' + nextSeq();
  return {
    recordId: id,
    kind: 'hostility',
    storyTime: { lo: tick, hi: tick, precision: 'minute' },
    sourceRefs: [],
    factsSetOrUnset: [],
    eventOccurrenceIds: [],
    visibility: vis,
    summary: 'Grudge ' + holder + ': ' + why,
    evidenceKind: 'direct',
    grudges: [{ holder, target, why, quote: why, comes: tick + 120, source: 'play' }],
  };
}

function makeOccRecord(occ) {
  const id = 'rec-occ-' + nextSeq();
  return {
    recordId: id,
    kind: 'world_event',
    storyTime: occ.time,
    sourceRefs: [],
    factsSetOrUnset: [],
    eventOccurrenceIds: [occ.occurrenceId],
    visibility: occ.visibility,
    summary: occ.title,
    evidenceKind: 'direct',
    occurrences: [occ],
  };
}

function makeIdLinkRecord(links, tick = 1460) {
  const id = 'rec-idl-' + nextSeq();
  return {
    recordId: id,
    kind: 'identity_link',
    storyTime: { lo: tick, hi: tick, precision: 'minute' },
    sourceRefs: [],
    factsSetOrUnset: [],
    eventOccurrenceIds: [],
    visibility: { mode: 'public', knower_ids: [] },
    summary: 'Identity link record',
    evidenceKind: 'direct',
    identityLinks: links,
  };
}

function makeOfflineHost(chatId, personaName = '林雾') {
  let campaign = null;
  const transcript = [];
  return {
    chatId: () => chatId,
    isGroup: () => false,
    integrity: () => 'int-' + chatId,
    readTranscript: () => transcript,
    readSettings: () => ({ ignoreFirstMessage: true }),
    hashAssistant: (t) => 'h-' + String(t).length,
    getCampaign: () => campaign,
    setCampaign: (c) => { campaign = c; },
    save: async () => {},
    publish: async () => {},
    restorePrior: async () => {},
    isWriter: () => true,
    persona: () => ({ name: personaName, description: '北港灯塔会联络员' }),
    sceneTracker: null,
    model: {
      async runTask(task) { throw new Error('Unexpected LLM task in offline M21 E2E: ' + task); },
      async generateDraft() { throw new Error('Unexpected generateDraft in offline M21 E2E'); },
    },
    now: () => Date.now(),
    uiLang: () => Core.getLang(),
  };
}

async function mountCampaign({ demoTpl, packObj, playerId, playerName, playerOrg, manualRecords, livingWorldBatches, chatId = 'm21-chat' }) {
  Core.clearFactionOverviewCache();
  const packText = JSON.stringify(packObj);
  const check = Core.validatePackText(packText);
  if (!check.ok) throw new Error('Invalid M21 fixture pack: ' + JSON.stringify(check.errors));

  const host = makeOfflineHost(chatId, playerName);
  const engine = new Core.CanonEngine(host, { ignoreFirstMessage: true });
  const startTick = 1 * 1440 + 9 * 60 + 30;
  await engine.bind(packText, { mode: 'new', startTick, originDate: { y: 2026, m: 12, d: 2 } });
  const c = engine.campaign();
  c.branchId = 'b-' + chatId;
  c.sessionId = 's-' + chatId;
  c.uiPreferences.spoilers = false;

  c.manualRecords = manualRecords.map((record) => ({ afterMessageId: null, at: Date.now(), record }));
  c.playerProfiles = [
    {
      rev: 1,
      afterMessageId: null,
      createdAt: Date.now(),
      profile: {
        personaName: playerName,
        personaText: '港务联络员',
        personaHash: 'ph-' + chatId,
        source: 'standard_persona',
        playerId,
        summary: '港务联络员',
        publicIdentity: '联络员',
        affiliations: playerOrg
          ? [{ entityId: playerOrg.id, name: playerOrg.name, role: '联络员', status: 'member', secrecy: 'public' }]
          : [],
        places: [],
        resources: [],
        goals: [],
        relationships: [],
        knowers: [],
        runtimeEntities: [
          { id: playerId, name: playerName, aliases: [], kind: 'person', description: '主角旅人' },
        ],
      },
    },
  ];
  await engine.reconcile('m21_e2e_seed_pre');
  if (livingWorldBatches && livingWorldBatches.length) {
    const basisHash = Core.basisHashForAnchor(c.manifest, engine.current.replay, null);
    c.livingWorld = {
      prefs: { followedIds: [], readIds: [], dismissedIds: [] },
      batches: livingWorldBatches.map((b) => ({
        ...b,
        anchor: { messageId: null, variantId: '', contentHash: '' },
        basisStateHash: basisHash,
      })),
    };
    await engine.reconcile('m21_e2e_seed_lw');
  }

  // Mount GraphPanel into DOM cleanly (exact 1:1 wiring with src/hosts/sillytavern/ui.ts)
  document.querySelectorAll('#canon-graph-panel').forEach((el) => el.remove());
  const panel = new Core.GraphPanel(
    () => Core.timelineData(engine),
    (v) => { const camp = engine.campaign(); if (camp) camp.uiPreferences.spoilers = !!v; },
    async () => {},
    () => [],
    (sp) => engine.membershipView(sp),
    (sp) => engine.natureView(sp),
    (sp, scope, includeCanonBase) => engine.relationshipMap(scope, sp, includeCanonBase),
  );
  panel.getCommunities = (sp, scope, includeCanonBase) => engine.factionOverview(scope, sp, includeCanonBase);
  panel.livingWorld = {
    read: (sp) => engine.livingWorldView(sp),
    setMode: async () => {},
    evolveNow: async () => ({ ok: true }),
    toggleFollow: async () => {},
    dismiss: async () => {},
    markRead: async () => {},
    markAllRead: async () => {},
    onLeap: () => {},
  };
  document.body.append(panel.el);

  window.__m21 = { engine, panel, host, packText, getSpoilers: () => !!engine.campaign()?.uiPreferences?.spoilers };
  return { engine, panel };
}

// ---------------------------------------------------------------------------
// Scenario 1: Early Blind Empty State + 1-click Canon Base Overlay
// ---------------------------------------------------------------------------
export async function setupS1(demoTpl) {
  const p = basePack(demoTpl);
  addDefaultEvent(p);
  addPerson(p, 'su_lan', '苏澜', '北岸灯塔守灯人');
  addPerson(p, 'chen_mo', '陈默', '船坞机械师');
  addPerson(p, 'xu_qing', '许清', '航道领航员');
  addPerson(p, 'zhou_chen', '周沉', '巡检署执事');
  addPerson(p, 'lu_yan', '陆严', '巡检署书记官');
  addPerson(p, 'unseen_npc', '未登场幕后客', '尚未在本局出现的远方人物');

  // Pack canon base relations exist among appeared cast AND with unseen_npc (no initial org clique yet)
  addPackRel(p, 'su_lan', 'chen_mo', '生死搭档');
  addPackRel(p, 'chen_mo', 'xu_qing', '信赖挚友');
  addPackRel(p, 'su_lan', 'xu_qing', '并肩战友');
  addPackRel(p, 'zhou_chen', 'lu_yan', '同僚拍档');
  addPackRel(p, 'zhou_chen', 'unseen_npc', '秘密幕僚');
  addPackRel(p, 'su_lan', 'zhou_chen', '港务宿敌对立');

  const player = 'rt.player.hero';
  // Story has 0 positive ties yet (only 1 neutral passing note & separate solo introductions), while 5 pack NPCs have appeared
  // (unseen_npc has NEVER appeared in story!)
  const manualRecords = [
    makePlayerRecord(player, '林雾', null),
    makeOccRecord({
      occurrenceId: 'occ-s1-0',
      title: '北岸渡口报到',
      account: '林雾清晨独自抵达北岸码头办理登岸登记。',
      actors: [player],
      affected: [],
      locations: [],
      time: { lo: 1500, hi: 1500, precision: 'minute' },
      outcome: [],
      causes: [],
      refPhrases: [],
      origin: 'gm',
      visibility: { mode: 'public', knower_ids: [] },
    }),
    makeOccRecord({
      occurrenceId: 'occ-s1-1',
      title: '灯塔值班记录',
      account: '苏澜清晨在灯塔顶部擦拭主透镜。',
      actors: ['su_lan'],
      affected: [],
      locations: [],
      time: { lo: 1505, hi: 1505, precision: 'minute' },
      outcome: [],
      causes: [],
      refPhrases: [],
      origin: 'gm',
      visibility: { mode: 'public', knower_ids: [] },
    }),
    makeOccRecord({
      occurrenceId: 'occ-s1-2',
      title: '船坞检修登记',
      account: '陈默在船坞门口核对工具清单。',
      actors: ['chen_mo'],
      affected: [],
      locations: [],
      time: { lo: 1510, hi: 1510, precision: 'minute' },
      outcome: [],
      causes: [],
      refPhrases: [],
      origin: 'gm',
      visibility: { mode: 'public', knower_ids: [] },
    }),
    makeOccRecord({
      occurrenceId: 'occ-s1-3',
      title: '航标站值班',
      account: '许清独自检查潮汐航标灯。',
      actors: ['xu_qing'],
      affected: [],
      locations: [],
      time: { lo: 1515, hi: 1515, precision: 'minute' },
      outcome: [],
      causes: [],
      refPhrases: [],
      origin: 'gm',
      visibility: { mode: 'public', knower_ids: [] },
    }),
    makeOccRecord({
      occurrenceId: 'occ-s1-4',
      title: '港区南闸巡视',
      account: '周沉在南闸登记货船通行证。',
      actors: ['zhou_chen'],
      affected: [],
      locations: [],
      time: { lo: 1520, hi: 1520, precision: 'minute' },
      outcome: [],
      causes: [],
      refPhrases: [],
      origin: 'gm',
      visibility: { mode: 'public', knower_ids: [] },
    }),
    makeOccRecord({
      occurrenceId: 'occ-s1-5',
      title: '税关文书核对',
      account: '陆严整理本季税关入港名录。',
      actors: ['lu_yan'],
      affected: [],
      locations: [],
      time: { lo: 1525, hi: 1525, precision: 'minute' },
      outcome: [],
      causes: [],
      refPhrases: [],
      origin: 'gm',
      visibility: { mode: 'public', knower_ids: [] },
    }),
  ];

  const { panel } = await mountCampaign({
    demoTpl,
    packObj: p,
    playerId: player,
    playerName: '林雾',
    playerOrg: null,
    manualRecords,
    chatId: 'm21-s1',
  });
  panel.openAt({ mode: 'current', panel: 'relations' });
}

// ---------------------------------------------------------------------------
// Scenario 2 & 3: Rich Multi-Faction World (4 factions + bridges + anchors + pagination >24)
// ---------------------------------------------------------------------------
export async function setupS2S3(demoTpl) {
  const p = basePack(demoTpl);
  addDefaultEvent(p);
  addPlace(p, 'pl_north_dock', '北岸灯塔港');

  // Faction 0: 北港灯塔会 (has player + 3 core members)
  addPerson(p, 'su_lan', '苏澜', '北岸灯塔守灯人');
  addPerson(p, 'chen_mo', '陈默', '船坞机械师');
  addPerson(p, 'xu_qing', '许清', '航道领航员');
  // Faction 1: 铁穹巡检署 (4 members, conflict with Faction 0)
  addPerson(p, 'zhou_chen', '周沉', '巡检署执事');
  addPerson(p, 'lu_yan', '陆严', '巡检署书记官');
  addPerson(p, 'han_feng', '韩锋', '巡检署缉私队长');
  addPerson(p, 'bai_heng', '白衡', '港口稽查官');
  // Faction 2: 观星学会 (3 members, ally liaison with Faction 0)
  addPerson(p, 'qin_zhao', '秦昭', '观星学会首席观测员');
  addPerson(p, 'jiang_ning', '江宁', '潮汐星图绘制师');
  addPerson(p, 'ye_qing', '叶青', '古籍译员');
  // Faction 3: 风车工坊 (3 members, isolated peaceful cluster for filter chips verification)
  addPerson(p, 'wen_xu', '温叙', '风车工坊总技师');
  addPerson(p, 'gu_yuan', '顾远', '齿轮修表匠');
  addPerson(p, 'shen_chuan', '沈川', '水闸维修师');
  // Unclustered lone NPCs (2)
  addPerson(p, 'lone_a', '游商阿九', '流动货商');
  addPerson(p, 'lone_b', '旧书摊主', '旧港摊主');

  // Add 14 minor dockworkers (7 independent pairs) so total edges > 26 (triggers desktop 24-edge pagination!)
  for (let i = 1; i <= 14; i++) {
    addPerson(p, 'dock_' + i, '外港工匠' + i, '港区雇员');
  }

  addOrg(p, 'org_harbor', '北港灯塔会', ['su_lan', 'chen_mo', 'xu_qing'], 'su_lan');
  addOrg(p, 'org_iron', '铁穹巡检署', ['zhou_chen', 'lu_yan', 'han_feng', 'bai_heng'], 'zhou_chen');
  addOrg(p, 'org_star', '观星学会', ['qin_zhao', 'jiang_ning', 'ye_qing'], 'qin_zhao');
  addOrg(p, 'org_mill', '风车工坊', ['wen_xu', 'gu_yuan', 'shen_chuan'], 'wen_xu');

  const player = 'rt.player.hero';
  const manualRecords = [
    makePlayerRecord(player, '林雾', 'org_harbor'),
    // Faction 0 strong intra ties
    makeRelRecord(player, 'su_lan', '生死搭档', 1500),
    makeRelRecord(player, 'chen_mo', '信赖挚友', 1505),
    makeRelRecord('su_lan', 'chen_mo', '多年拍档', 1510),
    makeRelRecord('su_lan', 'xu_qing', '同门战友', 1515),
    makeRelRecord('chen_mo', 'xu_qing', '协作搭档', 1520),
    // Faction 1 strong intra ties
    makeRelRecord('zhou_chen', 'lu_yan', '心腹副官', 1525),
    makeRelRecord('zhou_chen', 'han_feng', '直属战友', 1530),
    makeRelRecord('zhou_chen', 'bai_heng', '同僚下属', 1535),
    makeRelRecord('lu_yan', 'han_feng', '密切搭档', 1540),
    makeRelRecord('han_feng', 'bai_heng', '巡逻伙伴', 1545),
    // Faction 2 strong intra ties
    makeRelRecord('qin_zhao', 'jiang_ning', '师徒搭档', 1550),
    makeRelRecord('qin_zhao', 'ye_qing', '信赖挚友', 1555),
    makeRelRecord('jiang_ning', 'ye_qing', '研学同伴', 1560),
    // Faction 3 strong intra ties (NO cross-bridges or conflicts)
    makeRelRecord('wen_xu', 'gu_yuan', '师徒挚友', 1565),
    makeRelRecord('wen_xu', 'shen_chuan', '工坊搭档', 1570),
    makeRelRecord('gu_yuan', 'shen_chuan', '同门协作', 1575),
    // Cross-community bridges:
    // 1) Bitter enemy conflict between Faction 0 & Faction 1 (both relation + active grudge!)
    makeRelRecord('su_lan', 'zhou_chen', '航道封锁死敌宿敌', 1580),
    makeGrudgeRecord('zhou_chen', player, '私放被扣补给船结下深仇', 1585),
    makeRelRecord('xu_qing', 'han_feng', '缉私冲突对立劲敌', 1588),
    // 2) Ally liaison bridge between Faction 0 & Faction 2
    makeRelRecord('chen_mo', 'qin_zhao', '潮汐星图合作联络人', 1590),
    makeRelRecord(player, 'jiang_ning', '可靠情报线人', 1592),
    // 3) Secondary conflict between Faction 1 & Faction 2 (so Faction 0 has multiple bridges too)
    makeRelRecord('lu_yan', 'ye_qing', '古籍查封摩擦对立', 1594),
    makeRelRecord('chen_mo', 'ye_qing', '旧图纸互助盟友', 1596),
    // Unclustered people appear in public occurrence (no cluster ties)
    makeOccRecord({
      occurrenceId: 'occ-harbor-watch',
      title: '北岸水闸联合值守',
      account: '林雾与苏澜、陈默在暴风夜合力稳住北岸水闸，护住了整排灯塔泊位。',
      actors: [player, 'su_lan', 'chen_mo'],
      affected: [],
      locations: ['pl_north_dock'],
      time: { lo: 1620, hi: 1620, precision: 'minute' },
      outcome: [],
      causes: [],
      refPhrases: [],
      origin: 'gm',
      visibility: { mode: 'public', knower_ids: [] },
    }),
    // Unclustered lone NPCs (only hostile/grudge edges, 0 positive ties -> stay unclustered!)
    makeRelRecord('lone_a', 'zhou_chen', '因税卡罚款敌视对立', 1625),
    makeRelRecord('lone_b', 'han_feng', '因扣留古书仇视反目', 1630),
    makeOccRecord({
      occurrenceId: 'occ-lone-a',
      title: '东街货摊偶遇',
      account: '游商阿九独自在东街整理远港货箱。',
      actors: ['lone_a'],
      affected: [],
      locations: [],
      time: { lo: 1625, hi: 1625, precision: 'minute' },
      outcome: [],
      causes: [],
      refPhrases: [],
      origin: 'gm',
      visibility: { mode: 'public', knower_ids: [] },
    }),
    makeOccRecord({
      occurrenceId: 'occ-lone-b',
      title: '旧港书摊开张',
      account: '旧书摊主独自支起防雨帆布整理旧地图。',
      actors: ['lone_b'],
      affected: [],
      locations: [],
      time: { lo: 1630, hi: 1630, precision: 'minute' },
      outcome: [],
      causes: [],
      refPhrases: [],
      origin: 'gm',
      visibility: { mode: 'public', knower_ids: [] },
    }),
    makeOccRecord({
      occurrenceId: 'occ-iron-blockade',
      title: '铁穹巡检署夜查码头',
      account: '周沉与韩锋带队封锁南岸栈桥，彻夜盘查所有进出货船。',
      actors: ['zhou_chen', 'han_feng'],
      affected: [],
      locations: ['pl_north_dock'],
      time: { lo: 1640, hi: 1640, precision: 'minute' },
      outcome: [],
      causes: [],
      refPhrases: [],
      origin: 'gm',
      visibility: { mode: 'public', knower_ids: [] },
    }),
  ];

  // Add 7 isolated minor pairs (+14 nodes, +7 edges -> total 28+ edges > 24 pageSize!)
  for (let i = 1; i <= 14; i += 2) {
    manualRecords.push(makeRelRecord('dock_' + i, 'dock_' + (i + 1), '同班水手', 1490 + i));
  }

  // Living World batch: 1 public pulse (visible anchor) + secretTruth & PersonalAgenda (MUST NOT leak!)
  const livingWorldBatches = [
    {
      id: 'lw-b1',
      at: Date.now(),
      kind: 'evolve',
      tick: 1660,
      ops: [
        {
          kind: 'upsert_pulse',
          pulse: {
            id: 'pulse_lens_ship',
            stage: 'foreshadowed',
            topicLabel: '灯塔补给动态',
            entityIds: ['su_lan', 'chen_mo'],
            placeIds: ['pl_north_dock'],
            orgIds: ['org_harbor'],
            secretTruth: 'SECRET_TRUTH_DO_NOT_LEAK',
            circleScoped: null,
            publicOpen: {
              medium: '港务布告',
              publicBasis: '北岸港务站张贴补给船入港通告',
              headline: '灯塔主透镜补给船今晚入港',
              summary: '北港灯塔会已派员清点码头泊位，预计子夜前完成透镜吊装。',
              scheduledTick: 2 * 1440 + 18 * 60,
              anonymous: false,
              unverified: false,
            },
            createdTick: 1650,
            updatedTick: 1660,
            expiresTick: 4 * 1440,
          },
        },
        {
          kind: 'upsert_agenda',
          agenda: {
            clusterKey: 'zhou_chen',
            entityId: 'zhou_chen',
            goal: 'SECRET_GOAL_DO_NOT_LEAK',
            progress: '推进中',
            nextMove: '夜查南岸仓库',
            expectedBeat: '明晚截留补给船',
            publicSummary: '周沉近日频繁巡视南岸码头。',
            privatePlan: 'SECRET_AGENDA_DO_NOT_LEAK',
            locationId: 'pl_north_dock',
            lastTick: 1660,
            active: true,
            source: 'evolve',
          },
        },
      ],
    },
  ];

  const { panel } = await mountCampaign({
    demoTpl,
    packObj: p,
    playerId: player,
    playerName: '林雾',
    playerOrg: { id: 'org_harbor', name: '北港灯塔会' },
    manualRecords,
    livingWorldBatches,
    chatId: 'm21-s2s3',
  });
  panel.openAt({ mode: 'current', panel: 'relations' });
}

// ---------------------------------------------------------------------------
// Scenario 4: Blind vs Spoiler & M15 Anti-Spoiler Parity
// ---------------------------------------------------------------------------
export async function setupS4(demoTpl) {
  function buildPack(withSecretLink) {
    const p = basePack(demoTpl);
    const src = p.sources[0].id;
    addDefaultEvent(p);
    // Faction A: 旧书铺
    addPerson(p, 'mira', '米拉', '表面是书店掌柜，暗中统领夜巡团SECRET_BIO_LEAK');
    addPerson(p, 'su_qing', '苏青', '旧书铺伙计');
    addPerson(p, 'zhou_ning', '周宁', '装帧学徒');
    // Faction B: 夜巡团
    addPerson(p, 'mask_crow', '夜鸦', '蒙面夜巡联络人');
    addPerson(p, 'iron_hand', '铁手', '夜巡护卫');
    addPerson(p, 'gray_wolf', '灰狼', '夜巡斥候');
    // Faction C: 盐港会 (grudge holder targeting player's secret alter-ego)
    addPerson(p, 'red_wolf', '赤狼', '盐港会打手');
    addPerson(p, 'bear_wu', '狂熊', '盐港会副手');
    addPerson(p, 'viper_li', '毒蝎', '盐港会眼线');
    // Player's secret alter-ego & faction D
    addPerson(p, 'silver_fox', '银狐', '匿名侠客');
    addPerson(p, 'night_owl', '夜枭', '匿名线人');
    addPerson(p, 'swift_hawk', '暗隼', '匿名斥候');

    addOrg(p, 'org_book', '旧书铺', ['mira', 'su_qing', 'zhou_ning'], 'mira');
    addOrg(p, 'org_night', '夜巡团', ['mask_crow', 'iron_hand', 'gray_wolf'], 'mask_crow');
    addOrg(p, 'org_salt', '盐港会', ['red_wolf', 'bear_wu', 'viper_li'], 'red_wolf');
    addOrg(p, 'org_veil', '无名互助会', ['silver_fox', 'night_owl', 'swift_hawk'], 'silver_fox');

    addPackRel(p, 'mira', 'su_qing', '挚友搭档');
    addPackRel(p, 'su_qing', 'zhou_ning', '同店伙伴');
    addPackRel(p, 'mira', 'zhou_ning', '师徒照应');
    addPackRel(p, 'mask_crow', 'iron_hand', '生死战友');
    addPackRel(p, 'iron_hand', 'gray_wolf', '默契搭档');
    addPackRel(p, 'mask_crow', 'gray_wolf', '心腹斥候');
    addPackRel(p, 'red_wolf', 'bear_wu', '结义同伙');
    addPackRel(p, 'bear_wu', 'viper_li', '同伙搭档');
    addPackRel(p, 'silver_fox', 'night_owl', '互助盟友');
    addPackRel(p, 'night_owl', 'swift_hawk', '搭档伙伴');

    if (withSecretLink) {
      p.identity_links = [
        {
          people: ['mira', 'mask_crow'],
          mode: 'same_body',
          secrecy: 'secret',
          knower_ids: [],
          note: 'SECRET_IDENTITY_LINK_TOKEN',
          source_refs: [src],
        },
      ];
    }
    return p;
  }

  const player = 'rt.player.civilian';
  function makeRecords(withSecretRecords) {
    const recs = [
      makePlayerRecord(player, '林雾', 'org_book'),
      // Civilian player in Faction A
      makeRelRecord(player, 'mira', '书店挚友', 1500),
      makeRelRecord(player, 'su_qing', '信赖朋友', 1505),
      makeRelRecord('mira', 'su_qing', '挚友搭档', 1510),
      makeRelRecord('su_qing', 'zhou_ning', '同店伙伴', 1512),
      // Faction B
      makeRelRecord('mask_crow', 'iron_hand', '生死战友', 1515),
      makeRelRecord('iron_hand', 'gray_wolf', '默契搭档', 1518),
      makeRelRecord('mask_crow', 'gray_wolf', '心腹斥候', 1520),
      // Faction C
      makeRelRecord('red_wolf', 'bear_wu', '结义同伙', 1522),
      makeRelRecord('bear_wu', 'viper_li', '同伙搭档', 1525),
      makeRelRecord('red_wolf', 'viper_li', '帮派亲信', 1527),
      // Faction D (alter-ego silver_fox)
      makeRelRecord('silver_fox', 'night_owl', '互助盟友', 1530),
      makeRelRecord('night_owl', 'swift_hawk', '搭档伙伴', 1532),
      makeRelRecord('silver_fox', 'swift_hawk', '并肩战友', 1535),
      // Grudge from red_wolf strictly targeting secret alter-ego silver_fox (NOT civilian player!)
      makeGrudgeRecord('red_wolf', 'silver_fox', '劫走盐港走私账簿', 1545),
      // Player's own persona secret guise (player knows their own guise; used to prove enemy grudge targeting silver_fox never leaks onto civilian player)
      makeIdLinkRecord([
        { a: player, b: 'silver_fox', mode: 'same_body', secrecy: 'secret', quote: 'PLAYER_SELF_GUISE', source: 'persona' },
      ], 1480),
      // Public occurrence for Faction A
      makeOccRecord({
        occurrenceId: 'occ-s4-pub',
        title: '旧书铺晒书集市',
        account: '林雾与米拉、苏青在街口整理善本古籍。',
        actors: [player, 'mira', 'su_qing'],
        affected: [],
        locations: [],
        time: { lo: 1560, hi: 1560, precision: 'minute' },
        outcome: [],
        causes: [],
        refPhrases: [],
        origin: 'gm',
        visibility: { mode: 'public', knower_ids: [] },
      }),
    ];
    if (withSecretRecords) {
      // Secret occurrence between mira & mask_crow (player is NOT knower)
      recs.push(makeOccRecord({
        occurrenceId: 'occ-s4-secret',
        title: 'SECRET_OCCURRENCE_TOKEN',
        account: 'SECRET_OCCURRENCE_ACCOUNT_TOKEN',
        actors: ['mira', 'mask_crow'],
        affected: [],
        locations: [],
        time: { lo: 1570, hi: 1570, precision: 'minute' },
        outcome: [],
        causes: [],
        refPhrases: [],
        origin: 'gm',
        visibility: { mode: 'secret', knower_ids: ['mira'] },
      }));
    }
    return recs;
  }

  const secretLwBatches = [
    {
      id: 'lw-s4-secret',
      at: Date.now(),
      kind: 'evolve',
      tick: 1580,
      ops: [
        {
          kind: 'upsert_pulse',
          pulse: {
            id: 'pulse_s4_secret_only',
            stage: 'brewing',
            topicLabel: 'SECRET_PULSE_TOPIC_TOKEN',
            entityIds: ['mira', 'mask_crow'],
            placeIds: [],
            orgIds: ['org_book'],
            secretTruth: 'SECRET_PULSE_TRUTH_TOKEN',
            circleScoped: null,
            publicOpen: null,
            createdTick: 1575,
            updatedTick: 1580,
            expiresTick: null,
          },
        },
      ],
    },
  ];

  // First compute parity baseline WITHOUT secret same_body link
  const packNo = buildPack(false);
  const { engine: engNo } = await mountCampaign({
    demoTpl,
    packObj: packNo,
    playerId: player,
    playerName: '林雾',
    playerOrg: { id: 'org_book', name: '旧书铺' },
    manualRecords: makeRecords(false),
    livingWorldBatches: [],
    chatId: 'm21-s4-no',
  });
  const blindOvNo = engNo.factionOverview('canon', false, false);
  const blindMapNo = engNo.relationshipMap('canon', false, false);
  const blindStoryNo = engNo.factionOverview('story', false, false);

  // Now mount WITH secret same_body link + secret occurrence + secretTruth pulse + alter-ego grudge
  const packSec = buildPack(true);
  const { engine: engSec, panel } = await mountCampaign({
    demoTpl,
    packObj: packSec,
    playerId: player,
    playerName: '林雾',
    playerOrg: { id: 'org_book', name: '旧书铺' },
    manualRecords: makeRecords(true),
    livingWorldBatches: secretLwBatches,
    chatId: 'm21-s4-sec',
  });
  const blindOvSec = engSec.factionOverview('canon', false, false);
  const blindMapSec = engSec.relationshipMap('canon', false, false);
  const blindStorySec = engSec.factionOverview('story', false, false);

  // Also test canon parity with identical baseStateHash check via packFactions
  const packFacNo = engNo.packFactions(JSON.stringify(packNo), false);
  const packFacSec = engSec.packFactions(JSON.stringify(packSec), false);

  panel.openAt({ mode: 'current', panel: 'relations' });
  window.__m21S4Parity = {
    blindOvEqual: JSON.stringify(blindOvSec) === JSON.stringify(blindOvNo),
    blindMapEqual: JSON.stringify(blindMapSec) === JSON.stringify(blindMapNo),
    packFacEqual: JSON.stringify(packFacSec) === JSON.stringify(packFacNo),
    storyGrudges: (blindStorySec?.bridges || []).filter((b) => b.source === 'grudge'),
    storyNoGrudges: (blindStoryNo?.bridges || []).filter((b) => b.source === 'grudge'),
    blindStoryJson: JSON.stringify(blindStorySec),
  };
}

// ---------------------------------------------------------------------------
// Scenario 5: 920-Node / 1,600-Edge Scale Gate + 320px 7-Tab ZH/EN
// ---------------------------------------------------------------------------
export async function setupS5Scale(demoTpl) {
  const p = basePack(demoTpl);
  addDefaultEvent(p);
  const NUM_GROUPS = 23;
  const GROUP_SIZE = 40; // 23 * 40 = 920 nodes!
  const PREFIXES = [
    '北岸', '南湾', '东埠', '西港', '青岚', '铁穹', '观星', '风车',
    '白帆', '盐仓', '钟楼', '书库', '渡口', '船坞', '桥塔', '铁道',
    '灯塔', '石阶', '灰瓦', '松林', '潮汐', '云梯', '沙洲',
  ];

  for (let g = 0; g < NUM_GROUPS; g++) {
    const members = [];
    for (let i = 0; i < GROUP_SIZE; i++) {
      const id = 'n_' + g + '_' + i;
      members.push(id);
      addPerson(p, id, PREFIXES[g] + '成员' + i, '区域成员');
    }
    addOrg(p, 'org_g_' + g, PREFIXES[g] + '商会', members, members[0]);
  }

  // Build exactly ~1,600 edges across the 920 nodes:
  // Each group of 40: hub (0) connected to 1..39 (39 edges) + ring/chords (28 edges) = 67 edges/group -> 23*67 = 1,541 intra edges
  // Plus 60 cross-group bridges (30 ally + 30 conflict) -> 1,601 total edges!
  let edgeCount = 0;
  for (let g = 0; g < NUM_GROUPS; g++) {
    const hub = 'n_' + g + '_0';
    for (let i = 1; i < GROUP_SIZE; i++) {
      addPackRel(p, hub, 'n_' + g + '_' + i, '信赖搭档');
      edgeCount++;
    }
    for (let i = 1; i <= 28; i++) {
      addPackRel(p, 'n_' + g + '_' + i, 'n_' + g + '_' + (i + 1), '同盟伙伴');
      edgeCount++;
    }
  }
  for (let g = 0; g < NUM_GROUPS; g++) {
    const next1 = (g + 1) % NUM_GROUPS;
    const next2 = (g + 2) % NUM_GROUPS;
    addPackRel(p, 'n_' + g + '_1', 'n_' + next1 + '_2', '跨港合作联络人');
    edgeCount++;
    addPackRel(p, 'n_' + g + '_3', 'n_' + next2 + '_4', '航道宿敌对立冲突');
    edgeCount++;
    if (g < 14) {
      const next3 = (g + 3) % NUM_GROUPS;
      addPackRel(p, 'n_' + g + '_5', 'n_' + next3 + '_6', g % 2 === 0 ? '盟友支援' : '宿敌冲突');
      edgeCount++;
    }
  }

  const player = 'rt.player.scale';
  const manualRecords = [makePlayerRecord(player, '林雾', 'org_g_0')];

  const { engine, panel } = await mountCampaign({
    demoTpl,
    packObj: p,
    playerId: player,
    playerName: '林雾',
    playerOrg: { id: 'org_g_0', name: '北岸商会' },
    manualRecords,
    chatId: 'm21-s5-scale',
  });

  // Measure cold buildFactionOverview (algorithm) + UI render latency in pack mode (all 920 nodes / 1,601 edges)
  Core.clearFactionOverviewCache();
  const tAlgoStart = performance.now();
  const overview = engine.factionOverview('canon', false, false);
  const algoMs = performance.now() - tAlgoStart;

  panel.openAt({ mode: 'pack', panel: 'relations' });
  const tRenderStart = performance.now();
  panel.el.querySelector('[data-act="factions"]').click();
  // Force synchronous layout flush to measure true paint-ready render cost
  void panel.el.offsetHeight;
  const renderMs = performance.now() - tRenderStart;

  window.__m21S5Metrics = {
    nodeCount: NUM_GROUPS * GROUP_SIZE,
    edgeCount,
    algoMs,
    renderMs,
    communityCount: overview.communities.length,
    totalBridges: overview.totalBridgeCount,
    maxVisibleBridgesPerCard: Math.max(
      0,
      ...[...panel.el.querySelectorAll('.cg-fac-card')].map(
        (c) => c.querySelectorAll(':scope > .cg-fac-sec > .cg-fac-bridges > .cg-fac-bridge').length,
      ),
    ),
    hasNaNText: /\\bNaN\\b/.test(panel.el.querySelector('.cg-factions-wrap')?.textContent || ''),
  };
}
`;

const capturedShots = [];

async function makePage(browser, { width, height, theme }) {
  const isMobile = width < 900;
  const page = await browser.newPage({
    viewport: { width, height },
    isMobile,
    hasTouch: isMobile,
  });
  page.setDefaultTimeout(10000);
  const pageErrors = [];
  const consoleErrors = [];
  page.on('pageerror', (err) => pageErrors.push(String(err?.stack || err?.message || err)));
  page.on('console', (msg) => {
    if (msg.type() === 'error') consoleErrors.push(msg.text());
  });

  await page.route('**/*', (route) => {
    const url = route.request().url();
    if (url === 'http://localhost/m21') {
      return route.fulfill({
        contentType: 'text/html; charset=utf-8',
        body: `<!doctype html>
<html lang="zh-CN" class="${theme === 'light' ? 'm21-light' : 'm21-dark'}">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <style>
    body { margin: 0; background: #141820; color: #eceef6; font-family: system-ui, -apple-system, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif; }
  </style>
</head>
<body></body>
</html>`,
      });
    }
    if (url === 'http://localhost/canon-core.mjs') {
      return route.fulfill({ contentType: 'text/javascript; charset=utf-8', body: distCoreText });
    }
    if (url === 'http://localhost/m21-harness.mjs') {
      return route.fulfill({ contentType: 'text/javascript; charset=utf-8', body: HARNESS_MODULE_JS });
    }
    return route.abort('blockedbyclient');
  });

  await page.goto('http://localhost/m21');
  await page.addStyleTag({ content: styleCssText });
  if (theme === 'light') {
    await page.addStyleTag({ content: LIGHT_THEME_CSS });
  }

  await page.evaluate(async () => {
    window.__nativeDialogs = [];
    window.alert = (m) => { window.__nativeDialogs.push({ type: 'alert', msg: String(m) }); };
    window.confirm = (m) => { window.__nativeDialogs.push({ type: 'confirm', msg: String(m) }); return false; };
    window.prompt = (m) => { window.__nativeDialogs.push({ type: 'prompt', msg: String(m) }); return null; };
    window.M21 = await import('/m21-harness.mjs');
  });

  async function assertClean(label) {
    const vp = page.viewportSize();
    const audit = await page.evaluate(() => {
      const root = document.querySelector('#canon-graph-panel');
      if (!root) return { missing: true, overflows: [], offscreen: [], squished: [], pillOverlap: [], nativeDialogs: window.__nativeDialogs || [] };
      const vw = window.innerWidth;
      const isVisible = (el) => {
        if (!el || el.hidden) return false;
        const cs = getComputedStyle(el);
        if (cs.display === 'none' || cs.visibility === 'hidden' || cs.opacity === '0') return false;
        const r = el.getBoundingClientRect();
        return r.width > 0 && r.height > 0;
      };
      const intersects = (a, b) => a.left < b.right - 1 && a.right > b.left + 1 && a.top < b.bottom - 1 && a.bottom > b.top + 1;

      const nodes = [
        root,
        ...root.querySelectorAll([
          '.cg-head', '.cg-source', '.cg-pages', '.cg-bar', '.cg-detail',
          '.cg-factions-wrap', '.cg-fac-summary', '.cg-fac-filters', '.cg-fac-grid',
          '.cg-fac-card', '.cg-fac-head', '.cg-fac-meta', '.cg-fac-bridge',
          '.cg-fac-anchor', '.cg-fac-foot', '.cg-fac-empty', '.cg-fac-unclustered',
          '.cn-bar', '.cn-stage', '.cn-comm-pill',
          'button', 'select',
        ].join(',')),
      ];

      const seen = new Set();
      const overflows = [];
      const offscreen = [];
      const squished = [];

      for (const el of nodes) {
        if (seen.has(el) || !isVisible(el)) continue;
        seen.add(el);
        const closed = el.closest('details:not([open])');
        if (closed && !el.closest('summary')) continue;
        if (el.closest('.cg-source .cg-tabs')) continue;
        if (el.clientWidth > 0 && el.scrollWidth - el.clientWidth > 2) {
          overflows.push({
            tag: el.tagName.toLowerCase(),
            cls: typeof el.className === 'string' ? el.className.slice(0, 60) : '',
            text: (el.textContent || '').trim().slice(0, 28),
            scrollWidth: el.scrollWidth,
            clientWidth: el.clientWidth,
            diff: el.scrollWidth - el.clientWidth,
          });
        }
        if (el.tagName === 'BUTTON' || el.tagName === 'SELECT') {
          const r = el.getBoundingClientRect();
          if (r.width < 20 || r.height < 20) {
            squished.push({
              tag: el.tagName.toLowerCase(),
              cls: typeof el.className === 'string' ? el.className.slice(0, 40) : '',
              text: (el.textContent || el.getAttribute('aria-label') || '').trim().slice(0, 24),
              w: Math.round(r.width),
              h: Math.round(r.height),
            });
          }
          let insideHScroll = false;
          for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) {
            const pcs = getComputedStyle(p);
            if ((pcs.overflowX === 'auto' || pcs.overflowX === 'scroll') && p.getBoundingClientRect().right <= vw + 1) {
              insideHScroll = true;
              break;
            }
          }
          if (!insideHScroll && (r.left < -1 || r.right > vw + 1)) {
            offscreen.push({
              tag: el.tagName.toLowerCase(),
              cls: typeof el.className === 'string' ? el.className.slice(0, 40) : '',
              text: (el.textContent || el.getAttribute('aria-label') || '').trim().slice(0, 24),
              left: Math.round(r.left),
              right: Math.round(r.right),
              vw,
            });
          }
        }
      }

      const docOverflow = document.documentElement.scrollWidth - window.innerWidth;
      if (docOverflow > 2) {
        overflows.push({ tag: 'html', cls: '', text: '', scrollWidth: document.documentElement.scrollWidth, clientWidth: window.innerWidth, diff: docOverflow });
      }

      // Check .cn-comm-pill non-overlap with .cn-pagination and .cn-zoom
      const pillOverlap = [];
      const pill = root.querySelector('.cn-comm-pill');
      if (pill && isVisible(pill)) {
        const pr = pill.getBoundingClientRect();
        for (const otherSel of ['.cn-pagination', '.cn-zoom']) {
          const o = root.querySelector(otherSel);
          if (o && isVisible(o) && intersects(pr, o.getBoundingClientRect())) {
            pillOverlap.push({ otherSel, pill: pr.toJSON(), other: o.getBoundingClientRect().toJSON() });
          }
        }
      }

      return {
        missing: false,
        overflows,
        offscreen,
        squished,
        pillOverlap,
        nativeDialogs: (window.__nativeDialogs || []).slice(),
      };
    });

    assert.equal(audit.missing, false, `${label}: #canon-graph-panel missing`);
    assert.deepEqual(audit.nativeDialogs, [], `${label}: native dialog triggered`);
    assert.deepEqual(audit.overflows, [], `${label} (${vp.width}x${vp.height}): horizontal overflow > 2px: ${JSON.stringify(audit.overflows)}`);
    assert.deepEqual(audit.offscreen, [], `${label} (${vp.width}x${vp.height}): offscreen controls: ${JSON.stringify(audit.offscreen)}`);
    assert.deepEqual(audit.squished, [], `${label} (${vp.width}x${vp.height}): squished controls: ${JSON.stringify(audit.squished)}`);
    assert.deepEqual(audit.pillOverlap, [], `${label} (${vp.width}x${vp.height}): .cn-comm-pill overlaps controls: ${JSON.stringify(audit.pillOverlap)}`);
    assert.deepEqual(pageErrors, [], `${label}: pageerror: ${pageErrors.join(' | ')}`);
    assert.deepEqual(consoleErrors, [], `${label}: console.error: ${consoleErrors.join(' | ')}`);
  }

  async function shot(filename, desc) {
    await assertClean(filename);
    if (!SHOTS_DIR) return;
    const file = join(SHOTS_DIR, filename);
    await page.screenshot({ path: file, fullPage: false });
    capturedShots.push({ file, desc });
  }

  return { page, pageErrors, consoleErrors, assertClean, shot };
}

const browser = await chromium.launch({ headless: true });

try {
  // =========================================================================
  // S1: Early Blind Empty State (1440x900 dark)
  // =========================================================================
  {
    const { page, assertClean, shot } = await makePage(browser, { width: 1440, height: 900, theme: 'dark' });
    await page.evaluate((demo) => window.M21.setupS1(demo), rawDemoPack);
    await page.click('[data-act="factions"]');

    const s1Before = await page.evaluate(() => ({
      emptyVisible: !!document.querySelector('.cg-fac-empty'),
      ctaVisible: !!document.querySelector('[data-act="faction-enable-canon-base"]'),
      spoilCount: document.querySelectorAll('.cg-spoil').length,
      cardCount: document.querySelectorAll('.cg-fac-card').length,
      text: document.querySelector('.cg-factions-wrap')?.textContent || '',
    }));
    assert.equal(s1Before.emptyVisible, true, 'S1: .cg-fac-empty must render');
    assert.equal(s1Before.ctaVisible, true, 'S1: 1-click enable canon base CTA must render');
    assert.equal(s1Before.spoilCount, 0, 'S1: .cg-spoil must not exist in current mode');
    assert.equal(s1Before.cardCount, 0, 'S1: 0 faction cards before enabling canon base');
    assert.ok(!s1Before.text.includes('未登场幕后客'), 'S1: unappeared NPC must not leak before overlay');

    await shot('01-1440-dark-empty.png', 'S1: 1440x900 dark early blind empty state with 1-click canon base CTA');

    await page.click('[data-act="faction-enable-canon-base"]');
    const s1After = await page.evaluate(() => ({
      canonBaseChecked: !!document.querySelector('.cn-canon-base')?.checked,
      cardCount: document.querySelectorAll('.cg-fac-card').length,
      text: document.querySelector('.cg-factions-wrap')?.textContent || '',
    }));
    assert.equal(s1After.canonBaseChecked, true, 'S1: clicking CTA must check .cn-canon-base');
    assert.ok(s1After.cardCount >= 2, `S1: canon base overlay must form >=2 factions, got ${s1After.cardCount}`);
    assert.ok(!s1After.text.includes('未登场幕后客'), 'S1: canon base overlay must NEVER leak unappeared NPC');
    await assertClean('S1-after-enable-canon-base');
    await page.close();
    console.log('PASS S1: Early Blind Empty State + 1-click canon base overlay');
  }

  // =========================================================================
  // S2 & S3: Multi-Faction Cards, Detail, Bidirectional Focus & Coloring (1440x900 dark)
  // =========================================================================
  {
    const { page, assertClean, shot } = await makePage(browser, { width: 1440, height: 900, theme: 'dark' });
    await page.evaluate((demo) => window.M21.setupS2S3(demo), rawDemoPack);

    // S3 pre-check: default web view has colorByCommunity === false (0 .cn-comm-s* nodes)
    const defaultWeb = await page.evaluate(() => ({
      webPressed: document.querySelector('[data-act="web"]')?.getAttribute('aria-pressed'),
      colorBtnPressed: document.querySelector('[data-act="toggle-community-color"]')?.getAttribute('aria-pressed'),
      commNodes: document.querySelectorAll('.cn-node[class*="cn-comm-s"]').length,
      pillCount: document.querySelectorAll('.cn-comm-pill').length,
    }));
    assert.equal(defaultWeb.webPressed, 'true', 'S3: relations opens on web by default');
    assert.equal(defaultWeb.colorBtnPressed, 'false', 'S3: default colorByCommunity must be false');
    assert.equal(defaultWeb.commNodes, 0, 'S3: default web view must have 0 .cn-comm-s* colored nodes');
    assert.equal(defaultWeb.pillCount, 0, 'S3: default web view must have 0 .cn-comm-pill');

    // Switch to 势力格局
    await page.click('[data-act="factions"]');
    const s2Info = await page.evaluate(() => {
      const cards = [...document.querySelectorAll('.cg-fac-card')];
      const byCard = cards.map((c) => ({
        id: c.dataset.communityId,
        slot: c.dataset.slot,
        title: c.querySelector('.cg-fac-title')?.textContent || '',
        hasYou: !!c.querySelector('.cg-fac-you'),
        orgs: [...c.querySelectorAll('.cg-fac-org')].map((o) => o.textContent),
        hubs: [...c.querySelectorAll('.cg-fac-hub')].map((h) => h.textContent),
        allyBridges: c.querySelectorAll('.cg-fac-bridge.is-ally').length,
        conflictBridges: c.querySelectorAll('.cg-fac-bridge.is-conflict').length,
        anchors: [...c.querySelectorAll('.cg-fac-anchor')].map((a) => a.textContent),
      }));
      const wrapText = document.querySelector('.cg-factions-wrap')?.textContent || '';
      const unclustered = document.querySelector('details.cg-fac-unclustered');
      return {
        cardCount: cards.length,
        byCard,
        wrapText,
        hasUnclustered: !!unclustered,
        unclusteredOpen: !!unclustered?.open,
        unclusteredBtns: unclustered ? unclustered.querySelectorAll('[data-act="faction-open-person"]').length : 0,
      };
    });

    assert.ok(s2Info.cardCount >= 4, `S2: expected >=4 faction cards, got ${s2Info.cardCount}`);
    const playerCard = s2Info.byCard.find((c) => c.hasYou);
    assert.ok(playerCard, 'S2: player community must show .cg-fac-you badge');
    assert.ok(playerCard.orgs.some((o) => o.includes('北港灯塔会')), 'S2: org pill missing on player card');
    assert.ok(playerCard.allyBridges >= 1, 'S2: ally liaison bridge missing');
    assert.ok(playerCard.conflictBridges >= 1, 'S2: hostile/grudge conflict bridge missing');
    assert.ok(playerCard.anchors.length >= 1 && playerCard.anchors.length <= 2, `S2: expected 1-2 visible anchors, got ${playerCard.anchors.length}`);
    assert.ok(s2Info.wrapText.includes('北岸水闸联合值守'), 'S2: public occurrence anchor missing');
    assert.ok(s2Info.wrapText.includes('灯塔主透镜补给船今晚入港'), 'S2: public pulse anchor missing');
    assert.ok(!s2Info.wrapText.includes('SECRET_TRUTH_DO_NOT_LEAK'), 'S2: secretTruth leaked into faction anchor!');
    assert.ok(!s2Info.wrapText.includes('SECRET_AGENDA_DO_NOT_LEAK'), 'S2: PersonalAgenda privatePlan leaked!');
    assert.ok(!s2Info.wrapText.includes('SECRET_GOAL_DO_NOT_LEAK'), 'S2: PersonalAgenda privateGoal leaked!');
    assert.equal(s2Info.hasUnclustered, true, 'S2: collapsible .cg-fac-unclustered missing');
    assert.equal(s2Info.unclusteredOpen, false, 'S2: .cg-fac-unclustered should start collapsed');
    assert.ok(s2Info.unclusteredBtns >= 2, 'S2: unclustered people missing');

    // Bitter enemies MUST NOT be in the same community!
    const ironCard = s2Info.byCard.find((c) => c.orgs.some((o) => o.includes('铁穹巡检署')) || c.hubs.some((h) => h.includes('周沉')));
    assert.ok(ironCard, 'S2: 铁穹巡检署 community card missing');
    assert.notEqual(playerCard.id, ironCard.id, 'S2: bitter enemies (林雾/苏澜 vs 周沉) MUST NOT merge into the same community!');

    await shot('02-1440-dark-factions-grid.png', 'S2: 1440x900 dark multi-faction cards grid with bridges, anchors, unclustered');

    // Expand collapsible unclustered section & re-collapse
    await page.click('details.cg-fac-unclustered > summary');
    assert.equal(await page.evaluate(() => document.querySelector('details.cg-fac-unclustered')?.open), true, 'S2: unclustered should expand');
    await assertClean('S2-unclustered-open');
    await page.click('details.cg-fac-unclustered > summary');

    // Filter chips: 含冲突 / 含跨圈桥 / 全部
    await page.click('[data-act="faction-filter"][data-filter="conflict"]');
    const conflictCount = await page.locator('.cg-fac-card').count();
    assert.ok(conflictCount >= 2 && conflictCount < s2Info.cardCount, `S2: conflict filter should narrow cards (${conflictCount} vs ${s2Info.cardCount})`);
    await page.click('[data-act="faction-filter"][data-filter="bridges"]');
    const bridgedCount = await page.locator('.cg-fac-card').count();
    assert.ok(bridgedCount >= 3 && bridgedCount < s2Info.cardCount, `S2: bridges filter should exclude unbridged faction (${bridgedCount} vs ${s2Info.cardCount})`);
    await page.click('[data-act="faction-filter"][data-filter="all"]');
    assert.equal(await page.locator('.cg-fac-card').count(), s2Info.cardCount, 'S2: all filter restores full count');

    // Blind-safe .cg-q search (match visible anchor, reject secret oracle probes)
    await page.fill('.cg-q', '北岸水闸联合值守');
    await page.waitForTimeout(260);
    assert.equal(await page.locator('.cg-fac-card').count(), 1, 'S2: .cg-q search should match visible anchor');
    for (const secretProbe of ['SECRET_TRUTH_DO_NOT_LEAK', 'SECRET_AGENDA_DO_NOT_LEAK', 'rt.player.hero']) {
      await page.fill('.cg-q', secretProbe);
      await page.waitForTimeout(260);
      assert.equal(await page.locator('.cg-fac-card').count(), 0, `S2: search oracle leaked on probe ${secretProbe}`);
    }
    await page.fill('.cg-q', '');
    await page.waitForTimeout(260);
    assert.equal(await page.locator('.cg-fac-card').count(), s2Info.cardCount, 'S2: clearing search restores all cards');

    // Click hub chip -> opens .cg-detail with [data-act="faction-locate-person"]
    await page.click('.cg-fac-hub.is-player[data-act="faction-open-person"]');
    const detailInfo = await page.evaluate(() => {
      const d = document.querySelector('.cg-detail');
      return {
        visible: !!d && !d.hidden,
        title: d?.querySelector('h3')?.textContent || '',
        hasLocateBtn: !!d?.querySelector('[data-act="faction-locate-person"]'),
      };
    });
    assert.equal(detailInfo.visible, true, 'S2: clicking hub must open .cg-detail');
    assert.equal(detailInfo.title, '林雾', 'S2: .cg-detail title must match clicked hub');
    assert.equal(detailInfo.hasLocateBtn, true, 'S2: .cg-detail must include [data-act="faction-locate-person"]');

    await shot('04-1440-dark-hub-detail.png', 'S2: 1440x900 dark hub detail drawer with locate-person button');

    // Close detail, then test S3 bidirectional community focus!
    await page.click('.cg-detail [data-act="back"]');
    await page.click(`.cg-fac-card[data-community-id="${playerCard.id}"] .cg-fac-focus[data-act="faction-focus-community"]`);

    // Switch network canvas to dark (data-light="false") for dark-theme network visual verification
    const lightChk = page.locator('input[data-layer="light"]');
    if (await lightChk.isChecked()) await lightChk.uncheck();

    const s3Focus = await page.evaluate(() => {
      const work = document.querySelector('.cn-work');
      const svg = document.querySelector('.cn-svg');
      const vb = (svg?.getAttribute('viewBox') || '').split(/\s+/).map(Number);
      return {
        webPressed: document.querySelector('[data-act="web"]')?.getAttribute('aria-pressed'),
        colorBtnPressed: document.querySelector('[data-act="toggle-community-color"]')?.getAttribute('aria-pressed'),
        showAll: work?.dataset.showAll,
        dataLight: work?.dataset.light,
        vbValid: vb.length === 4 && vb.every((n) => Number.isFinite(n)) && vb[2] > 0 && vb[3] > 0,
        focusNodes: document.querySelectorAll('.cn-node.cn-comm-focus').length,
        coloredNodes: document.querySelectorAll('.cn-node[class*="cn-comm-s"]').length,
        dimNodes: document.querySelectorAll('.cn-node.cn-dim').length,
        dimEdges: document.querySelectorAll('.cn-wire.cn-dim').length,
        conflictWires: document.querySelectorAll('.cn-wire.cn-bridge-conflict').length,
        allyWires: document.querySelectorAll('.cn-wire.cn-bridge-ally').length,
        pillText: document.querySelector('.cn-comm-pill')?.textContent || '',
      };
    });
    assert.equal(s3Focus.webPressed, 'true', 'S3: focus must switch to web');
    assert.equal(s3Focus.colorBtnPressed, 'true', 'S3: focus must enable colorByCommunity');
    assert.equal(s3Focus.showAll, 'true', 'S3: focus must auto-enable showAll when paged (>24 edges)');
    assert.equal(s3Focus.dataLight, 'false', 'S3: dark canvas toggle must set data-light="false"');
    assert.equal(s3Focus.vbValid, true, 'S3: viewBox must be finite positive numbers');
    assert.ok(s3Focus.focusNodes >= 4, `S3: expected >=4 focused nodes, got ${s3Focus.focusNodes}`);
    assert.ok(s3Focus.coloredNodes >= 10, `S3: expected >=10 colored nodes, got ${s3Focus.coloredNodes}`);
    assert.ok(s3Focus.dimNodes > 0 && s3Focus.dimEdges > 0, 'S3: unrelated nodes & edges must be dimmed');
    assert.ok(s3Focus.conflictWires >= 1 && s3Focus.allyWires >= 1, 'S3: cross-community conflict & ally bridge wires must render');
    assert.ok(s3Focus.pillText.includes(playerCard.title), `S3: .cn-comm-pill missing title "${playerCard.title}"`);

    await shot('03-1440-dark-network-focus.png', 'S3: 1440x900 dark network focused community with colored slots, bridges & pill');

    // Hover a node and move away -> community focus MUST survive!
    const nodeBox = await page.locator('.cn-node').first().boundingBox();
    assert.ok(nodeBox, 'S3: first .cn-node bounding box missing');
    await page.mouse.move(nodeBox.x + nodeBox.width / 2, nodeBox.y + nodeBox.height / 2);
    await page.waitForTimeout(80);
    const stageBox = await page.locator('.cn-stage').boundingBox();
    await page.mouse.move(stageBox.x + stageBox.width - 8, stageBox.y + 8);
    await page.waitForTimeout(80);
    const afterHover = await page.evaluate(() => ({
      focusNodes: document.querySelectorAll('.cn-node.cn-comm-focus').length,
      dimNodes: document.querySelectorAll('.cn-node.cn-dim').length,
      pillVisible: !!document.querySelector('.cn-comm-pill'),
    }));
    assert.equal(afterHover.focusNodes, s3Focus.focusNodes, 'S3: hover-and-leave must preserve .cn-comm-focus');
    assert.ok(afterHover.dimNodes > 0, 'S3: hover-and-leave must preserve .cn-dim');
    assert.equal(afterHover.pillVisible, true, 'S3: hover-and-leave must preserve .cn-comm-pill');

    // Dismiss via × button
    await page.click('[data-act="clear-community-focus"]');
    assert.equal(await page.locator('.cn-comm-pill').count(), 0, 'S3: clicking × must dismiss .cn-comm-pill');
    assert.equal(await page.locator('.cn-node.cn-comm-focus').count(), 0, 'S3: clicking × must clear .cn-comm-focus');
    assert.equal(await page.locator('#canon-graph-panel').isVisible(), true, 'S3: panel must stay open after ×');

    // Re-focus and dismiss via Escape -> panel MUST stay open!
    await page.click('[data-act="factions"]');
    await page.click(`.cg-fac-card[data-community-id="${playerCard.id}"] .cg-fac-focus[data-act="faction-focus-community"]`);
    assert.equal(await page.locator('.cn-comm-pill').count(), 1, 'S3: re-focus shows .cn-comm-pill');
    await page.locator('#canon-graph-panel').focus();
    await page.keyboard.press('Escape');
    assert.equal(await page.locator('.cn-comm-pill').count(), 0, 'S3: Escape must clear community focus');
    assert.equal(await page.locator('#canon-graph-panel').isVisible(), true, 'S3: Escape clearing focus must NOT close #canon-graph-panel');

    // Classic table parity
    await page.click('[data-act="classic"]');
    const classicRows = await page.locator('.cg-relations tbody tr').count();
    assert.ok(classicRows >= 20, `S3: classic table parity expected >=20 rows, got ${classicRows}`);
    await assertClean('S3-classic-table');

    await page.close();
    console.log('PASS S2 & S3 (1440 dark): Cards, anchors, filters, search, detail, bidirectional focus, hover-survive, Escape & classic table');
  }

  // =========================================================================
  // Light Theme Desktop (1440x900): Factions Grid + Network Focus (data-light="true")
  // =========================================================================
  {
    const { page, shot } = await makePage(browser, { width: 1440, height: 900, theme: 'light' });
    await page.evaluate((demo) => window.M21.setupS2S3(demo), rawDemoPack);
    await page.click('[data-act="factions"]');
    await shot('05-1440-light-factions-grid.png', 'S2: 1440x900 light theme factions grid');

    await page.click('.cg-fac-card[data-slot="0"] .cg-fac-focus[data-act="faction-focus-community"]');
    const dataLight = await page.evaluate(() => document.querySelector('.cn-work')?.dataset.light);
    assert.equal(dataLight, 'true', 'Light network focus must have .cn-work[data-light="true"]');
    await shot('06-1440-light-network-focus.png', 'S3: 1440x900 light theme network focus (data-light="true")');
    await page.close();
    console.log('PASS Light Desktop (1440x900): Factions grid + data-light="true" network focus');
  }

  // =========================================================================
  // S4: Blind vs Spoiler & M15 Anti-Spoiler Parity (1440x900 light)
  // =========================================================================
  {
    const { page, assertClean, shot } = await makePage(browser, { width: 1440, height: 900, theme: 'light' });
    await page.evaluate((demo) => window.M21.setupS4(demo), rawDemoPack);

    const parity = await page.evaluate(() => window.__m21S4Parity);
    assert.equal(parity.blindOvEqual, true, 'S4: blind canon FactionOverview must be bit-for-bit identical with vs without secret same_body link');
    assert.equal(parity.blindMapEqual, true, 'S4: M15 blind relationshipMap must be bit-for-bit identical with vs without secret same_body link');
    assert.equal(parity.packFacEqual, true, 'S4: blind packFactions must be bit-for-bit identical with vs without secret same_body link');

    // Grudge targeting secret alter-ego silver_fox MUST attach ONLY to silver_fox, NEVER to civilian player!
    const grudgeToFox = parity.storyGrudges.find(
      (b) => (b.personA === 'red_wolf' && b.personB === 'silver_fox') || (b.personA === 'silver_fox' && b.personB === 'red_wolf'),
    );
    const grudgeToCivilian = parity.storyGrudges.find(
      (b) => b.personA === 'rt.player.civilian' || b.personB === 'rt.player.civilian',
    );
    assert.ok(grudgeToFox, 'S4: grudge targeting alter-ego silver_fox must attach to silver_fox');
    assert.equal(grudgeToCivilian, undefined, 'S4: grudge targeting alter-ego MUST NOT leak onto civilian player!');

    await page.click('[data-act="factions"]');
    const currentBlindDom = await page.evaluate(() => ({
      spoilCount: document.querySelectorAll('.cg-spoil').length,
      text: document.querySelector('.cg-factions-wrap')?.textContent || '',
    }));
    assert.equal(currentBlindDom.spoilCount, 0, 'S4: mode=current must have 0 .cg-spoil controls');
    for (const secret of [
      'SECRET_IDENTITY_LINK_TOKEN',
      'SECRET_OCCURRENCE_TOKEN',
      'SECRET_OCCURRENCE_ACCOUNT_TOKEN',
      'SECRET_PULSE_TRUTH_TOKEN',
      'SECRET_PULSE_TOPIC_TOKEN',
      'SECRET_BIO_LEAK',
    ]) {
      assert.ok(!currentBlindDom.text.includes(secret), `S4: blind current DOM leaked ${secret}`);
      await page.fill('.cg-q', secret);
      await page.waitForTimeout(240);
      assert.equal(await page.locator('.cg-fac-card').count(), 0, `S4: blind search-oracle leaked on ${secret}`);
    }
    await page.fill('.cg-q', '');
    await page.waitForTimeout(240);

    // Switch to mode='pack' -> .cg-spoil exists and starts unchecked (blind)
    await page.click('[data-mode="pack"]');
    const packBlind = await page.evaluate(() => ({
      spoilPresent: !!document.querySelector('.cg-spoil'),
      spoilChecked: !!document.querySelector('.cg-spoil')?.checked,
      text: document.querySelector('.cg-factions-wrap')?.textContent || '',
    }));
    assert.equal(packBlind.spoilPresent, true, 'S4: pack mode must show .cg-spoil toggle');
    assert.equal(packBlind.spoilChecked, false, 'S4: pack mode .cg-spoil must start unchecked');
    assert.ok(!packBlind.text.includes('SECRET_IDENTITY_LINK_TOKEN'), 'S4: pack blind must not leak secret identity link');

    // Toggle .cg-spoil ON -> reveals identity bridge cleanly while keeping 米拉 & 夜鸦 unmerged!
    await page.check('.cg-spoil');
    const packSpoiler = await page.evaluate(() => {
      const cards = [...document.querySelectorAll('.cg-fac-card')];
      const hubMatch = (c, name) => [...c.querySelectorAll('.cg-fac-hub')].some((h) => h.textContent?.includes(name));
      const miraCard = cards.find((c) => hubMatch(c, '米拉'));
      const crowCard = cards.find((c) => hubMatch(c, '夜鸦'));
      return {
        text: document.querySelector('.cg-factions-wrap')?.textContent || '',
        miraId: miraCard?.dataset.communityId || '',
        crowId: crowCard?.dataset.communityId || '',
      };
    });
    assert.ok(packSpoiler.text.includes('SECRET_IDENTITY_LINK_TOKEN'), 'S4: spoiler mode must reveal identity bridge note');
    assert.ok(packSpoiler.text.includes('SECRET_OCCURRENCE_TOKEN'), 'S4: spoiler mode must reveal secret occurrence anchor');
    assert.ok(packSpoiler.miraId && packSpoiler.crowId && packSpoiler.miraId !== packSpoiler.crowId, 'S4: same_body alters must stay in separate communities even with spoilers ON');

    await shot('07-1440-light-spoiler.png', 'S4: 1440x900 light pack mode with spoilers ON revealing read-only identity bridge');

    // Toggle .cg-spoil OFF -> re-blinds cleanly
    await page.uncheck('.cg-spoil');
    const reblindText = await page.evaluate(() => document.querySelector('.cg-factions-wrap')?.textContent || '');
    assert.ok(!reblindText.includes('SECRET_IDENTITY_LINK_TOKEN'), 'S4: toggling .cg-spoil OFF must re-blind identity bridge cleanly');
    assert.ok(!reblindText.includes('SECRET_OCCURRENCE_TOKEN'), 'S4: toggling .cg-spoil OFF must re-blind secret occurrence cleanly');
    await assertClean('S4-reblind');

    await page.close();
    console.log('PASS S4: Blind vs Spoiler parity, 0 side-channel/oracle leaks, toggle ON/OFF re-blind');
  }

  // =========================================================================
  // Mobile 390x844 Dark & Light
  // =========================================================================
  {
    const { page, shot } = await makePage(browser, { width: 390, height: 844, theme: 'dark' });
    await page.evaluate((demo) => window.M21.setupS2S3(demo), rawDemoPack);
    await page.click('[data-act="factions"]');
    await shot('08-390-dark-factions.png', 'Mobile 390x844 dark factions cards');

    await page.click('.cg-fac-card[data-slot="0"] .cg-fac-focus[data-act="faction-focus-community"]');
    // Toggle network canvas to dark for 09-390-dark-network-focus-pill.png
    const layersBtn = page.locator('[data-act="layers"]');
    if (await layersBtn.isVisible()) {
      await layersBtn.click();
      const lightChk = page.locator('input[data-layer="light"]');
      if (await lightChk.isChecked()) await lightChk.uncheck();
      await layersBtn.click();
    }
    await shot('09-390-dark-network-focus-pill.png', 'Mobile 390x844 dark network focus pill (non-overlapping controls)');
    await page.close();

    const { page: pLight, shot: shotLight } = await makePage(browser, { width: 390, height: 844, theme: 'light' });
    await pLight.evaluate((demo) => window.M21.setupS2S3(demo), rawDemoPack);
    await pLight.click('[data-act="factions"]');
    await shotLight('10-390-light-factions.png', 'Mobile 390x844 light factions cards');
    await pLight.close();
    console.log('PASS Mobile 390x844 Dark & Light');
  }

  // =========================================================================
  // S5: 920-Node / 1,600-Edge Scale Gate (1440x900 dark) & 320x568 7-Tab ZH/EN Gate
  // =========================================================================
  {
    const { page, assertClean } = await makePage(browser, { width: 1440, height: 900, theme: 'dark' });
    await page.evaluate((demo) => window.M21.setupS5Scale(demo), rawDemoPack);
    const m = await page.evaluate(() => window.__m21S5Metrics);
    assert.equal(m.nodeCount, 920, 'S5: fixture must have 920 nodes');
    assert.ok(m.edgeCount >= 1600, `S5: fixture must have >=1600 edges, got ${m.edgeCount}`);
    assert.ok(m.communityCount >= 10, `S5: expected >=10 communities, got ${m.communityCount}`);
    assert.ok(m.renderMs < 100, `S5: 920-node factions UI render must be <100ms, got ${m.renderMs.toFixed(1)}ms`);
    assert.ok(m.maxVisibleBridgesPerCard <= 4, `S5: visible top-level bridges per card must be capped <=4, got ${m.maxVisibleBridgesPerCard}`);
    assert.equal(m.hasNaNText, false, 'S5: 0 NaN allowed in rendered stats/cards');
    await assertClean('S5-920-node-scale');
    await page.close();
    console.log(`PASS S5 Scale: 920 nodes / ${m.edgeCount} edges -> ${m.communityCount} communities, algo=${m.algoMs.toFixed(1)}ms, render=${m.renderMs.toFixed(1)}ms, maxBridgesPerCard=${m.maxVisibleBridgesPerCard}`);
  }

  {
    const { page, shot } = await makePage(browser, { width: 320, height: 568, theme: 'dark' });
    await page.evaluate((demo) => window.M21.setupS2S3(demo), rawDemoPack);
    await page.click('[data-act="factions"]');

    const check7Tabs = async (langLabel) => {
      const info = await page.evaluate(() => {
        const nav = document.querySelector('.cg-pages');
        const btns = [...(nav?.querySelectorAll('button') || [])];
        const tops = btns.map((b) => Math.round(b.getBoundingClientRect().top));
        const minTop = Math.min(...tops);
        const maxTop = Math.max(...tops);
        return {
          count: btns.length,
          labels: btns.map((b) => b.textContent.trim()),
          scrollWidth: nav?.scrollWidth || 0,
          clientWidth: nav?.clientWidth || 0,
          rowSpread: maxTop - minTop,
          factionsLabel: document.querySelector('[data-act="factions"]')?.textContent?.trim() || '',
        };
      });
      assert.equal(info.count, 7, `S5 (${langLabel} 320px): .cg-pages must have strictly 7 tabs, got ${info.count} (${info.labels.join(',')})`);
      assert.ok(info.rowSpread <= 2, `S5 (${langLabel} 320px): 7 tabs must stay single-row, got vertical spread ${info.rowSpread}px`);
      assert.ok(info.scrollWidth <= info.clientWidth + 1, `S5 (${langLabel} 320px): .cg-pages overflow scrollWidth=${info.scrollWidth} > clientWidth=${info.clientWidth}`);
      return info;
    };

    const zhTabs = await check7Tabs('ZH');
    assert.equal(zhTabs.factionsLabel, '势力格局', 'S5 (ZH): factions button label must be 势力格局');
    await shot('11-320-dark-factions-zh-7tabs.png', 'S5: 320x568 dark ZH single-row 7-tab bar + factions view');

    await page.evaluate(() => {
      window.M21.Core.setLang('en');
      window.__m21.panel.openAt({ mode: 'current', panel: 'relations' });
      window.__m21.panel.el.querySelector('[data-act="factions"]').click();
    });
    const enTabs = await check7Tabs('EN');
    assert.equal(enTabs.factionsLabel, 'Factions', 'S5 (EN): factions button label must be Factions');
    await shot('12-320-dark-factions-en-7tabs.png', 'S5: 320x568 dark EN single-row 7-tab bar + factions view');

    await page.close();
    console.log(`PASS S5 320px 7-Tab Gate: ZH (${zhTabs.scrollWidth}/${zhTabs.clientWidth}px) & EN (${enTabs.scrollWidth}/${enTabs.clientWidth}px)`);
  }

  console.log(`\nALL 5 M21 E2E SCENARIOS PASSED · screenshots=${capturedShots.length}`);
  for (const s of capturedShots) {
    console.log(`Screenshot: ${s.file} | ${s.desc}`);
  }
} finally {
  await browser.close();
}
