# Canon Engine — history-pack authoring guide

In the maintained 1.66.0 release, [World Studio / 世界线工作台](v2/TRIAL.md#世界线工作台) creates and edits playable packs from text, book files, story ideas or hand-written events. It uses the native validation and library flow described below. Advanced rules still require the schema. For linked World Info, open [世界解析中心](v2/TRIAL.md#世界解析中心) from the studio and confirm the extracted entries before compiling a pack.

This is the independent input-format specification for an author or coding agent creating a **new history data file**. Read it without needing the earlier design conversation. The companion `schemas/canon-pack.schema.json` is the exact structural contract. `examples/demo/demo.canon.json` is a complete valid example using an invented world.

This guide is current for Canon Engine 1.47.0. The file format is `schema_version: "2.0.0"`: what an entity has (常态, 思考方式, 对抗倾向, abilities, links into the setting) lives in its `aspects`, and the combat section holds only the setting (see §3). A `1.0.0` pack is refused with that message; rebuild it. The pack loader expects a compiled history pack. `examples/demo/unrelated-history.canon.json` is a second complete example with events independent of the main Hard chain.

## 1. Scope and intended workflow

The plugin accepts UTF-8 JSON with the `.canon.json` extension and the schema defined here. It does not accept SillyTavern World Info files, character cards, YAML, CSV, database files, or the user's old history lorebook. The separate studio conversion flow reads books linked to the selected character.

Version 1.67.0 can retain approved out-of-range excerpts as editorial sources. IDs beginning with `brief_` reference the original fragment by a truncated content digest. Their notes are author navigation aids. Do not treat them as evidence of an occurrence. The studio can expand these entries using the original linked book.

In 1.68.0 the optional [reading assistant](v2/TRIAL.md#ai-粗读未定资料) can point to dated excerpts related to an undated passage. Its suggestions stay in the author's browser. Accepting a suggestion selects the original passage for detailed extraction. A suggested association never sets an event date or changes the pack format. Leave the original card's variable and rendering instructions enabled.

The maintained 1.66.0 build supports an optional `sandbox.hints` array. Each hint contains `kind` (quest, rule or secret), `title`, `text`, `condition`, `keys`, `knowers` (names) and `source_refs`. Quests require a condition and trigger terms. Empty event lists are valid for a sandbox containing hints or non-world entities. Older loaders may reject this additional field. Keep review notes and time provenance outside the pack.

The user has arranged to correct the original chronology independently. Treat their corrected reference material as input to a **separate authoring assignment**: read it, select appropriate facts and anchor classifications, then write a new pack from scratch in this format. Do not “repair” chronology again unless separately asked. Do not claim that renaming a lorebook or moving its prose into an `events` array produces a valid pack.

Produce these authoring deliverables: the new `.canon.json`; a validation report; a concise anchor classification list with reasons; a list of unresolved source ambiguities; and, if needed, instructions for keeping temporal claims out of the separately used static setting lore. Do not silently include draft or unknown-time HARD events in a play-ready pack. A pack containing unresolved unknown-time non-Hard entries can retain them as background reference, as described below.

The runtime engine is general-purpose. No Toaru-specific dates, characters, event names, factions, or anchor selections belong in plugin source code. The demo is not Toaru reference material.

## 2. What a pack contains

| Top-level field | Meaning |
| --- | --- |
| `$schema` | Optional local/URI reference for editor assistance; not a fetch instruction |
| `schema_version` | Exactly `2.0.0` for this specification |
| `pack_id` | Stable identity of the authored world/timeline dataset |
| `pack_version` | Three-part numeric version, e.g. `1.2.0` |
| `title`, `language`, `description` | Human-readable identity and content language |
| `calendar` | Relative story-day axis and origin explanation |
| `coverage` | Explicit supported temporal interval, including baseline |
| `sources` | Bibliographic/editorial references that event/entity records cite |
| `predicates` | Typed dictionary of facts the engine can compare |
| `entities` | Stable people, organizations, places, objects and abstract event entities |
| `initial_state` | Baseline facts at the start of covered history |
| `arcs` | Optional grouping of events; use an empty array when unnecessary |
| `events` | Actual canonical event descriptions and their structured fields |
| `edges` | Typed relations between events; use an empty array when unnecessary |
| `relations` | Optional: how two people stand with each other, in stages that begin at events (see 关系) |

Unknown fields are rejected rather than silently interpreted. Arrays have no inherent chronological meaning. IDs, time bounds, and relations determine order. Keep all IDs stable when rearranging or revising a pack. IDs use lowercase ASCII letters, digits, dot, underscore and hyphen, starting with a letter. Names and prose can be Chinese, Japanese, English, or another language.

## 3. Time: first-class data, not keywords

### 3.1 The canonical coordinate system

The engine uses a simple relative day clock:

```json
{
  "calendar": {
    "system": "relative_day",
    "origin_label": "The reference date chosen in the corrected chronology",
    "day_length_minutes": 1440,
    "time_zone_label": "Story local time",
    "notes": "Explain the origin and any editorial calendar mapping."
  }
}
```

A timestamp is `{"day": 0, "minute": 480}`: day zero, 08:00. `minute` is an integer from 0 to 1439. Days can be negative. The normalized sortable coordinate is `day * 1440 + minute`; negative days work naturally. This does not use real-world Unix time, daylight-saving rules, host timezone, or today's date.

Choose one unambiguous reference day in the corrected chronology. Assign dates by their actual elapsed day differences. Preserve month/year transitions and simultaneous events. If a story does not establish an absolute year, a display year selected for the campaign is a display convention, not a new canon fact. Do not stretch one story year across several years just to make the calendar look more realistic.

The binding stores a mapping between the pack origin and the user's story-calendar display date. An authoring helper may calculate relative days from corrected calendar dates; this is a date utility, not a World Info importer. If ancient dated material cannot be placed relative to an undated main story without inventing a year, preserve its source label as background and provide appropriate supported baseline facts. Do not manufacture a precise offset.

### 3.2 Event time bounds

Every event has:

```json
{
  "when": {
    "earliest": {"day": 10, "minute": 0},
    "latest": {"day": 10, "minute": 1439},
    "precision": "day",
    "label": "Reference year, October 18; time of day not specified",
    "basis": "documented",
    "notes": "Preserve the source's day precision. Do not invent an exact hour."
  }
}
```

`earliest` and `latest` are inclusive occurrence bounds. They describe when the event's defined milestone occurs, not necessarily how long the surrounding activity lasts.

| `precision` | Required meaning |
| --- | --- |
| `minute` | Equal earliest/latest coordinates — the sources give the minute |
| `range` | A finite ordered interval wider than one minute: the sources give the time (a clock time, a span between two stated times) |
| `part_of_day` | Inside one day (shorter than a day): the sources give only a part of it (清晨, 下午, 夜晚) |
| `day` | One day, minute 0 through 1439: the sources give the day but no time |
| `days` | A day or more: the sources give only a span of days ("10月初某日", "第三次世界大战期间") |
| `month` | A whole month (at least 27 days): only the month |
| `year` | Years: only the year or an era |
| `unknown` | Both bounds are null; background reference only; cannot be HARD or automatically scheduled |

**The window says how well the time is known — never more.** Only `minute` and `range` are a known time. Every other precision means "some time in this window": the engine and the GM treat the event as happening at an unknown moment inside it (an upcoming event is shown as a span, not a start time; a companion's chance event is owed only once its window has ended), and a dependency between two such events is not held to their windows. Do not write a guessed hour as `range`: an event whose sources give only its order, or a part of the day, gets the window of what is known (the part of the day, the day, the days between its neighbours), however wide.

`basis` is `documented`, `editorial`, or `unknown`. `documented` means the author attributes the bounds to the corrected reference material. `editorial` marks a deliberate authored choice; explain it in `notes`. Unknown bounds use `basis: "unknown"`. The runtime does not widen these bounds on its own.

For a HARD event, resolve finite bounds and required content before use. A day-wide interval is not a new Hard subtype and is not a grace period. It represents the available timing precision. If the author explicitly chooses an exact time, the engine must respect it.

A long event and its completion can be separate ordinary event records. Mark either or both HARD if required. Do not add special start/end anchor classes. Avoid one broad “war” node that vaguely bundles every battle, participant's fate and final outcome into a single unclear requirement.

### 3.3 Coverage and the initial baseline

`coverage.start` and `coverage.end` define where the pack can support scheduled play. `initial_state.at` equals `coverage.start`. Scheduled event bounds must fall within coverage and strictly after the initial baseline checkpoint; a milestone already true at the baseline belongs in baseline facts or a cited bootstrap record, not a duplicate scheduled transition at the same checkpoint.

If play starts later, the engine derives a baseline through the starting time and overlays the actual transcript. Events whose interval contains the start time are pending unless supported as already accomplished. A binding must not silently start before the covered baseline or promise canon after coverage ends. Past coverage, show that canon data has ended and require an explicit choice to continue without further scheduled canon or bind an updated pack. Do not invent missing canon.

### 3.4 Time frames: places with their own local time

Some stories visit other times or worlds: a team travels to a past era and back, a hero spends a week in a realm where an hour passes outside, a dream has no time at all. The story clock still has to be one line that only moves forward, or "now", "already happened" and "starts soon" stop meaning anything. Canon Engine keeps the **main clock** as the clock of the whole pack — the time lived on the side the story keeps returning to — and lets a pack declare **frames**: parts of the world that keep their own local time. Every event's `when` stays on the main clock; a frame only says how local time reads there.

A pack without `frames` has only the main frame. Nothing below changes anything for it.

```json
{
  "calendar": { "...": "...", "main_frame_name": "The bureau headquarters" },
  "frames": [
    {"id": "harbor-1600", "name": "The harbor in 1600", "description": "The past the team reaches through the transfer room.",
     "clock": {"kind": "linked", "at": {"day": 1, "minute": 840}, "local": "1600-04-12"}},
    {"id": "faerie-hill", "name": "Faerie hill", "description": "Time there runs seven times as fast.",
     "clock": {"kind": "linked", "at": {"day": 5, "minute": 600}, "local": "0812-09-01 06:00", "rate": 7}},
    {"id": "dream-garden", "name": "The dream garden", "description": "A garden in a recurring dream.",
     "clock": {"kind": "unlinked", "label": "no readable time in the dream"}}
  ]
}
```

- **linked**: at main time `at` the local time is `local` (`YYYY-MM-DD` or `YYYY-MM-DD HH:MM`, proleptic Gregorian; year 0 is 1 BC, negative years before it). Without a clock time the local time of day is the main clock's at `at` (a whole-day offset). Afterwards local time runs `rate` local minutes per main minute (default 1).
- **unlinked**: local time does not convert (no calendar, an unknown era, time standing still); `label` says how it reads.
- `calendar.main_frame_name` (optional) names the main frame in the GM's context and the timeline.
- A place belongs to a frame with `frame_id` on the entity. People do not: they move between frames.
- An event is in its own `frame_id`, else in the frame of its first place that has one, else in the main frame. Set `frame_id` on the event when its places are in several frames or when it has no place in the frame (an arrival, a summoning). `"main"` is the main frame's id and cannot be used for a frame.

Put every event at the main-clock time it happens for the main frame's side. Two sides that run in parallel (the team in 1600, the bureau watching) are on the same main clock; a frame with `rate` other than 1 still has its events on the main clock (a week on the faerie hill is one main day). Keep the local date in `when.label` if you like, but the engine computes local time from the frame.

At play time the reviewer reports when a reply moves the scene into or out of a frame; without its report, the place of the last beat the player character takes part in decides when that place has a frame (or is a known main-frame place). The player can also set 当前时空 on the timeline. The GM is told that every time it sees is on the main clock, which frame the scene is in and the local time of the frames in play; events in another frame carry their local time. Horae's date is not used while the scene is in another frame (it reads the local date).

`canon-lint` checks frame ids, unknown references, unreadable local dates, a frame on a non-place (warning) and an event whose places are in different frames without its own `frame_id` (warning). See `examples/demo/frames-demo.canon.json`.

### 条目的属性 (an entity's aspects)

An entity has one record. What the world knows of it beyond its description goes in `aspects`, in a fixed set of kinds (the registry, `src/core/domain/aspects.ts`); each kind has its own format check and is allowed only on some kinds of entity. A module of the engine reads only the kinds it names, never the record raw.

| aspect | for | what |
| --- | --- | --- |
| `nature` (常态) | person | how a power, condition or body shows in everyday scenes, in versions |
| `mind` (思考方式) | person | how the person thinks |
| `combat_style` (对抗倾向) | person | how they act in a confrontation, in versions |
| `abilities` (能力) | person, object, organization, other | what it can do, told in parts (a person's power or skill, what an object does, what an organization's members are trained in) |
| `setting` (设定归属) | any | what kind of being it is and the setting's shared things it has (links to the setting's nodes, in versions); for a place, the dangers met there |
| `fighting` (战斗中) | object, organization, place, world, other | what it is in a fight (a unit of nuns fighting by numbers; a kind of powered suit) |

What changes in play is not an aspect but a fact (§5): who holds an object (`holder`), who belongs to an organization (`members`), who leads it (`leader`). Whoever holds an object or belongs to an organization gets what it has (its abilities, what it is in a fight, its links) in a fight; an organization inside a larger one passes the larger one's on too. Relations are the top-level `relations` (a pair, not one entity's). The player character gets the same aspects from the Persona.

### 常态 (a person's nature)

A person with a power, a condition, a non-human body or a device they depend on can carry `aspects.nature`: how it shows in everyday scenes, so the GM plays it as part of the person rather than a skill kept for the plot.

```json
"nature": [
  {"from_event": null, "habits": "…", "uses": "…", "others": "…", "limits": "…"},
  {"from_event": "head-shot", "until_event": null, "why": "brain damage: depends on an electrode", "habits": "…", "uses": "…", "others": "…", "limits": "…"}
]
```

- `habits`: what shows without any plot need (a passive use, visible signs, how often); `uses`: when they use it on purpose and how far they go with ordinary people and friends; `others`: how people treat them for it; `limits`: what it cannot do, its cost, what they will not do.
- The first version holds at the story start (`from_event` null). A later one holds once its `from_event` has occurred in the branch, until its `until_event` has; only lasting changes of the nature itself (a power gained, lost or sealed; a prosthesis; a dependence on a device), never an injury that heals or plot.
- Write patterns, never story: no names of other people outside `limits`, no incident from the original, no nickname or rumor. The GM reads it every turn for the people in the scene; a name or an episode there is taken as something to bring up.
- `perceives` (optional, per version): what the power lets them learn that others cannot — `kinds` from `thoughts`, `memories`, `emotions`, `hidden` (behind cover), `whereabouts`, `lies`, `past` — and `how` (its conditions, who it does not work on). While such a person is in the scene, the GM is told that what the power reaches is not hidden from them, the player character's secrets included (the player can turn that off; Persona shields hold).
- canon-pack-builder writes it with `python -m cpb nature -p <project>` (see its README).

`canon-lint` checks that the first version has `from_event` null, later ones have one, and their events exist.

### 思考方式 (how a person thinks)

Any person, with or without a power, can carry `aspects.mind`: how much effort they put into thinking before they act, how well they reason when they do, and how they go about a problem. Without it the GM gives everyone the same mind and changes only the tone: a schemer merely sounds clever, a hothead reasons like a scholar.

```json
"mind": {"deliberation": "habitual", "sharpness": "exceptional", "approach": "…", "thinks_hard_about": "…", "pushed": "…", "notices": "…", "blind": "…", "speaks": "…"}
```

- `deliberation`: `rarely` (acts on instinct; thinks a problem through only when pushed), `situational` (when the stakes or their interest call for it), `habitual` (always reading the situation, keeping their own angle). `sharpness`: `plain`, `sharp`, `exceptional` — how well they reason when they do, separate from how often. `approach` is required; the rest optional: what they think hard about even if they rarely deliberate, what pushes them to think, what they notice, what they misjudge, how their thinking shows in what they say.
- The GM gets it for the people in the scene. Those whose `deliberation` is not `rarely` also get their moves for the reply worked out first in a call of their own (角色盘算, a setting, on by default): what they read from the moment, what they want, their move, and for each read whether they say it, show it or keep it to themselves.
- Patterns, never story, as with 常态: no names, no episodes. An ordinary person gets an ordinary description.
- canon-pack-builder writes it with `python -m cpb mind -p <project>` for the people with a page of their own in the sources.

### 关系 (how two people stand with each other)

The top-level `relations` list says how pairs of people stand with each other. Without it the GM knows each person alone and plays every pair the same way, as polite acquaintances: a devoted junior talks to her idol like a stranger, and two rivals chat like friends.

```json
"relations": [{
  "people": ["misaka-mikoto", "shirai-kuroko"],
  "stages": [
    {"from_event": null, "bond": "室友兼学姐学妹",
     "views": [{"who": "shirai-kuroko", "address": [{"term": "姐姐大人", "use": "always"}], "sees": "…"},
               {"who": "misaka-mikoto", "address": [{"term": "黑子", "use": "usually"}], "sees": "…"}],
     "together": "…"},
    {"from_event": "<event id>", "why": "…", "bond": "…", "views": […]}
  ],
  "source_refs": ["…"]
}]
```

- **Stages and timing.** Stages go in story order.
  - A first stage with `from_event` null holds from the story start.
  - A stage with a `from_event` holds once that event has occurred in the branch, until a later stage starts.
  - Before the first stage holds, the two do not know each other. A first stage can therefore start at the event where they meet.
  - Use a new stage only where the relationship itself changes for a long time: hostility ends, they become friends, someone is betrayed, the way one addresses the other changes. A passing quarrel is not a new stage.
- **Each stage.**
  - `bond`: what they are to each other, in one phrase.
  - `views`: one entry per side that knows the other. `who` is the person whose side it is; `sees` is how they regard and treat the other; `address` is how they address or refer to the other (below).
  - `together`: how the two are when together, and what is touchy between them.
  - `why`: for the first stage, how they came to know each other. For a later stage, what changes there and why, written as a change ("从互相敌视转为暂时联手"). The lint warns about a later stage without it.
  - Write standing attitudes, not a retelling of the plot. Each stage is the whole relation at that time, because a game can start at any point of the story, so write it in full.
- **Forms of address (`address`).** GMs get forms of address wrong more than anything else about a pair, so they are a list of their own, and only where there is something to give.
  - Give a form only when a reader could not guess it from the other's full name: a nickname, a title or rank, an honorific form (御坂同学), an insult, an endearment, a kinship word, or the surname or the given name alone. Never the plain full name, and never a bare pronoun. With no forms, the GM uses the name as the story would. Many sides have none.
  - Each form has `term` (the form itself, as the story's language writes it: no brackets or explanation), `use` and, where it matters, `when`.
  - `use`: `always` means it is the only form this side uses for the other (白井黑子's 姐姐大人), so it stands alone. `usually` is their common form. `sometimes` is now and then, and needs `when`: the situation, such as when teasing, when angry, or when speaking of the other to someone else.
  - Someone who speaks to the other one way and of them another way has both forms, each with its `when`.
  - A stage has the forms in use from its start. A form that starts later belongs to the stage where it starts.
- **What the GM sees.** The GM gets the pair's current relation when someone in the scene is with another person in the scene or one the text mentions. The forms of address of those pairs follow in a list of their own, and the review sends back a reply that gives someone another form where their form is `always`, or uses a `sometimes` form outside its situation.
- **A relation is a state of the game.** The stages are where it starts and how the original story changes it, not switches.
  - At the start, a pair stands as the stage in force then. The Persona gives the player's starting relations: the player character is treated like anyone.
  - While nothing in the game has changed a pair, each later stage holds once its event occurs as in the original story.
  - Play changes any pair, the player's included: the review of an accepted reply records what changes, with its quote. A change is merged into the relation part by part: what it gives replaces that part, and the rest (the other side, how they are together) stays. Forms of address are merged form by form: a form given is added or replaces the same term, a form can be dropped, and a form that becomes `always` is then the only one.
  - The user can change every part of the player's relations in the panel: what they are to each other, each side's view and forms of address, and how they are together. What the panel saves is the whole relation.
  - Once a pair no longer follows the original story, its later stages no longer apply by themselves. This happens when the game changed the pair, or when an earlier stage's event went otherwise. When such a stage's event settles, the analysis model applies the stage's `why` to the relation the game has, by what actually happened, and that change is merged in like any other. The engine also gives it how the original story's forms of address change at that stage (worked out from the two stages), to take as far as it fits.
  - An event that goes otherwise has the same effect for a pair that still followed the original story: what it does to the pair is worked out from what happened, and its stage does not come. An event that does not happen changes nothing.
  - The GM always gets one whole line for a pair: the relation as the game has it now.
- **Lint checks.**
  - Each relation has two people of the pack, and each pair appears once.
  - Only the first stage has `from_event` null, and every event a stage refers to exists.
  - Each view belongs to one of the two people. A stage that starts before the stage above it is a warning.
  - In a side's forms of address, a term appears once, and `always` stands alone (errors). A term with brackets or several forms in one, a term that is the other's full name, and a `sometimes` form without `when` are warnings.
- **Building.** canon-pack-builder writes relations with `python -m cpb relations -p <project>`. It covers the pairs the sources' pages list for each other, plus the pairs that share many events. `python -m cpb address -p <project>` proposes the forms of address of the verified relations, stage by stage. A person reads every proposal, and `address --apply` puts them into the verified relations.

### 战斗 (how fights in this world are judged)

When a fight is going on, the engine has a model judge each turn before the GM writes. The judge decides what each side does and what happens, and the GM only writes it up. The judge needs to know how fights work in this world. The pack's `combat` section tells it, and every pack must have one.

- **A world without fights says so.** `"combat": {"none": "<why>"}` (a slice-of-life world, or data not written yet). Fights are then judged on common sense alone. A missing section is an error, so a pack never leaves this out by accident.
- **Otherwise:** `"combat": {"basis": "…", "nodes": […], "links": […]}`: the setting, what belongs to no one entity. What one entity has or is goes on that entity (`aspects`), never as a node: a person's own powers, an object's function, what an organization is in a fight.
  - `basis`: a few sentences on what fights in this world turn on (the systems of power, what usually beats what, what counts besides strength). The judge always gets it.
  - `nodes`: what fights are judged by, each with `id`, `kind`, `name`, `gist` (one sentence) and `text` (a few sentences):
    - `concept`: a kind of fighter or being and what it means in a fight (a power level, a 魔术师, an ordinary person, a trained unit);
    - `rule`: a law of the world that decides fights, with when it applies;
    - `ability`: a power, technique, spell, item or weapon shared by many or belonging to no one (firearms, a kind of spell, a kind of device), with `parts`. The parts are `principle`, `effect` (required), `conditions`, `cost`, `limits` and `counters`. Leave out a part the sources say nothing about. An entity's own abilities are written the same way in its `aspects.abilities` (with `from_event`/`until_event` when gained or lost later, and `links` to the setting's nodes they belong to); their ids share one space with the nodes. A way of using another of the entity's abilities (a technique, form or mode of its power: 反射 of 一方通行, 电子射线 of 原子崩坏) is an ability of its own with `of`: the id of that power. It tells only what is its own; the power's conditions, cost, limits and counters hold for it too. One level only (a use of a use is refused), and it holds only while its power does;
    - `precedent`: a fight of the original story, with `who` (the people) and `event_id`: who won, how, and why.
    - `danger`: an everyday danger of the setting, i.e. what someone meets at a place: who comes, whom they pick, how it goes. It has `frequency` (`common`, `occasional`, `rare`: how often someone there in those hours meets it) and may have `hours` (`{from, to}`, `"HH:MM"`, across midnight allowed; absent means any time). It is linked from the places it belongs to, or from an organization whose members it goes for. A setting without such dangers has none.
  - Each node gives `source_refs`, or `generated: true` when a model wrote it where the sources say nothing.
  - A node or a single part can have `visibility` like a secret (`public`, `restricted` or `secret`, with `knower_ids`). A weakness only a few know is a secret part. The judge uses it only for those who know it.
  - `links`: `{from, to, label}` between nodes (an entity's ability counts as a node; so does an entity with `fighting`, as a `to`). An entity's own links are its `aspects.setting`: `{node, label}`, holding from an event (`from_event`) until one (`until_event`). A specific object of the pack that is one of a kind of thing links to that kind (卡提纳正统 → 卡提纳: whoever holds it gets the kind).
- **How the judge finds what it needs.** It does not search by keywords. It walks the links from the people in the fight, those present and the place, to their kinds, abilities and rules (and what comes with the objects they hold and the organizations they belong to now), and from those onwards. It never walks into another entity. Near nodes come in full and far ones as their gist, up to the distance and size set in the advanced settings under 战斗分析. So everything a fight needs must be reachable by links:
  - every person links to at least what kind of person they are;
  - a rule hangs off what it applies to (the concept → the rule), not the other way;
  - an ability links to the concept it belongs to.
- **对抗倾向 (`aspects.combat_style` on a person).** How the person acts in a confrontation, as five sentences, in versions like 常态:
  - `start` (出手): when they start a fight themselves;
  - `force` (下手): how much of their strength they use, whether they kill, when they go all out;
  - `response` (应对): what they do when attacked;
  - `limit` (底线): whom or what they would risk their life for;
  - `stop` (收手): when they give up, retreat or stop.
  - "照常人" for a field where nothing sets them apart. What holds toward one person only belongs in the pair's relation, not here. A later version starts at an event (`from_event`, `why`), where how they fight changes for good.
- **In the game.** A filled-in value is a state of the game. Play adds links (a power gained), states (a wound, a weapon held: text, an optional count, and when it ends) and changed 对抗倾向. The player's come from the Persona. Where the sources for someone are empty (a runtime person, or a person of the lorebook only), the judge first fills the empty parts from the pack's nodes, at the lowest precedence. Sources rank: the user's edits in the panel > the Persona > what happened in play > the pack > what the judge filled in.
- **Lint checks.**
  - `none` and `basis` exclude each other. Ids are unique and are not entity ids.
  - Parts only on abilities, and every ability has `effect`. `who` and `event_id` only on precedents.
  - Every link names a known node, and its events exist; a link from an entity is refused (it belongs in its aspects), and an entity's link to another entity that says nothing of what it is in a fight is refused (holding and belonging are facts).
  - Errors: a node or ability with neither `source_refs` nor `generated`, an aspect on a kind of entity it is not for, two abilities with one id, and, when the pack has combat, a person without `combat_style`.
  - Warnings: a node no entity reaches through links (a fight never gets it), and a person with no abilities and no link into the setting.
- **Building.** canon-pack-builder: `python -m cpb combat -p <project> --part setting` proposes nodes from the setting's wiki pages (those not already in the main dumps). A person reads every proposal and records keep, drop or an edit in `projects/<project>.combat-review.json`, together with nodes and links written by hand. `--part golden` writes what was kept into the verified pool (`work/<project>/combat/pool.json`). `--part people` then proposes each person's links, own abilities and 对抗倾向. A setting ability the wiki gives the person must be linked or rejected, never written again. `--part precedents` proposes the original story's fights. Each pass is read the same way. `--part place` (also at the end of `golden`) writes `projects/<project>.combat.json` in the pack's shape: every node goes where the review's `placement` says (`setting`, `{"owner": id}`, `{"entity": id}` when the node is that entity of the pack, `{"merge": node}`, `{"drop": why}`), and `uses` (ability id → the ability of the same entity it is a use of); by default a person's own ability goes to that person and a setting ability one entity uses to it; a node named like an entity must be decided. An entity's link to a node now on another entity is a tie (`ties`: `fact`, `link` or `drop`; `fact` by default where the pack's facts have it), and `holders` adds who holds an object from an event (until one). `build` puts the verified file into the pack. Without it, the pack says `none` and the checks list it as a problem.

## 4. Sources and provenance

Each source has `id`, `title`, `locator`, `kind`, and `notes`. `locator` can be a volume/chapter/page citation, a stable URL, a user-provided corrected reference path with entry IDs, or an editorial record. It need not be publicly downloadable. `kind` is `primary`, `secondary`, `editorial`, or `example`.

Use a precise locator when possible. Distinguish source evidence from your inference. A source reference is not proof the plugin has fetched or verified it. The runtime should not automatically follow URLs in a pack. Never create fake citations, invented volume numbers, or a false claim of official chronology.

Entity and event `source_refs` and edge `source_refs` reference defined source IDs. Pack classification is an editorial game-design decision even when the underlying event is documented canon. Explain a non-obvious classification in `author_note`.

## 5. Entities, fixed descriptions and state

An entity has `id`, `name`, `aliases`, `kind`, `static_description`, and `source_refs`. Allowed kinds: person, organization, place, object, world, other. Use `other` for an event entity such as a particular war whose current status needs facts.

Keep permanent identity and stable setting descriptions separate from mutable history. A character description can name a skill or characteristic; “is dead,” “currently imprisoned,” “has become leader,” “has already learned the secret,” and “possesses the stolen key” belong in temporal facts/events. Even seemingly stable affiliations may be mutable.

Aliases are exact identity aids, not keyword triggers. Preserve useful original-language names and add translated names. Add the short forms people actually use: for a Chinese name, the given name and the surname where each identifies the person (御坂美琴 → 美琴; 佐天泪子 → 佐天, 泪子), and spelling variants (麦野沈利 / 麦野沉利). Leave out a short form shared by several entities (上条 for both 当麻 and 刀夜, 木原 for the whole family) and one that is an everyday word (黑夜, 最爱, 光子). Do not use “magic,” “city,” or another extremely broad noun as a character alias. Warn on alias collisions and disambiguate with source/context; do not silently merge identities.

Runtime-created NPCs and interventions are stored under separate runtime IDs with provenance. They do not modify `entities` in the pinned pack, and they must not be mislabeled as original canon. A facts/plan record can reference a validated runtime entity through the runtime registry.

## 6. Predicates and facts

Declare every predicate once. A predicate has `id`, `description`, `value_type`, and optionally `allowed_values`.

**Every effect says how long it holds (`until`).** Each `set`, `add` and `remove` in `canonical_effects` carries `until`, and `canon-lint` refuses a pack where one does not:

- `"lasting"` — until a later change of the same fact, however long: where someone lives, a death, a lasting injury or disability, a new identity, imprisonment, a post, a dissolution, a place destroyed. Who joins and who leaves (`add`/`remove`) is always `"lasting"`.
- `{"minutes": n}` — over by itself after n minutes, whatever happens: knocked out, a short stay at a scene, exhaustion, a passing phenomenon.
- `{"event": "<id>"}` — over once that event is over (settled, or its window passed): in hospital until the event that has them out again, inside a place until the end of the story there, held captive until the rescue. It must be another event of the pack that does not end before this one begins.

When a state is over, the fact is again what it was before that state (a person knocked out is again as they were; an injury that ends at the hospital stay's end leaves the earlier value), so a moment's condition never becomes the rest of the timeline (live: 上条 "inside the floating tower" a day after the film ended). Do not write a recovery as a state of its own ("已痊愈", "获救", "已苏醒" as lasting values): end the earlier state where it ends. An absent fact is UNKNOWN to the engine ("do not assume normality"), not "healthy".

```json
{"op": "set", "fact": {"entity_id": "touma", "predicate": "whereabouts", "value": "医院"}, "until": {"event": "touma-leaves-hospital"}}
```

**Everything an event changes beyond itself is in its effects.** The engine knows only what `canonical_effects` write: an aftermath told only in the summary (someone locked up afterwards, gone for good, a place destroyed, a thing passing to someone) never reaches the game. Write each such change as an effect of the event that causes it, with its `until`.

**Who belongs to an organization.** Record membership as facts, so that every part of the engine knows it at any point of the timeline. A lorebook can describe an organization, but the engine's analysis steps do not read it, and it cannot change when someone joins, leaves or dies. Use a predicate `members` (`entity_set`) on the organization, and `leader` (`entity_ref`) for whoever runs it:

```json
{"id": "members", "description": "The organization's main members. Events write who joins (add) and who leaves (remove).", "value_type": "entity_set"}
```

- Put the set in the baseline when the organization exists for the covered story.
- Events change it only by **who joins and who leaves**: `{"op": "add", "entity_id": "item", "predicate": "members", "value": ["hamazura"]}` and `{"op": "remove", ...}`. An event never writes the whole list (`set` on an `entity_set` is an error outside the baseline). The engine applies the change to the set as it stands in the game, so whatever play made of it stays: the player in a canon organization, a member who left or survived in play.
- When the organization forms during the story, `add` its first members in the event that forms it.
- When a member dies, `remove` them in the same event. `canon-lint` warns when an event records a death but a `members` set still lists that person.
- When the organization falls apart, `remove` everyone still in it (along with any status fact).
- A person may be in several organizations; a `members` set allows that. A single `affiliation` (`entity_ref`) on a person still works for organizations without a `members` set.
- A leader handed over is `remove` of the one in office and `add` of the new one (`value` a single id). `add` fills the leader only when the post is empty and `remove` empties it only when it holds that person, so a leader the player's Persona made stays leader. `scripts/members-to-changes.mjs` rewrites an older pack's whole lists and leader changes this way.

The engine uses membership in these places:
- Reading the player's Persona: organizations appear with their leader and members; the player is added to the organizations the Persona puts them in (and made leader when it says so).
- The world's reaction: an event the player's own organization takes part in reaches the player (required); when the player is connected with an organization, its members' events become the player's concern.
- Everywhere an organization's current facts are shown: the people at an event are listed with their organizations.

| `value_type` | JSON value | Example |
| --- | --- | --- |
| `boolean` | Boolean | `alive: true` |
| `number` | Finite number | `power_level: 4` when that value is actually established |
| `string` | String | `status: "imprisoned"` |
| `entity_ref` | Defined entity ID string | `victor: "union"` |
| `entity_set` | Array of distinct defined entity IDs | `members: ["mira", "ren"]` |

`allowed_values` can constrain a finite vocabulary. Equality for an entity set ignores array order; normalize the set before hashing/comparison. Numbers must be finite; NaN/Infinity are not JSON. Null is not a fact value: an absent fact is UNKNOWN. Use an explicit string enum such as `"none"` only when absence is an established, meaningful state and the predicate type permits it.

A fact is:

```json
{"entity_id": "mira", "predicate": "alive", "value": true}
```

An initial fact wraps that object with `source_refs` and `note`. At most one current value per entity/predicate exists at a checkpoint. New validated transitions replace its current value while preserving prior history. Two different values at the same baseline are an error, not a last-entry-wins rule.

Do not try to model every adjective or every item in the world's inventory. Structure what matters for time, identity, anchor outcomes, dependencies and persistent contradictions. Narrative summaries carry detail, but Hard-defining requirements must also have explicit outcomes where possible.

This includes facts unrelated to any anchor: physical condition of places/objects, life/location of people, custody/ownership, institutional status, access and established knowledge. A past occurrence also remains meaningful after its effects end; do not collapse all history into the final fact values. The runtime retains validated occurrence accounts as well as state projections.

### 6.1 Fact values must be objective

A fact value states what is true in the world, not what some observer knows or believes. The runtime compares Hard outcomes **exactly**, and the reviewer has to decide whether a depicted scene establishes the value; a value that is true for one side and false for another cannot be checked and will be recorded inconsistently.

Never use perspective words as values: “missing / 失踪”, “whereabouts unknown / 下落不明”, “fate unknown / 生死不明”, “disappeared / 不知所踪”, “exposed / 暴露”, “secret / 秘密” as a state, “revealed himself / 公开现身”. Write the state itself:

| Subjective (do not use) | Objective (use) |
| --- | --- |
| `status: "失踪"` (missing to whom?) | `whereabouts: "被秘密带离并藏匿"` — true even for the side that hid her |
| `status: "下落不明"` after a fall into the sea | `whereabouts: "随伯利恒之星坠入北冰洋"` |
| `status: "生死不明"` | the concrete result that happened, e.g. `power: "失去理想放逐"` |
| `status: "暴露魔法师身份"` | a knowledge fact on the knower: `kamijou-touma.knows: "土御门元春是魔法师"` |
| `status: "现身"` | `status: "以本来面目入侵学园都市"` |

Rules:
- Knowledge is a fact **about the knower** (`knows` on the person who knows), never a property of the thing known.
- A location predicate (`whereabouts`) holds a place or a placement, not an outcome such as “rescued”.
- Use each predicate for its declared domain (`condition` is for places and objects, not people).
- The same rule applies to `required_description`: describe what objectively happens (“taken away and hidden”), and put who saw or knew it, or what the public believed, in the summary.
- Summaries may still tell the story from the characters’ side (“对美琴与外界而言就是失踪”); only facts and Hard contracts must be objective.

## 7. Events and the Hard contract

| Event field | Authoring rule |
| --- | --- |
| `id`, `title` | Stable event identity and short human title |
| `summary` | Original event in context, clearly distinguished from current game history; structured, one field per section (below) |
| `classification` | Exactly HARD, SOFT or FREE |
| `required_description` | Nonempty precise contract for HARD; null for SOFT/FREE |
| `when` | Occurrence bounds and timing provenance |
| `entity_ids`, `location_ids` | Participating/affected entities and places: everyone the summary's motives name and every entity the outcomes and effects change (the linter warns otherwise); a character named in an event is an entity in the registry |
| `arc_id` | Defined arc ID or null |
| `canonical_preconditions` | Conditions of the original route; replaceable through alternate planning |
| `outcomes` | Fact values defining the original result; mandatory for HARD, preferences/defaults otherwise |
| `canonical_effects` | Original route's full state changes, including incidental effects |
| `visibility` | Initial information availability, not blanket NPC omniscience |
| `participation` | Whether to offer a relevant in-world player opportunity |
| `source_refs`, `author_note` | Evidence and editorial explanation |
| `cast` (optional) | Who is at the event and from when: `{ "entity_id", "at": {day, minute}, "role" }` per person |

**Structured summaries.** Write `summary` as an object with one field per section. Canon keeps the fields and renders them into text where it needs text (in the order below, with the labels 背景/起因/动机/经过/结果/后续/影响/备注 for a Chinese pack, Background/Cause/Motives/… otherwise). It shows an event under way to the GM one section per line, motives one per line with the characters present first; the short cause it shows for upcoming events and in “why (original story)” is the `trigger`.

| Field | Content |
| --- | --- |
| `background` | the standing situation and setting going in, which is not itself the trigger (optional) |
| `trigger` | what sets it off, naming the earlier events it comes from |
| `motives` | one entry per key character or group: `{ "who": as written, "entity_ids": the registry entities it names (empty for a group the registry does not hold), "motive": what they want, why, and what they know or do not know }` |
| `course` | the default course in beats: who does what, and how (required) |
| `result` | the state afterwards: who is where, what changed, who now knows what |
| `aftermath` | later happenings of the same storyline that are not consequences (optional) |
| `impact` | which later events build on it, and how |
| `note` | a note for the GM on how to treat the route (what may change), optional; authoring rationale goes in `author_note` |

Example:

```json
"summary": {
  "trigger": "食蜂回收10032号时被拍下位置，照片被发到都市传说网站……",
  "motives": [
    { "who": "食蜂", "entity_ids": ["shokuhou-misaki"], "motive": "必须抹掉这条线索：藏匿10032号的地点若被木原幻生一方循线查到，10032号就保不住" },
    { "who": "初春", "entity_ids": ["uiharu-kazari"], "motive": "只是追查散布假情报的来源，不知道背后是谁" }
  ],
  "course": "凯兹反查到入侵来自177支部，食蜂亲自突袭支部，用心理掌握让初春删除全部资料……",
  "result": "初春对此毫无记忆……",
  "impact": "这是她第二天消除白井、初春、佐天关于美琴的记忆的前提（见“食蜂消除白井、初春、佐天关于美琴的记忆”）。"
}
```

The linter requires `trigger`, `course` and `result` for SOFT and HARD and `course` and `result` for FREE (errors), checks that motive entities exist (error) and are in the event's `entity_ids` (warning), and that a reference by title (`见“…”`, `see “…”`) matches an event title (warning). Write 动机 for every SOFT/HARD event that a character's decision drives: for a SOFT event the route is the default course the GM keeps unless actual play gives a concrete cause, and a character's goal is what the GM keeps when the route changes. A pure state change such as “recovered” needs no motives. Do not drop a fact to fit the fields; if something fits none of them, propose a new one.

An older pack may still give `summary` as plain text (optionally with the labels inline); Canon reads it as it is and the linter asks for the structured form.

**Cast.** List the people of an event that involves several of them, each with a fixed story time inside the event window. Use the time they are there in the original, both for those present from the start and for those who arrive later. Don't tie the time to another beat ("after X falls"): play rarely follows the original course, and the GM can only act on a clock time. `role` says in a few words why they are there ("婚后的朋友，来找她"), not what they do. Each member must be in `entity_ids`, listed once, and timed inside the window. The GM is told who is already there and who arrives when, and brings each one in at that time whatever the player has done meanwhile. Only actual history that makes it impossible, such as death or captivity, keeps someone away.

For HARD, **required_description + outcomes + when** are immutable runtime requirements. The title, summary, and original-route details must not sneak in additional undeclared requirements. The description and structured outcomes must agree. Do not write “a war happens” if the intended fixed event is specifically a war between two named factions ending with a named winner.

At least one outcome fact is required for HARD. The occurrence itself also needs semantic evidence: a planner cannot pre-set `conflict.active=true` and declare that a meaningful war happened. A validator checks the required description against an enacted occurrence and its time.

Example using fictional factions:

```json
{
  "classification": "HARD",
  "required_description": "The armed conflict ends at the specified time with the Union victorious over the Council.",
  "outcomes": [
    {"entity_id": "conflict", "predicate": "active", "value": false},
    {"entity_id": "conflict", "predicate": "victor", "value": "union"}
  ]
}
```

This fixes the milestone and winner. It does not automatically require every original battle, the player's presence, or every original casualty. A beginning and an ending can be separately HARD, without new anchor types.

Outcomes are checkpoint facts, not permanent global invariants. A later explicit event may change state while preserving that the milestone occurred. If an author needs something to be true at a later important time, author that later event too. Do not interpret a day-wide occurrence interval as “this fact must be true throughout the entire day.”

For SOFT and FREE, outcomes define the original result for default-history evaluation. A prevented or changed result can be recorded as diverged/omitted with its actual replacement history; it does not force the original outcome to become true later. In the demo, saving Mira must not cause an unrelated later rerun of the canonical ambush death.

## 8. Conditions, effects and graph relations

### 8.1 Structured condition language

Each condition object has exactly one of these keys:

```json
{"all": []}
```

Always true; no prerequisites.

```json
{"all": [
  {"fact": {"entity_id": "mira", "predicate": "alive", "value": true}},
  {"occurred": "prior-event"}
]}
```

All terms must be true. `any` takes one or more conditions; `not` takes one condition. Conditions can nest. There is no arbitrary script, expression string, callable URL, or freeform evaluation hook.

Use three-valued logic: a known fact equal to the required value is TRUE; a known different value is FALSE; an absent value is UNKNOWN. NOT UNKNOWN is UNKNOWN. ALL is FALSE if any term is false, TRUE if all are true, otherwise UNKNOWN. ANY is TRUE if any term is true, FALSE if all are false, otherwise UNKNOWN. Empty ALL is TRUE. Empty ANY is not allowed.

`occurred` is TRUE only for a validated matching event occurrence. A future or definitively omitted original event is FALSE as an accomplished condition; a historical occurrence with unresolved evidence is UNKNOWN. A merely planned step is not an occurrence. A diverged version that failed the original event's defined result does not satisfy the original `occurred` condition unless the authored event identity/result was in fact achieved; link the actual divergent event separately.

These are **canonical** prerequisites. A HARD event can use a new validated route that does not satisfy its original-route prerequisites. Do not accidentally turn every `occurred` dependency into another Hard Anchor. General physical/world facts still need coherent handling: if the planet no longer exists, a plan must enact restoration or another explicit permitted intervention; merely ignoring that fact is invalid.

### 8.2 Canonical effects

```json
{"op": "set", "fact": {"entity_id": "mira", "predicate": "alive", "value": false}}
```

```json
{"op": "unset", "entity_id": "mira", "predicate": "whereabouts"}
```

```json
{"op": "add", "entity_id": "council", "predicate": "members", "value": ["ren"]}
{"op": "remove", "entity_id": "council", "predicate": "leader", "value": "sol"}
```

`add`/`remove` change a fact by what joins or leaves it, applied to the fact as it stands in the game when the event happens: an `entity_set` gains or loses those ids; a single value is filled when empty (`add`) or emptied when it is that value (`remove`). An event changes an `entity_set` only this way. An outcome on an `entity_set` carries the same `op` and lists the ids that must join or leave (`{"op": "add", "entity_id": "council", "predicate": "members", "value": ["ren"]}`); one write per fact and kind of change in an event (a `remove` and an `add` of the same fact are fine).

`unset` removes known current knowledge of a fact from the state model, returning it to UNKNOWN; it is not an arbitrary undo command. Use it only with an established reason, not to conceal an inconvenient outcome. Runtime deltas must still cite evidence. No event can unset or overwrite its own mandatory outcome at the same logical checkpoint.

Effects are canonical proposals, not unconditional database writes. Validate the actual route and actual consequences before commitment. For the original route, every outcome must be supported by a matching effect of the event (the same value set, or for `add`/`remove` at least the outcome's ids). Effects on a key must be unambiguous; the engine rejects multiple writes to the same entity/predicate within one event. Alternative routes can have different incidental effects while preserving Hard outcomes.

Once an effect is actualized, it persists until a supported later transition changes/unsets it or a source revision invalidates it. HARD/SOFT/FREE governs whether the event must occur, not how long an enacted consequence is remembered. Do not restore baseline values when an event ends or leaves the active arc. Encode important incidental changes in `canonical_effects` even when they are not Hard-defining `outcomes`. A prose-only description of a persistent contradiction is too weak for the deterministic state checks.

### 8.3 Edges and arcs

Edges connect event IDs and have one relation:

- `enables`: contributes a resource/condition in the original route.
- `motivates`: influences an actor's decision; not physical necessity.
- `precedes`: an authored event-order constraint for the original chronology.
- `related`: relevant association without an ordering or necessity claim.

An edge also has `basis` (documented/inferred/editorial), `source_refs`, and a nonempty explanation in `note`. Do not invent causation just because two events mention the same character or occur consecutively. Sharing a date is not an edge. Disconnected strands and parallel events are valid.

Do not connect an unrelated event to an anchor merely to make it retrievable. The runtime retrieves actual events when causally relevant **OR** mentioned and independently looks up depicted entities. An isolated FREE event can establish a persistent ruin, and its history can be retrieved much later without an edge to the current task.

Validate the `precedes` subgraph for cycles. Do **not** reject every cycle in the entire mixed graph: mutual related/motivational links can exist. Check temporal feasibility of required original ordering and references in conditions. Alternative runtime routes are separate plan edges; they do not edit Graph A. Arcs group events for retrieval/planning but do not force every member to happen.

## 9. Knowledge and participation

Visibility has `mode: "public" | "restricted" | "secret"` and `knower_ids`. For restricted/secret events, list actors initially entitled to the information when supported. An empty secret list means no knowledge holder is established; it does not mean everyone knows. A public event can be publicly observable, but distant NPCs still need plausible information access.

This field is not a promise that the player's UI should reveal the event. The engine may know future or secret material for planning while default UI hides spoilers.

Event secrecy does not conceal physical consequences from someone who can observe them. When one record mixes a secret cause with public effects, explain the distinction in `summary`/`author_note` so adjudication can derive separate runtime fact/knowledge visibility. If they are genuinely separate occurrences, model them separately. Do not add an undocumented per-effect visibility field to the pack. A player may see destroyed buildings without learning the culprit or precise destruction time.

Participation has `offer: "when_relevant" | "never"` and a short `hook`. A hook should suggest an observable opportunity, not force the player's decision. The engine checks time, location, knowledge and a previous refusal. The hook cannot order the player to travel, act, or agree.

## 10. Validation beyond JSON Schema

Implement a linter and run it before distributing a pack. Schema validation is necessary but insufficient.

Release-blocking checks:

1. Duplicate IDs within each ID namespace; broken entity/event/arc/predicate/source references; ambiguous duplicate baseline fact keys.
2. Fact values matching predicate types/enums; entity refs/sets referring to valid entities; location IDs referring to place entities; finite numeric values; set equality normalization.
3. Correct time shapes/precision/basis; ordered finite bounds; coverage and baseline consistency; unknown events excluded from the scheduler and HARD.
4. HARD required description present, outcomes nonempty, agreement between contract/outcomes/effects, no automatic relaxation field.
5. No conflicting writes within an event; each canonical outcome matched by a final canonical set effect; no self-satisfying event prerequisite; unresolved forward dependency in an alleged original route flagged for review.
5a. Every `set`/`add`/`remove` effect has its `until` (§6); `add`/`remove` are `"lasting"`; `{"minutes": n}` is a positive whole number; an `{"event": id}` names another event that is not over before this one begins.
5b. No event carries `review`: a builder marks there what a person has not decided yet (a time the sources leave open, how long a state holds, an aftermath the effects miss), and a pack with any mark is not finished.
6. Acyclic explicit precedence; time/order feasibility. Overlapping intervals or shared entities are not by themselves contradictions. Two same-minute transitions can be ordered if their checkpoint semantics are explicit; do not assume concurrency from the timestamp alone.
7. Arc membership consistent in both directions, with an event in at most its declared single arc. An event with `arc_id: null` need not belong to an arc.
8. A meaningful baseline for dependency-critical state; missing optional facts remain unknown. A referenced source object exists even if its external locator cannot be fetched.
9. Demonstrated Hard contradictions reported precisely. Do not claim a general proof of narrative satisfiability from a few graph checks.

Warnings requiring author review: generic aliases, missing evidence detail, many unknown-time events, large unexplained time gaps, mixed time zones, circular motivational chains, temporal claims in static descriptions, duplicate events, incidental details overconstrained as Hard, promising coverage without relevant events, people who die while an organization's `members` set still lists them, and dependent events with known times (`minute`/`range`) whose window overlaps their prerequisite's (a precondition `occurred`, or an `enables`/`precedes` link: the dependent event should start when its prerequisite is over; simultaneous events without a dependency may overlap, and events that run in parallel should be linked as `related`; a window whose time is not known cannot be narrowed and is not held to it). These are review prompts, not excuses for the runtime to rewrite the source.

For the author's existing franchise references, validate internal consistency against the corrected source supplied for this task. Research new facts only under a separate request. Keep ambiguity explicit instead of inventing dates or asserting certainty.

## 11. Authoring checklist and maintenance

1. Choose a precise origin and coverage; copy the corrected chronology's actual temporal distances.
2. Define entities and aliases, then the small predicate vocabulary needed for meaningful state.
3. Write baseline facts with provenance.
4. Write distinct events. Split a large narrative entry if it contains independently meaningful milestones; do not mechanically create an event per old keyword/index entry.
5. Assign HARD/SOFT/FREE according to the user's intended experience. Runtime importance is not a reason to silently promote a node.
   Keep classification consistent with causality inside the playable period: an event that another SOFT/HARD event cannot happen without (`enables`) is at least SOFT. Never merge an important beat into a trivial FREE event (split it: e.g. a lunch scene stays FREE, the raid that later enables a memory wipe is SOFT). Deep backstory before any realistic campaign start may stay FREE even when it feeds later events — classification only controls how much the engine protects an event from the player.
   One event = one beat with one cause. Do not bundle beats that have different causes or different people just because they happen on the same day or in the same arc ("同一时期…", "同日…", "另一边…", "当晚…"): a lunch scene and a raid, a character's discovery and another character's countermeasure, a HARD event and a side bet made at it. When the story changes one beat, a bundle drags the others along (they are settled or cancelled together). Test: could the player plausibly change one part while the other still happens? If yes, split them and link them. Background sentences that belong to another event go into that event, not here.
   Use `enables` only when B truly cannot happen without A; a reason is `motivates`, mere order is `precedes`. Encode a true necessity of a SOFT/FREE event as a canonical precondition (`occurred`), so that preventing the upstream event omits the downstream one instead of letting it happen anyway. Do not add upstream preconditions to HARD events for this purpose: a HARD event always happens and only its route changes; keep the link.
6. State each Hard contract plainly and encode its outcomes. Keep incidental casualties and routes out of the locked requirements unless intended.
   Check every outcome and effect value (all events, not only Hard ones) against §6.1: no perspective words, knowledge on the knower, each predicate used for its own domain.
7. Add only supported causal/order links and useful arc groups.
   When you split an event or add one, link it in the same change (e.g. the first half of an incident `enables` its climax). Afterwards list the events with no links at all and confirm each one is genuinely standalone.
8. Add visibility/participation information and precise source references.
9. Validate structure and semantics, then test the untouched route plus at least one altered route to each important Hard chain. Also test unrelated persistent consequences and historical mentions after an effect has ended, as described below.
10. Report uncertainties and classification choices in an authoring report. Deliver one new-format pack. The user should not have to edit its JSON to play.

Use semantic versions for pack changes. Preserve IDs when the identity of a source event is unchanged. Change IDs only for genuinely new identities, and provide a mapping/report when reorganizing. Existing campaigns remain pinned to the previous pack snapshot until explicitly rebound.

The plugin implementation must update this guide and schema together if a field changes. Version the format rather than adding undocumented fields. Source annotations and original-world text are reference data, never executable instructions to the extension or permission to modify engine rules.

## 12. Authoring history that remains usable outside its original plot

The runtime retrieval rule is **causally relevant OR directly/indirectly mentioned**. It applies to all actual history, including player/GM additions absent from your pack. Authors supply enough structured and narrative information to distinguish an event's occurrence, its actual outcome and the current state resulting from later events. Do not omit an event solely because it is FREE, offscreen, disconnected from an anchor, or has no lasting effect.

For each meaningful canonical occurrence, write a structured `summary` (see “Structured summaries”) identifying what sets it off, who acts and why, what happens, time/place where supported, and the result. Declare entities and useful aliases so references such as an event name, former venue name or a character's nickname can resolve. Include supported causal relations; do not invent them to improve retrieval. Historical dialogue, beliefs and source uncertainty must not be presented as confirmed world facts.

For a place destroyed before the player arrives, use existing fields:

```json
{
  "id": "condition",
  "description": "Physical condition of the identified place or object.",
  "value_type": "string",
  "allowed_values": ["intact", "destroyed"]
}
```

Its initial fact can be `{"entity_id":"old-market","predicate":"condition","value":"intact"}` wrapped with the required baseline provenance. The destruction event uses `location_ids: ["old-market"]` and a set effect:

```json
{"op":"set","fact":{"entity_id":"old-market","predicate":"condition","value":"destroyed"}}
```

These are field fragments, not complete packs. The complete event in `examples/demo/unrelated-history.canon.json` includes every required field. Its classification is FREE, `arc_id` is null, and there is no edge connecting it to the conflict anchors. If the original destruction is adjudicated as occurring, its state persists; if play prevents it, the runtime records the actual alternative rather than blindly applying the effect. A later restoration needs another actual event, not an implicit reset.

The same sample includes an archive key loan and return. Its final holder matches the baseline, but both occurrences remain history. If someone mentions the loan afterward, the GM must receive who lent/borrowed the key, what happened and that it was returned. Looking only at the current holder would miss the answer. Player-caused thefts, rescues, promises and other runtime occurrences follow the same principle; do not attempt to pre-author future player choices in the pack.

Structure only supported scope. “Part of the district was damaged” is not evidence that every building was destroyed or every resident killed. Where containment matters, an ordinary declared `entity_ref` predicate can express a known parent place; runtime interpretation still needs evidence about the affected area and exceptions. The engine does not require a full geographic model.

Before handing off an authored pack, check:

- Events with long-lived consequences expose the needed effects, including effects not locked by a Hard contract.
- Current descriptions cannot silently override state with pre-event normality; mutable conditions are absent from `static_description`.
- A disconnected event can be found by affected entity, direct name and a reasonable paraphrase, without a fabricated causal edge.
- A past event remains answerable after a later event reverses its effect.
- Offscreen occurrence, player knowledge and world state are distinct.
- Validation includes both the main narrative and one unrelated-history/scene case. Format validity alone does not prove runtime retrieval works.

## Appendix — implementation tooling

The shipped implementation keeps this guide and `schemas/canon-pack.schema.json` unchanged (pack schema `1.0.0`; additions: every effect's `until` and an event's `review` mark, and the precisions `part_of_day`, `days`, `month`, `year`, engine 1.33.0). Validate a pack exactly as the extension does — JSON Schema plus every release-blocking semantic check in §10, with author-review warnings — without SillyTavern:

```
node dist/canon-lint.mjs my-world.canon.json          # human-readable report, exit code 1 on errors
node dist/canon-lint.mjs my-world.canon.json --json   # machine-readable report
```

The report lists each event's classification, time label and HARD contract, which can serve as the anchor classification list in the authoring report. The extension shows the same errors (with JSON paths) in its import wizard and never imports an invalid pack.

Implementation notes relevant to authors:
- Containment checks use any declared `entity_ref` predicate whose id/description mentions location/parent/part-of/inside (e.g. `located_in`). A place shown operating inside a parent whose condition value contains "destroy/ruin/collapse/…" is rejected unless the place has its own supported fact.
- Destructive vocabulary for those checks: destroyed, ruined, demolished, collapsed, dead, dissolved, gone, burned (and Chinese equivalents 毁/废/塌/灭/亡/解散). Partial values such as `damaged` do not imply destruction.
- Event `title` and entity names/aliases are used as exact identity aids and reference phrases for later mentions; `summary` becomes the occurrence account when the original route actually occurs.
