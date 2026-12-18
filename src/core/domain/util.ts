// Pure helpers shared by the domain and runtime layers. No host dependencies.

/** Deterministic JSON serialization with sorted object keys. */
export function stableStringify(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return '[' + value.map((v) => stableStringify(v === undefined ? null : v)).join(',') + ']';
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj).filter((k) => obj[k] !== undefined).sort();
  return '{' + keys.map((k) => JSON.stringify(k) + ':' + stableStringify(obj[k])).join(',') + '}';
}

// ---- SHA-256 (synchronous, UTF-8) -------------------------------------------------------------
const K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5, 0xd807aa98, 0x12835b01,
  0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174, 0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc,
  0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da, 0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147,
  0x06ca6351, 0x14292967, 0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070, 0x19a4c116, 0x1e376c08,
  0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208,
  0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

function utf8(str: string): Uint8Array {
  return new TextEncoder().encode(str);
}

export function sha256(input: string): string {
  const msg = utf8(input);
  const len = msg.length;
  const bitLenHi = Math.floor((len * 8) / 0x100000000);
  const bitLenLo = (len * 8) >>> 0;
  const padded = new Uint8Array(((len + 9 + 63) >> 6) << 6);
  padded.set(msg);
  padded[len] = 0x80;
  const dv = new DataView(padded.buffer);
  dv.setUint32(padded.length - 8, bitLenHi);
  dv.setUint32(padded.length - 4, bitLenLo);
  const H = new Uint32Array([0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19]);
  const W = new Uint32Array(64);
  for (let off = 0; off < padded.length; off += 64) {
    for (let i = 0; i < 16; i++) W[i] = dv.getUint32(off + i * 4);
    for (let i = 16; i < 64; i++) {
      const w15 = W[i - 15], w2 = W[i - 2];
      const s0 = ((w15 >>> 7) | (w15 << 25)) ^ ((w15 >>> 18) | (w15 << 14)) ^ (w15 >>> 3);
      const s1 = ((w2 >>> 17) | (w2 << 15)) ^ ((w2 >>> 19) | (w2 << 13)) ^ (w2 >>> 10);
      W[i] = (W[i - 16] + s0 + W[i - 7] + s1) >>> 0;
    }
    let a = H[0], b = H[1], c = H[2], d = H[3], e = H[4], f = H[5], g = H[6], h = H[7];
    for (let i = 0; i < 64; i++) {
      const S1 = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7));
      const ch = (e & f) ^ (~e & g);
      const t1 = (h + S1 + ch + K[i] + W[i]) >>> 0;
      const S0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10));
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const t2 = (S0 + maj) >>> 0;
      h = g; g = f; f = e; e = (d + t1) >>> 0; d = c; c = b; b = a; a = (t1 + t2) >>> 0;
    }
    H[0] = (H[0] + a) >>> 0; H[1] = (H[1] + b) >>> 0; H[2] = (H[2] + c) >>> 0; H[3] = (H[3] + d) >>> 0;
    H[4] = (H[4] + e) >>> 0; H[5] = (H[5] + f) >>> 0; H[6] = (H[6] + g) >>> 0; H[7] = (H[7] + h) >>> 0;
  }
  return Array.from(H, (x) => x.toString(16).padStart(8, '0')).join('');
}

export function hashObject(value: unknown): string {
  return sha256(stableStringify(value));
}

/** Fast 53-bit hash of a string (cyrb53), as hex: for running digests computed at every replay, where a
 *  cryptographic hash per step would cost more than the replay itself. Not for identities that are stored as keys. */
export function quickHash(str: string): string {
  let h1 = 0xdeadbeef, h2 = 0x41c6ce57;
  for (let i = 0; i < str.length; i++) {
    const ch = str.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(16);
}

/** Short hash for display/keys. */
export function shortHash(value: string): string {
  return value.slice(0, 12);
}

/** Opaque random id. Never derived from array index, display name or timestamps. */
export function newId(prefix: string): string {
  const bytes = new Uint8Array(12);
  globalThis.crypto.getRandomValues(bytes);
  return prefix + '_' + Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

export function deepClone<T>(v: T): T {
  return v === undefined ? v : (JSON.parse(JSON.stringify(v)) as T);
}

/** Normalize whitespace for evidence-quote comparison. */
export function normalizeText(s: string): string {
  return String(s ?? '').replace(/\s+/g, ' ').trim();
}

// Curated 1-to-1 orthodox Traditional / Japanese Shinjitai -> Simplified Chinese glyph variants.
// STRICTLY same-character orthographic variants only (never semantic translations such as 駅->站 or 彼女->她,
// never ambiguous JP multi-merges such as 弁/芸/欠). Each pair is [source, target] with no chains.
const ORTHO_PAIR_CHUNKS = [
  // Time, counters, core grammar, and high-frequency dialogue/narrative glyphs
  '時时間间點点鐘钟鍾钟數数幾几約约餘余後后週周個个箇个來来晝昼曉晓暁晓暫暂歷历曆历徹彻晩晚歲岁歳岁',
  '這这過过還还沒没開开關关関关對对対对說说説说會会樣样種种動动現现實实実实發发発发髮发髪发當当噹当',
  '國国學学機机體体頭头長长問问題题經经経经濟济済济義义氣气気气業业產产産产應应応应兩两両两處处処处',
  '條条將将讓让譲让給给邊边辺边總总総总結结卻却難难離离雜杂雑杂雙双隻只雖虽為为爲为無无與与從从従从',
  '們们裡里裏里別别彆别於于準准麵面復复複复係系繫系匯汇彙汇範范夥伙適适衝冲劃划術术製制徵征證证証证',
  '誌志雲云醜丑穀谷願愿鬱郁鬥斗闘斗鬆松捨舍迴回遊游捲卷摺折採采颳刮錶表禦御鬍胡鬚须臺台檯台颱台託托',
  '佈布佔占並并併并啟启啓启嘆叹歎叹嚇吓嚮向闆板桿杆樑梁櫃柜樸朴幹干嚐尝決决況况涼凉減减凍冻淨净浄净',
  '強强溫温衛卫閒闲閑闲眞真黒黑黙默黃黄靑青戶户戸户歩步毎每値值仮假仏佛',
  // High-frequency JP Shinjitai + Traditional pairs
  '園园讀读読读見见覺觉覚觉聽听聴听變变変变戰战戦战驛驿駅驿龍龙竜龙龜龟亀龟齒齿歯齿齊齐斉齐',
  '廣广広广澤泽沢泽權权権权觀观観观勸劝勧劝歡欢歓欢轉转転转傳传伝传團团団团圖图図图圍围囲围圓圆円圆',
  '壓压圧压廳厅庁厅續续続续繪绘絵绘繼继継继綠绿緑绿緣缘縁缘繩绳縄绳縱纵縦纵纖纤繊纤縣县県县輕轻軽轻',
  '賣卖売卖賴赖頼赖贊赞賛赞讚赞讃赞鐵铁鉄铁礦矿鉱矿錢钱銭钱錄录録录銳锐鋭锐鑄铸鋳铸鑑鉴鑒鉴閱阅閲阅',
  '譯译訳译驅驱駆驱騷骚騒骚驗验験验雞鸡鶏鸡遞递逓递遲迟遅迟靈灵霊灵顏颜顔颜顯显顕显專专専专帶带帯带',
  '彈弹弾弹歸归帰归懷怀懐怀惡恶悪恶惱恼悩恼戲戏戯戏壞坏壊坏據据拠据擇择択择擊击撃击擴扩拡扩攝摄摂摄',
  '搖摇揺摇檢检検检樂乐楽乐櫻樱桜樱滿满満满澀涩渋涩濱滨浜滨瀧泷滝泷瀨濑瀬濑燒烧焼烧營营営营犧牺犠牺',
  '獵猎猟猎獸兽獣兽疊叠畳叠眾众衆众腦脑脳脑臟脏臓脏藥药薬药螢萤蛍萤覽览覧览釋释釈释隱隐隠隐榮荣栄荣',
  '價价価价兒儿児儿劑剂剤剂劍剑剣剑勞劳労劳單单単单吳吴呉吴嚴严厳严絕绝絶绝',
  // Common Traditional -> Simplified radicals (speech, silk, metal, gate, horse, bird, road, heart, hand, etc.)
  '話话語语請请誰谁論论議议識识護护許许訴诉設设訪访評评詞词詢询試试詩诗該该詳详誇夸認认誕诞誘诱誠诚',
  '誤误調调談谈誼谊謀谋講讲謝谢計计訂订訊讯討讨訓训記记訟讼訣诀詐诈診诊註注詠咏詰诘詭诡詮诠課课誹诽',
  '諒谅諾诺諸诸諺谚謎谜謙谦謠谣謹谨謬谬謳讴譴谴譜谱',
  '線线練练絡络組组終终細细紅红級级紙纸紀纪純纯納纳紛纷紋纹統统絲丝維维綱纲網网緊紧緒绪編编緩缓締缔',
  '縮缩織织繕缮繞绕繳缴纜缆',
  '車车軌轨軍军軒轩軟软軸轴載载較较輔辅輝辉輩辈輸输轄辖轟轰',
  '買买貸贷費费貼贴賀贺資资貿贸賃赁賄贿賊贼賓宾賜赐賞赏賠赔賢贤賦赋質质賭赌賺赚購购賽赛贈赠贏赢貴贵',
  '貝贝貞贞負负財财貢贡貧贫貨货販贩貪贪貫贯責责貯贮貳贰',
  '鏡镜鎮镇鎖锁銀银銅铜鋼钢錯错錫锡錦锦鍋锅鍵键鍛锻針针釣钓鈴铃鉛铅鉢钵銘铭銃铳鋒锋鋪铺鏈链銷销鑽钻',
  '門门閉闭閏闰閘闸閣阁閥阀閨闺閻阎闊阔闌阑闖闯閃闪聞闻',
  '馬马馳驰駁驳駐驻駒驹駕驾駝驼駭骇駱骆騎骑騙骗驟骤驚惊馴驯馮冯駛驶罵骂',
  '鳥鸟鳴鸣鴉鸦鴨鸭鴿鸽鴻鸿鵝鹅鶴鹤鷹鹰鳳凤島岛烏乌魚鱼鮮鲜鯨鲸鱗鳞',
  '東东風风飛飞飯饭飲饮飾饰飽饱飼饲餌饵餅饼館馆饒饶餓饿養养',
  '進进連连遠远運运達达違违選选遷迁遺遗遼辽邁迈',
  '張张帳帐脹胀漲涨電电霧雾響响頁页頂顶項项順顺須须預预頑顽頓顿領领頗颇頻频額额類类顧顾顛颠顫颤',
  '書书畫画盡尽寫写審审寬宽寶宝寵宠寧宁導导尋寻層层屬属屢屡岡冈崗岗嶺岭巖岩幣币師师帥帅幫帮庫库廟庙',
  '廢废廠厂龐庞彌弥彎弯凜凛僅仅儀仪億亿儉俭償偿優优儲储兌兑冊册凱凯憑凭劉刘則则剛刚創创刪删劇剧務务',
  '勵励勢势勳勋區区醫医協协厲厉厭厌廁厕廂厢廈厦廚厨葉叶喚唤喪丧嗆呛嗎吗嗚呜噴喷囑嘱場场塊块堅坚塗涂',
  '墊垫塵尘墮堕墜坠墳坟牆墙墾垦壇坛壘垒壟垄壩坝壯壮聲声殼壳壺壶夠够夢梦夾夹奪夺奮奋獎奖妝妆媽妈婦妇',
  '娛娱嬰婴嬸婶孫孙孿孪拋抛搶抢報报執执擔担擁拥擋挡攔拦擺摆擾扰攤摊攪搅攬揽換换揚扬揮挥損损撥拨撲扑',
  '撿捡極极構构槍枪標标樓楼樹树橋桥檔档欄栏棄弃滅灭溝沟漢汉漁渔漸渐漿浆潔洁潛潜潤润潰溃潑泼濃浓濁浊',
  '濤涛濫滥濺溅濾滤瀉泻瀏浏瀝沥瀟潇灣湾灘滩灑洒災灾煉炼煙烟煩烦煥焕熱热燈灯燙烫燦灿燭烛爍烁爐炉爛烂',
  '爭争爺爷爾尔牽牵狀状狹狭狽狈猶犹獄狱獅狮獨独獲获獻献環环瑪玛瑣琐瑤瑶瑩莹瓊琼甕瓮異异疇畴療疗癒愈',
  '瘋疯瘍疡瘡疮癱瘫監监盤盘盧卢盪荡睜睁瞞瞒矚瞩矯矫碼码磚砖礎础礙碍確确禮礼禍祸禪禅禿秃稱称稅税穩稳',
  '積积穎颖窮穷窺窥竄窜竅窍竇窦竊窃競竞筆笔築筑節节簡简簽签籤签籌筹籃篮籠笼籬篱糧粮聖圣聯联聰聪職职',
  '肅肃脅胁脈脉腳脚脫脱腫肿腸肠膚肤膠胶膩腻膽胆臉脸臘腊臨临興兴舉举舊旧艙舱艦舰艱艰艷艳藝艺蘇苏蒼苍',
  '萬万蓋盖蓮莲薩萨藍蓝蘭兰蘿萝虛虚號号虧亏蟲虫補补裝装褲裤襯衬襲袭規规視视親亲觸触趙赵趕赶趨趋躍跃',
  '跡迹踐践踴踊蹤踪軀躯辭辞辦办農农邏逻鄧邓鄭郑鄰邻醬酱釀酿陽阳陰阴陣阵階阶際际陸陆陳陈險险隨随靜静',
  '鬧闹麥麦黨党偽伪僞伪僑侨僕仆傑杰傘伞備备傭佣債债傷伤傾倾',
];

const ORTHO_MAP: Map<string, string> = (() => {
  const map = new Map<string, string>();
  for (const chunk of ORTHO_PAIR_CHUNKS) {
    for (let i = 0; i + 1 < chunk.length; i += 2) {
      const from = chunk[i], to = chunk[i + 1];
      if (from !== to && !map.has(from)) map.set(from, to);
    }
  }
  return map;
})();

const QUOTE_FOLD_CHAR = /[「」『』“”„‟＂«»〝〞‘’‚‛'"]/;
const DASH_FOLD_CHAR = /[-–—―─━−－‐‑‒]/;
const TILDE_FOLD_CHAR = /[~～〜]/;
const DOT_MID_CHAR = /[・·•‧･]/;
const COMBINING_AFTER = /^[\u0300-\u036f\uff9e\uff9f\u200c\u200d]/;
const ASCII_ALNUM = /^[a-z0-9]$/;

interface MappedText { text: string; origIdx: number[] }

/** Whitespace-normalized lowercase view of `raw` with each output character mapped back to its UTF-16 start index. */
function normalizeWithMap(raw: string): MappedText {
  const s = String(raw ?? '');
  const chars: string[] = [];
  const origIdx: number[] = [];
  let pendingSpace = -1;
  for (let i = 0; i < s.length; ) {
    const cp = s.codePointAt(i)!;
    const step = cp > 0xffff ? 2 : 1;
    const ch = s.slice(i, i + step);
    if (/\s/.test(ch)) {
      if (chars.length > 0 && pendingSpace < 0) pendingSpace = i;
    } else {
      if (pendingSpace >= 0) {
        chars.push(' ');
        origIdx.push(pendingSpace);
        pendingSpace = -1;
      }
      const low = ch.toLowerCase();
      for (let j = 0; j < low.length; j++) {
        chars.push(low[j]);
        origIdx.push(i);
      }
    }
    i += step;
  }
  return { text: chars.join(''), origIdx };
}

/** Surgical quote/punctuation/whitespace/orthographic fold with exact UTF-16 origin indices per folded character. */
function foldQuoteWithMap(raw: string): { folded: string; origIdx: number[] } {
  const s = String(raw ?? '');
  // Stage 1: per-cluster NFKC + lowercase + punctuation/quote/orthographic mapping, tracking origIdx.
  const rawChars: string[] = [];
  const rawIdx: number[] = [];
  for (let i = 0; i < s.length; ) {
    const start = i;
    const cp = s.codePointAt(i)!;
    i += cp > 0xffff ? 2 : 1;
    while (i < s.length && COMBINING_AFTER.test(s[i])) i++;
    const norm = s.slice(start, i).normalize('NFKC').toLowerCase();
    for (let j = 0; j < norm.length; ) {
      const ncp = norm.codePointAt(j)!;
      const nstep = ncp > 0xffff ? 2 : 1;
      const ch = norm.slice(j, j + nstep);
      j += nstep;
      if (/\s/.test(ch)) {
        rawChars.push(' ');
        rawIdx.push(start);
      } else if (ch === '⋯') {
        rawChars.push('.', '.', '.');
        rawIdx.push(start, start, start);
      } else if (QUOTE_FOLD_CHAR.test(ch)) {
        rawChars.push('"');
        rawIdx.push(start);
      } else if (ch === '。') {
        rawChars.push('.');
        rawIdx.push(start);
      } else if (ch === '、' || ch === '，') {
        rawChars.push(',');
        rawIdx.push(start);
      } else if (DOT_MID_CHAR.test(ch)) {
        rawChars.push('·');
        rawIdx.push(start);
      } else if (DASH_FOLD_CHAR.test(ch)) {
        rawChars.push('-');
        rawIdx.push(start);
      } else if (TILDE_FOLD_CHAR.test(ch)) {
        rawChars.push('~');
        rawIdx.push(start);
      } else if (ch === '【' || ch === '〖' || ch === '〔') {
        rawChars.push('[');
        rawIdx.push(start);
      } else if (ch === '】' || ch === '〗' || ch === '〕') {
        rawChars.push(']');
        rawIdx.push(start);
      } else if (ch === '《' || ch === '〈') {
        rawChars.push('<');
        rawIdx.push(start);
      } else if (ch === '》' || ch === '〉') {
        rawChars.push('>');
        rawIdx.push(start);
      } else {
        const mapped = ORTHO_MAP.get(ch) ?? ch;
        for (let u = 0; u < mapped.length; u++) {
          rawChars.push(mapped[u]);
          rawIdx.push(start);
        }
      }
    }
  }

  // Stage 2: collapse dash runs (-+ -> -) and ellipsis dot runs (.{3,} -> ...), keeping first origIdx.
  const collapsedChars: string[] = [];
  const collapsedIdx: number[] = [];
  for (let i = 0; i < rawChars.length; ) {
    const ch = rawChars[i];
    if (ch === '-') {
      const startIdx = rawIdx[i];
      while (i < rawChars.length && rawChars[i] === '-') i++;
      collapsedChars.push('-');
      collapsedIdx.push(startIdx);
    } else if (ch === '.') {
      const startIdx = rawIdx[i];
      let count = 0;
      while (i + count < rawChars.length && rawChars[i + count] === '.') count++;
      if (count >= 3) {
        collapsedChars.push('.', '.', '.');
        collapsedIdx.push(startIdx, startIdx, startIdx);
      } else {
        for (let k = 0; k < count; k++) {
          collapsedChars.push('.');
          collapsedIdx.push(rawIdx[i + k]);
        }
      }
      i += count;
    } else {
      collapsedChars.push(ch);
      collapsedIdx.push(rawIdx[i]);
      i++;
    }
  }

  // Stage 3: whitespace collapse — drop spaces unless BOTH adjacent non-space chars are [a-z0-9].
  const outChars: string[] = [];
  const outIdx: number[] = [];
  for (let i = 0; i < collapsedChars.length; ) {
    if (collapsedChars[i] === ' ') {
      const spaceIdx = collapsedIdx[i];
      while (i < collapsedChars.length && collapsedChars[i] === ' ') i++;
      const prev = outChars.length > 0 ? outChars[outChars.length - 1] : '';
      const next = i < collapsedChars.length ? collapsedChars[i] : '';
      if (ASCII_ALNUM.test(prev) && ASCII_ALNUM.test(next)) {
        outChars.push(' ');
        outIdx.push(spaceIdx);
      }
    } else {
      outChars.push(collapsedChars[i]);
      outIdx.push(collapsedIdx[i]);
      i++;
    }
  }
  return { folded: outChars.join(''), origIdx: outIdx };
}

/** Surgical quote normalization (NFKC + lowercase + quote/punctuation unification + CJK whitespace collapse +
 *  1-to-1 orthodox Trad/JP Shinjitai -> Simp glyph folding). Preserves punctuation structure and English word boundaries. */
export function foldQuoteText(text: string): string {
  return foldQuoteWithMap(text).folded;
}

const substanceCount = (s: string): number => s.replace(/["\s]/g, '').length;

/** Return the UTF-16 start index where `quote` matches in `text`, or -1 when absent.
 *  Tier 1 checks verbatim (modulo whitespace) and optional ordered ellipsis spans.
 *  Tier 2 falls back to surgical `foldQuoteWithMap` normalization (requiring >= 2 folded non-quote/non-space chars). */
export function quoteIndexInText(quote: string, text: string, opts?: { allowEllipsis?: boolean }): number {
  const allowEllipsis = opts?.allowEllipsis !== false;
  const q = normalizeText(quote).toLowerCase();
  if (q.length < 2) return -1;

  // Tier 1: exact whitespace-normalized fast path with origin-index tracking.
  const t1 = normalizeWithMap(text);
  const direct1 = t1.text.indexOf(q);
  if (direct1 >= 0) return t1.origIdx[direct1] ?? 0;
  if (allowEllipsis) {
    const parts = q.split(/\s*(?:[…⋯]+|\.{3,}|。{3,})\s*/).filter(Boolean);
    if (parts.length >= 2 && parts.every((p) => p.length >= 2)) {
      let at = 0, first = -1, ok = true;
      for (const p of parts) {
        const i = t1.text.indexOf(p, at);
        if (i < 0) { ok = false; break; }
        if (first < 0) first = i;
        at = i + p.length;
      }
      if (ok && first >= 0) return t1.origIdx[first] ?? 0;
    }
  }

  // Tier 2: surgical bilingual/punctuation/orthographic fold fallback.
  const fq = foldQuoteText(quote);
  if (substanceCount(fq) < 2) return -1;
  const t2 = foldQuoteWithMap(text);
  const direct2 = t2.folded.indexOf(fq);
  if (direct2 >= 0) return t2.origIdx[direct2] ?? 0;
  if (allowEllipsis) {
    const parts = fq.split(/\s*\.\.\.\s*/).filter(Boolean);
    if (parts.length >= 2 && parts.every((p) => substanceCount(p) >= 2)) {
      let at = 0, first = -1, ok = true;
      for (const p of parts) {
        const i = t2.folded.indexOf(p, at);
        if (i < 0) { ok = false; break; }
        if (first < 0) first = i;
        at = i + p.length;
      }
      if (ok && first >= 0) return t2.origIdx[first] ?? 0;
    }
  }
  return -1;
}

/** True when `quote` occurs verbatim (modulo whitespace, or via surgical bilingual/orthographic folding) inside `text`,
 *  or is spans of it in order joined by an ellipsis ("A……B", "A...B"). Empty quotes, and short spans, never match. */
export function quoteInText(quote: string, text: string, opts?: { allowEllipsis?: boolean }): boolean {
  return quoteIndexInText(quote, text, opts) >= 0;
}

export function uniq<T>(arr: Iterable<T>): T[] {
  return [...new Set(arr)];
}

/** Error carrying a stable, actionable category. */
export type EngineErrorKind =
  | 'invalid_pack'
  | 'pack_missing'
  | 'pack_outdated'
  | 'unresolved_start_time'
  | 'conflicting_transcript'
  | 'provider_failure'
  | 'invalid_model_json'
  | 'narrative_validation_failure'
  | 'stale_response'
  | 'incompatible_adapter'
  | 'stale_memory'
  | 'persistence_failure'
  | 'capacity'
  | 'cancelled'
  | 'configuration_conflict'
  | 'busy'
  | 'invalid_input';

export class EngineError extends Error {
  kind: EngineErrorKind;
  details?: unknown;
  constructor(kind: EngineErrorKind, message: string, details?: unknown) {
    super(message);
    this.kind = kind;
    this.details = details;
  }
}

/** Scene grouping: the first occurrence of the chain that `id` continues (itself when it continues nothing). */
/** Limits of one scene box: beyond these a "continuation" starts a new box (a box is one stretch of one
 *  activity in one place, not a whole afternoon). */
export const SCENE_BOX = { maxMembers: 4, maxSpanMinutes: 90 };

export type EpistemicMeta = {
  channel?: 'in_person' | 'direct_message' | 'group_channel' | 'public_media';
  channelNote?: string;
  anonymous?: true;
  unverified?: true;
};

/** Compact English metadata label for model context (empty for ordinary face-to-face occurrences). */
export function epistemicContextLabel(o: EpistemicMeta): string {
  const ch = o.channel && o.channel !== 'in_person' ? o.channel : '';
  const note = (o.channelNote || '').trim();
  const parts: string[] = [];
  if (ch || note) parts.push(`${ch || 'in_person'}${note ? ` (${note})` : ''}`);
  if (o.anonymous) parts.push('anonymous');
  if (o.unverified) parts.push('unverified');
  return parts.join(', ');
}

const RECALL_CHANNEL_ZH: Record<string, string> = {
  direct_message: '私聊',
  group_channel: '群聊',
  public_media: '公开媒体',
};

/** Compact bracketed Chinese tag for live-recall excerpts, e.g. "[飞讯私聊]" or "[论坛热帖·匿名·未核实]". */
export function epistemicRecallTag(o: EpistemicMeta): string {
  const parts: string[] = [];
  const note = (o.channelNote || '').trim();
  const ch = o.channel && o.channel !== 'in_person' ? RECALL_CHANNEL_ZH[o.channel] || '' : '';
  if (note) parts.push(note);
  else if (ch) parts.push(ch);
  if (o.anonymous && !parts.some((p) => p.includes('匿名'))) parts.push('匿名');
  if (o.unverified && !parts.some((p) => p.includes('未核实'))) parts.push('未核实');
  return parts.length ? `[${parts.join('·')}]` : '';
}

/** Would adding `next` to the box made of `members` break the box limits? */
export function breaksSceneBox(
  members: { time: { lo: number; hi: number }; locations: string[]; channel?: string; visibility?: { mode: string } }[],
  next: { time: { lo: number; hi: number }; locations: string[]; channel?: string; visibility?: { mode: string } },
): boolean {
  if (!members.length) return false;
  if (members.length >= SCENE_BOX.maxMembers) return true;
  const lo = Math.min(...members.map((m) => m.time.lo), next.time.lo);
  const hi = Math.max(...members.map((m) => m.time.hi), next.time.hi);
  if (hi - lo > SCENE_BOX.maxSpanMinutes) return true;
  const ch0 = members[0].channel || 'in_person';
  const ch1 = next.channel || 'in_person';
  if (ch0 !== ch1) return true;
  const v0 = members[0].visibility?.mode;
  const v1 = next.visibility?.mode;
  if (v0 && v1 && v0 !== v1) return true;
  const places = new Set(members.flatMap((m) => m.locations));
  if (places.size && next.locations.length && !next.locations.some((l) => places.has(l))) return true;
  return false;
}

/** Splits a continues-chain (sorted by time) into boxes that respect the limits. */
export function segmentSceneChain<T extends { time: { lo: number; hi: number }; locations: string[]; channel?: string; visibility?: { mode: string } }>(members: T[]): T[][] {
  const out: T[][] = [];
  for (const m of members) {
    const cur = out[out.length - 1];
    if (!cur || breaksSceneBox(cur, m)) out.push([m]); else cur.push(m);
  }
  return out;
}

export function sceneRoot(occs: Map<string, { continues?: string }>, id: string): string {
  let cur = id;
  const seen = new Set<string>([cur]);
  for (;;) {
    const next = occs.get(cur)?.continues;
    if (!next || seen.has(next) || !occs.has(next)) return cur;
    seen.add(next);
    cur = next;
  }
}
