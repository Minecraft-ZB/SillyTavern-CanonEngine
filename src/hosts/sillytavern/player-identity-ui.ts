import type { CanonEngine } from '../../core';
import { symbol } from './symbol';

type View = NonNullable<ReturnType<CanonEngine['playerIdentityView']>>;
type Candidate = View['candidates'][number];
const esc = (s: string) => s.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;').replaceAll("'", '&#39;');
const pageSize = 12;

/** Match names first, without changing the order of equally good suggestions. */
export function identityPage(view: View, query: string, page: number) {
  const q = query.trim().toLowerCase();
  const rows = view.candidates.filter(row => row.id !== view.playerId &&
    (!q || [row.name, row.description, row.id].some(value => value.toLowerCase().includes(q))));
  rows.sort((a, b) => Number(b.matched) - Number(a.matched));
  const pages = Math.max(1, Math.ceil(rows.length / pageSize));
  const index = Math.max(0, Math.min(page, pages - 1));
  return { rows: rows.slice(index * pageSize, (index + 1) * pageSize), count: rows.length, pages, index };
}

export function identityRecord(row: Candidate, pick?: number) {
  return `<article>
    <div><b>${esc(row.name)}</b>${row.matched ? '<span>名称匹配</span>' : ''}</div>
    <small>参与事件 ${row.events} 条 · 关系对象 ${row.relations} 人</small>
    <p>${esc(row.description || '没有人物简介，请核对人物编号。')}</p>
    ${pick === undefined ? '<small>人物编号　' + esc(row.id) + '</small>' :
      '<button type="button" data-pick="' + pick + '">核对身份</button>'}
  </article>`;
}

/** Only the second, explicit confirmation may change this campaign. */
export function openPlayerIdentity(engine: CanonEngine): void {
  if (document.getElementById('ce-player-identity')) return;
  const dialog = document.createElement('dialog');
  dialog.id = 'ce-player-identity';
  dialog.className = 'canon-status';
  dialog.setAttribute('aria-labelledby', 'pi-title');
  dialog.innerHTML = `<header>${symbol('people')}<b id="pi-title">玩家身份</b>
    <button type="button" aria-label="关闭玩家身份">${symbol('close')}</button></header>
    <main></main><div role="status"></div><footer></footer>`;
  const main = dialog.querySelector('main')!;
  const footer = dialog.querySelector('footer')!;
  const status = dialog.querySelector<HTMLElement>('[role=status]')!;
  const close = dialog.querySelector('button')!;
  close.onclick = () => dialog.close();
  dialog.onclose = () => dialog.remove();
  let saving = false;
  dialog.oncancel = e => { if (saving) e.preventDefault(); };
  const hint = '只在本局生效，保留原始记录。资产仅供查看归属，不转移物品或余额。';
  function screen(message: string) {
    status.textContent = message;
    status.classList.remove('pi-error');
    main.scrollTop = 0;
    footer.replaceChildren();
    dialog.classList.remove('pi-choosing');
  }
  function action(label: string, onClick: () => void, primary = false) {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = label;
    b.classList.toggle('pi-primary', primary);
    b.onclick = onClick;
    footer.append(b);
    return b;
  }

  function show(message = '') {
    screen(message);
    const campaign = engine.campaign();
    const initial = campaign && engine.playerIdentityView();
    if (!campaign || !initial) {
      main.textContent = !campaign ? '请先在当前聊天启用世界织机。' :
        '本局还没有可用的玩家身份。请先检查酒馆的用户角色，再等本局完成玩家建档。';
      return;
    }
    const expected = campaign, view = initial;
    // A replay may update the very same campaign object while this dialog is open.
    const signature = () => JSON.stringify([expected.revision, expected.transcriptFingerprint, expected.playerIdentity, expected.packHash, engine.host?.integrity?.(), engine.epoch]);
    const opened = signature();
    const title = '<h3>本局玩家 · ' + esc(view.playerName) + '</h3>';
    const linked = view.sourceId;
    const source = linked && view.candidates.find(row => row.id === linked);
    const current = source ? identityRecord(source) : '<p>未找到原人物，已关联编号为 ' + esc(linked || '') + '。</p>';

    function review(row: Candidate | null) {
      screen('');
      main.innerHTML = title + (row ? identityRecord(row) : current) +
        '<p>' + (row ? '确认后，这名人物的事件与关系会归到本局玩家名下。同名人物也可能是不同的人，请先核对。随时可以解除关联。' :
          '解除后，两个人物的事件与关系会再次分开显示。') + '</p><p class="pi-note">' + hint + '</p>';
      const back = action('返回', () => {
        render();
        (row ? main.querySelector('input') : footer.querySelector('button'))?.focus();
      });
      const save = action(row ? '确认是同一人' : '确认解除关联', async () => {
        if (saving) return;
        saving = true;
        close.disabled = back.disabled = save.disabled = true;
        status.classList.remove('pi-error');
        status.textContent = '正在保存…';
        try {
          const now = engine.playerIdentityView();
          if (engine.campaign() !== expected || signature() !== opened || now?.playerId !== view.playerId ||
              now?.sourceId !== linked || (row && !now?.candidates.some(c => c.id === row.id))) {
            throw Error('当前聊天或人物记录已变化，请关闭后重新核对。');
          }
          await engine.setPlayerIdentity(row?.id ?? null, expected);
          if (engine.campaign() !== expected) { dialog.close(); return; }
          show(row ? '已关联。现在按同一位玩家查看本局记录。' : '已解除关联。两份原始记录均已保留。');
        } catch (e) {
          status.classList.add('pi-error');
          status.textContent = e instanceof Error ? e.message : String(e);
        } finally {
          saving = false;
          close.disabled = back.disabled = save.disabled = false;
          if (dialog.open) (back.isConnected ? back : close).focus();
        }
      }, true);
      back.focus();
    }

    let query = '', page = 0;
    function render() {
      screen(message);
      if (linked) {
        main.innerHTML = title + '<p>已关联下方人物。一次只能关联一人，换人前请先解除。</p>' + current +
          '<p class="pi-note">' + hint + '</p>';
        action('解除关联', () => review(null));
        return;
      }
      dialog.classList.add('pi-choosing');
      main.innerHTML = title + '<p>旧记录里哪个人物是你？名称匹配的排在前面。核对后才能关联，找不到可以直接关闭。</p>' +
        '<input type="search" aria-label="搜索人物" placeholder="搜索名字、人物简介或编号"><section></section>';
      const search = main.querySelector('input')!;
      const list = main.querySelector('section')!;
      search.value = query;
      function results() {
        const result = identityPage(view, query, page);
        page = result.index;
        list.innerHTML = result.rows.map(identityRecord).join('') ||
          (query.trim() ? '<p>没找到匹配的人物，请试试其他名字。</p>' : '<p>本局暂时没有其他可关联的人物。</p>');
        for (const b of list.querySelectorAll<HTMLButtonElement>('[data-pick]')) {
          b.onclick = () => review(result.rows[Number(b.dataset.pick)]);
        }
        footer.replaceChildren();
        if (result.pages > 1) {
          const move = (step: number) => {
            page += step;
            results();
            list.querySelector('button')?.focus();
          };
          action('上一页', () => move(-1)).disabled = !page;
          const count = document.createElement('small');
          count.textContent = (page + 1) + ' / ' + result.pages + ' 页 · ' + result.count + ' 人';
          footer.append(count);
          action('下一页', () => move(1)).disabled = page + 1 === result.pages;
        }
        main.scrollTop = 0;
      }
      search.oninput = () => { query = search.value; page = 0; results(); };
      results();
    }
    render();
  }

  show();
  document.body.append(dialog);
  dialog.showModal();
}
