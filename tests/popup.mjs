// 运行 node tests/popup.mjs。验证弹窗改版后：完整渲染、高度不超出 Chrome 弹窗上限、
// 自动投递模式与方案切换的行为和存储写入保持不变。
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from 'playwright';

const popupUrl = pathToFileURL(fileURLToPath(new URL('../popup/popup.html', import.meta.url))).href;

let browser;
before(async () => { browser = await chromium.launch({ channel: 'chromium' }); });
after(async () => { await browser?.close(); });

const BASE_PROFILES = [{
  id: 'p1',
  name: '前端 · 上海',
  settings: {
    keyword: '前端开发',
    city: '101020100',
    maxActiveRank: 3,
    excludeHunter: true,
    useOutsourceList: true,
    includeWords: '前端，React',
    excludeWords: '实习',
    jdExcludeWords: '驻场',
    minSalaryK: 15,
    maxJobs: 300,
    delayMin: 2200,
    delayMax: 4200
  }
}];

async function openPopup(t, profiles = BASE_PROFILES) {
  const page = await browser.newPage({ viewport: { width: 680, height: 620 } });
  const errors = [];
  page.on('pageerror', (err) => errors.push(err.message));
  t.after(async () => {
    await page.close();
    assert.deepEqual(errors, []);
  });

  await page.addInitScript((seed) => {
    const d = new Date();
    const today = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    const store = {
      zdtd_profiles: seed,
      zdtd_active_profile: seed[0].id,
      zdtd_last_account: { key: 'acc1', name: '巷口的西瓜摊' },
      zdtd_accounts_state: { acc1: { dailyApply: { date: today, count: 12 } } }
    };
    window.__writes = [];
    const stub = window.chrome || {};
    stub.runtime = {
      getManifest: () => ({ version: '0.3.0' }),
      sendMessage: async () => ({ ok: true, hasUpdate: false, currentVersion: '0.2.12' })
    };
    stub.storage = {
      local: {
        get: async () => structuredClone(store),
        set: async (obj) => {
          window.__writes.push(structuredClone(obj));
          Object.assign(store, structuredClone(obj));
        }
      }
    };
    stub.tabs = {
      query: async () => [{ id: 1, url: 'https://www.zhipin.com/web/geek/job' }],
      update: async () => {},
      create: async () => {},
      sendMessage: async () => {}
    };
    window.chrome = stub;
  }, profiles);

  await page.goto(popupUrl);
  await page.waitForFunction(() => document.querySelectorAll('#profileSel option').length > 0);
  return page;
}

test('弹窗完整渲染，高度不超出 Chrome 弹窗上限', async (t) => {
  const page = await openPopup(t);
  const info = await page.evaluate(() => {
    const ids = [
      'verBtn', 'verTag', 'verAction', 'accountName', 'todayBadge', 'dailyProgress', 'resetDaily',
      'icoProfile', 'profileSel', 'icoSearch', 'icoFilter', 'searchIcon', 'keyword', 'city',
      'maxActiveRank', 'workMode', 'matchMode', 'excludeHunter', 'useOutsourceList',
      'excludeContacted', 'hideUnmatched', 'includeWords', 'excludeWords', 'jdExcludeWords',
      'minSalaryK', 'maxJobs', 'delayMin', 'delayMax', 'msg', 'saveStatus', 'saveIcon',
      'saveLabel', 'tip', 'current', 'go', 'goLabel', 'goIcon'
    ];
    return {
      height: document.body.scrollHeight,
      missing: ids.filter((id) => !document.getElementById(id)),
      badge: document.getElementById('todayBadge').textContent,
      active: document.getElementById('profileSel').value,
      count: document.getElementById('includeWords').labels[0].dataset.count
    };
  });
  assert.deepEqual(info.missing, []);
  assert.ok(info.height <= 600, `弹窗高度 ${info.height}px 超过 Chrome 上限 600px`);
  assert.equal(info.badge, '今日投递 12 / 50');
  assert.equal(info.active, 'p1');
  assert.equal(info.count, '2 项');
});

test('切换到自动投递模式：按钮、提示与存储同步', async (t) => {
  const page = await openPopup(t);
  await page.selectOption('#workMode', 'apply');
  await page.waitForFunction(() => document.body.classList.contains('is-apply'));
  await page.waitForFunction(() => window.__writes.some((w) => w.zdtd_settings?.workMode === 'apply'));

  const ui = await page.evaluate(() => ({
    go: document.getElementById('goLabel').textContent,
    current: document.getElementById('current').textContent,
    tip: document.getElementById('tip').textContent
  }));
  assert.equal(ui.go, '搜索并自动投递');
  assert.equal(ui.current, '在当前页自动投递');
  assert.equal(ui.tip, '将自动向符合条件的职位打招呼');
});

test('切换方案会载入对应设置并写回当前方案', async (t) => {
  const page = await openPopup(t, [
    { id: 'p1', name: '前端 · 上海', settings: { keyword: '前端开发', city: '101020100' } },
    { id: 'p2', name: '后端 · 杭州', settings: { keyword: '后端开发', city: '101210100', workMode: 'apply' } }
  ]);
  await page.selectOption('#profileSel', 'p2');
  await page.waitForFunction(() => window.__writes.some((w) => w.zdtd_active_profile === 'p2'));

  const info = await page.evaluate(() => ({
    keyword: document.getElementById('keyword').value,
    city: document.getElementById('city').value,
    apply: document.body.classList.contains('is-apply'),
    title: document.getElementById('profileSel').title
  }));
  assert.equal(info.keyword, '后端开发');
  assert.equal(info.city, '101210100');
  assert.equal(info.apply, true);
  assert.equal(info.title, '后端 · 杭州');
});

test('点击工作城市弹出「请选择城市」分页对话框，支持热门与拼音首字母选城并同步存储', async (t) => {
  const page = await openPopup(t);
  assert.equal(await page.textContent('#cityLabel'), '上海');
  await page.click('#cityBtn');
  const dialog = page.locator('#cityDialog');
  assert.ok(await dialog.isVisible());
  const tabTexts = await dialog.locator('.zd-cp-tab').allTextContents();
  assert.deepEqual(tabTexts, ['热门城市', 'ABCDE', 'FGHJ', 'KLMN', 'PQRST', 'WXYZ']);
  assert.equal(await dialog.locator('.zd-cp-hot .zd-cp-city').count(), 15);

  await dialog.locator('.zd-cp-tab[data-tab-key="ABCDE"]').click();
  await dialog.locator('.zd-cp-city', { hasText: '鞍山' }).click();
  assert.ok(await dialog.isHidden());
  assert.equal(await page.textContent('#cityLabel'), '鞍山');
  assert.equal(await page.evaluate(() => document.getElementById('city').value), '101070300');
  await page.waitForFunction(() => window.__writes.some((w) => w.zdtd_settings?.city === '101070300'));
});
