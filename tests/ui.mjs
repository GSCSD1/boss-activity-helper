// 运行 node tests/ui.mjs。只挂载工作台，不加载后台服务或访问真实职位网站。
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const local = (file) => fileURLToPath(new URL('../' + file, import.meta.url));
let browser;
before(async () => { browser = await chromium.launch({ channel: 'chromium' }); });
after(async () => { await browser?.close(); });

async function mount(t) {
  const page = await browser.newPage({ viewport: { width: 1360, height: 860 }, offline: true });
  const errors = [];
  page.on('pageerror', (err) => errors.push(err.message));
  t.after(async () => {
    await page.close();
    assert.deepEqual(errors, []);
  });
  page.setDefaultTimeout(4000);
  await page.route('**/*', (route) => {
    const path = new URL(route.request().url()).pathname;
    return /^\/assets\/[\w.-]+\.(png|svg)$/.test(path)
      ? route.fulfill({ path: local(path.slice(1)) }) : route.abort();
  });
  await page.setContent(`
    <!doctype html><html lang="zh-CN"><head><base href="https://ui.invalid/">
    <style>
      body { margin: 0; padding-top: 132px; min-height: 3000px }
      .job-search-wrapper { position: fixed; inset: 0 0 auto; height: 96px; z-index: 100; background: #123 }
    </style></head><body>
    <div class="job-search-wrapper"></div><div class="job-list-box">原生职位列表</div>
    </body></html>`);
  await page.addStyleTag({ path: local('src/content.css') });
  for (const script of ['common', 'filters', 'ui']) {
    await page.addScriptTag({ path: local('src/' + script + '.js') });
  }
  await page.evaluate(() => {
    window.searchCount = 0;
    const ui = ZDUI.createPanelUI({
      onSearch() { window.searchCount++; },
      onSettingsChange() {}
    });
    window.ui = ui;
    const settings = ZD.DEFAULT_PROFILE_SETTINGS;
    ui.renderProfiles([{ id: 'default', name: '默认方案' }], 'default');
    ui.applySettings(settings, false);
    ui.setCollapsed(false, false);
    ui.renderRunButton(false, settings.workMode);
    ui.renderStats({
      total: 11, pass: 7, fail: 4, processed: 11, appliedToday: 0, dailyLimit: settings.dailyApplyLimit,
      completed: true, rulePills: ZD.summarizeActiveRules(settings)
    });
    const jobs = Array.from({ length: 7 }, (_, i) => ({
      id: String(i), name: '高级前端开发工程师', company: '示例科技', city: '杭州', salary: '20-30K',
      degree: '本科', exp: '3-5年', bossName: '招聘负责人', activeRank: 1, activeText: '刚刚活跃'
    }));
    ui.renderResults(jobs, (job) => '/job_detail/' + job.id + '.html');
  });
  return page;
}

async function scrollToY(page, y) {
  await page.evaluate(async (top) => {
    window.scrollTo(0, top);
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  }, y);
}

const listTop = (page) => page.locator('.job-list-box').evaluate((el) => el.getBoundingClientRect().top + scrollY);

test('在吸顶边界上下移动 1px 时不会反复切换布局', async (t) => {
  const page = await mount(t);
  const panel = page.locator('#zdtd-panel');
  const initial = await panel.boundingBox();
  await scrollToY(page, 900);
  const docked = await panel.boundingBox();
  assert.equal(await panel.evaluate((el) => getComputedStyle(el).position), 'fixed');
  // 展开态工作台直接贴齐视口最顶部 (y=0) 定住，同时隐藏宿主冗余顶栏。
  assert.ok(docked.y >= 0 && docked.y <= 12 && docked.height < 240, JSON.stringify(docked));
  await scrollToY(page, 0);
  const edge = Math.ceil(initial.y - docked.y);
  const states = [];
  for (const y of [edge - 1, edge, edge - 1, edge, edge - 1]) {
    await scrollToY(page, y);
    states.push(await panel.evaluate((el) => el.classList.contains('zd-stuck')));
  }
  const flips = states.filter((value, i) => i && value !== states[i - 1]).length;
  assert.ok(flips <= 1, `滚动边界 ${edge}px，多次切换吸顶状态 ${states}`);
});

test('展开职位后滚动往返，保留搜索焦点、选区和原生列表位置', async (t) => {
  const page = await mount(t);
  await page.locator('.zd-toggle-results').click();
  const wrap = page.locator('.zd-results-wrap');
  await wrap.evaluate((el) => Promise.all(el.getAnimations()
    .filter((a) => a.effect.getTiming().iterations !== Infinity).map((a) => a.finished)));
  const search = page.locator('.zd-res-search');
  await search.fill('前端开发');
  await search.evaluate((el) => el.setSelectionRange(1, 3));
  const top = await listTop(page);
  // 原布局滚到 40px 时强制收起结果，回退 1px 后原生列表向上跳动约 460px。
  for (const y of [39, 40, 39, 40, 900, 0]) {
    await scrollToY(page, y);
    assert.ok(Math.abs(await listTop(page) - top) <= 1, `滚到 ${y}px 时列表跳动`);
    assert.equal(await wrap.evaluate((el) => el.classList.contains('is-collapsed')), false);
    assert.deepEqual(await search.evaluate((el) => [
      document.activeElement === el, el.value, el.selectionStart, el.selectionEnd
    ]), [true, '前端开发', 1, 3]);
  }
  assert.ok(await search.isVisible());
});

test('滚动后可以点击切换规则页，返回顶部和概览时恢复原位置', async (t) => {
  const page = await mount(t);
  const top = await listTop(page);
  await scrollToY(page, 900);
  await page.locator('.zd-tab[data-tab="filters"]').click();
  await page.locator('.zd-inc').click();
  await scrollToY(page, 0);
  await page.locator('.zd-tab[data-tab="dashboard"]').click();
  assert.ok(await page.locator('.zd-kw').isVisible());
  assert.ok(Math.abs(await listTop(page) - top) <= 1);
});

test('中文输入法选词和长按回车不触发搜索，正常回车只搜索一次', async (t) => {
  const page = await mount(t);
  const keyword = page.locator('.zd-kw');
  await keyword.fill('前端');
  await keyword.dispatchEvent('keydown', { key: 'Enter', isComposing: true });
  await keyword.dispatchEvent('keydown', { key: 'Enter', repeat: true });
  assert.equal(await page.evaluate(() => window.searchCount), 0);
  await keyword.press('Enter');
  assert.equal(await page.evaluate(() => window.searchCount), 1);
});

test('各宽度下的工作台、标签页和展开结果无横向溢出', async (t) => {
  const page = await mount(t);
  await page.locator('.zd-toggle-results').click();
  const overflow = [];
  for (const width of [320, 390, 760, 900, 992, 1040, 1360]) {
    await page.setViewportSize({ width, height: 860 });
    for (const tab of ['dashboard', 'filters', 'ai', 'logs']) {
      const errors = await page.evaluate((name) => {
        window.ui.switchTab(name);
        const boxes = document.querySelectorAll(
          'html, #zdtd-panel, .zd-head, .zd-body, .zd-pane.active, .zd-group, .zd-results-wrap, .zd-item'
        );
        return [...boxes].filter((el) => el.clientWidth && el.scrollWidth > el.clientWidth + 1)
          .map((el) => `${el.id || el.className || el.tagName} 超出 ${el.scrollWidth - el.clientWidth}px`);
      }, tab);
      if (errors.length) overflow.push([width, tab, ...new Set(errors)]);
    }
  }
  assert.deepEqual(overflow, []);
});

test('快捷规则定位、多行词条计数、清空和活跃度同步', async (t) => {
  const page = await mount(t);
  await page.locator('.zd-rpill[data-target="exc"]').click();
  const input = page.locator('.zd-exc');
  assert.ok(await input.evaluate((el) => el === document.activeElement));
  await input.fill('实习\nReact Native，兼职');
  assert.equal(await page.locator('[data-meta-for=".zd-exc"]').textContent(), '3 项');
  await page.getByRole('button', { name: '清空职位名排除' }).click();
  assert.equal(await input.inputValue(), '');
  assert.ok(await input.evaluate((el) => el === document.activeElement));
  await page.locator('.zd-tier[data-rank="8"]').click();
  assert.equal(await page.locator('.zd-tier.in-range').count(), 9);
  assert.equal(await page.locator('.zd-active-quick').inputValue(), '8');
  await page.locator('.zd-tab.active').press('ArrowLeft');
  assert.equal(await page.locator('.zd-tab.active').getAttribute('data-tab'), 'dashboard');
  await page.selectOption('.zd-active-quick', '0');
  assert.equal(await page.locator('.zd-tier.is-active').getAttribute('data-rank'), '0');
});

test('方案对话框隔离焦点，拒绝空白名称，取消时返回触发按钮', async (t) => {
  const page = await mount(t);
  await page.locator('.zd-prof-add').click();
  assert.ok(await page.locator('.zd-prof-name').evaluate((el) => el === document.activeElement));
  await page.fill('.zd-prof-name', '   ');
  assert.ok(await page.locator('.zd-prof-submit').isDisabled());
  await page.keyboard.press('Escape');
  assert.ok(await page.locator('.zd-profile-dialog').isHidden());
  assert.ok(await page.locator('.zd-prof-add').evaluate((el) => el === document.activeElement));
});

test('阅读历史日志时新增消息保留行节点和滚动位置', async (t) => {
  const page = await mount(t);
  await page.evaluate(() => {
    ui.switchTab('logs');
    window.messages = Array.from({ length: 60 }, (_, index) => ({
      time: '08:00:00', level: 'pass', tag: '通过', msg: '测试消息 ' + index
    }));
    ui.renderLogs(messages);
    document.querySelector('.zd-logs').scrollTop = 500;
    window.oldRow = document.querySelectorAll('.zd-log-row')[16];
  });
  const top = await page.evaluate(() => oldRow.getBoundingClientRect().top);
  await page.evaluate(async () => {
    messages.unshift({ time: '08:00:01', level: 'pass', tag: '通过', msg: '新消息' });
    ui.renderLogs(messages);
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  });
  assert.ok(await page.evaluate(() => oldRow.isConnected));
  assert.ok(Math.abs(await page.evaluate(() => oldRow.getBoundingClientRect().top) - top) < 1);
});

test('同一职位补全信息后更新卡片，投递反馈不滞留在发送中', async (t) => {
  const page = await mount(t);
  await page.evaluate(() => {
    ui.setResultsExpanded(true);
    const job = { id: '0', name: '前端架构师', company: '云上科技', salary: '25-35K' };
    ui.renderResults([job], () => '#');
    ui.setCardApplying('0', true);
    ui.renderResults([{ ...job, applied: true }], () => '#');
    ui.setCardApplying('0', false);
  });
  assert.equal(await page.textContent('.zd-name'), '前端架构师');
  assert.equal(await page.textContent('.zd-co-name'), '云上科技');
  assert.equal(await page.textContent('.zd-sal2'), '25-35K');
  assert.equal(await page.textContent('.zd-apply-lbl'), '已打招呼');
  assert.ok(await page.locator('.zd-mini-apply').isDisabled());
});

test('工作台点击城市按钮打开「请选择城市」对话框，切换分组选城并归还焦点', async (t) => {
  const page = await mount(t);
  assert.equal(await page.textContent('.zd-city-lbl'), '北京');
  await page.locator('.zd-city-btn').click();
  const dialog = page.locator('.zd-city-dialog');
  assert.ok(await dialog.isVisible());
  assert.deepEqual(
    await dialog.locator('.zd-cp-tab').allTextContents(),
    ['热门城市', 'ABCDE', 'FGHJ', 'KLMN', 'PQRST', 'WXYZ']
  );

  await dialog.locator('.zd-cp-tab[data-tab-key="WXYZ"]').click();
  await dialog.locator('.zd-cp-city', { hasText: '珠海' }).click();
  assert.ok(await dialog.isHidden());
  assert.equal(await page.textContent('.zd-city-lbl'), '珠海');
  assert.equal(await page.evaluate(() => window.ui.readSettings().city), '101280700');
  assert.ok(await page.locator('.zd-city-btn').evaluate((el) => el === document.activeElement));

  // 再次打开时自动定位到已选城市所在的 WXYZ 分组，点击右上角 × 可关闭
  await page.locator('.zd-city-btn').click();
  assert.equal(await dialog.locator('.zd-cp-tab.active').getAttribute('data-tab-key'), 'WXYZ');
  await dialog.locator('.zd-cp-close').click();
  assert.ok(await dialog.isHidden());
});
