// 端到端测试 v0.2：用真实 Chromium 加载完整扩展（含 Service Worker），
// 模拟 www.zhipin.com + 本地 OpenAI 兼容 AI 服务，走遍所有功能：
// 多方案管理 / 模糊-精确-正则 / 活跃度+JD+外包库+去重 / AI连接测试+匹配打分+招呼语 / 自动投递+每日上限+聊天页填入 / 日志统计 / 风控暂停。
// 运行：cd tests; node e2e.mjs
import { chromium } from 'playwright';
import http from 'http';
import path from 'path';
import fs from 'fs';
import os from 'os';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const EXT = path.resolve(__dirname, '..');
const HEADED = process.argv.includes('--headed');

// ------------------------------------------------------------ 本地模拟 OpenAI 兼容服务
const aiHits = [];
const aiServer = http.createServer((req, res) => {
  let body = '';
  req.on('data', (c) => { body += c; });
  req.on('end', () => {
    const data = JSON.parse(body || '{}');
    const prompt = (data.messages && data.messages[0] && data.messages[0].content) || '';
    aiHits.push({ url: req.url, model: data.model, prompt: prompt.slice(0, 80) });
    let content = 'OK';
    if (prompt.includes('匹配评估') || prompt.includes('score')) {
      // 给 "前端开发工程师2" 打低分 55，其他打高分 88
      const low = prompt.includes('前端开发工程师2 ');
      content = low
        ? '<think>分析中</think>{"score": 55, "reason": "业务方向偏离"}'
        : '<think>匹配度高</think>{"score": 88, "reason": "Vue3与性能经验高度契合"}';
    } else if (prompt.includes('打招呼语')) {
      content = '<think>拟稿</think>"您好，我有5年前端Vue3和性能优化经验，看到贵司岗位非常契合，方便发一份简历进一步聊聊吗？"';
    }
    res.writeHead(200, { 'Content-Type': 'application/json;charset=utf-8' });
    res.end(JSON.stringify({
      id: 'chatcmpl-mock',
      choices: [{ index: 0, message: { role: 'assistant', content } }]
    }));
  });
});
await new Promise((r) => aiServer.listen(0, '127.0.0.1', r));
const AI_BASE = `http://127.0.0.1:${aiServer.address().port}/v1`;

// ------------------------------------------------------------ 模拟 BOSS 数据
const JOBS = [
  // j1: 在线, 正常大厂, Vue3双休 -> 通过
  { id: 'j1', name: '高级前端工程师', salary: '20-30K', company: '极客云科技', scale: '100-499人', exp: '3-5年', degree: '本科', online: true, active: '在线', via: 0, jd: '负责 Vue3 中台前端研发，双休不加班。' },
  // j2: 刚刚活跃, 正常 -> 通过筛选，但 AI 匹配阶段会被打 55 分筛除
  { id: 'j2', name: '前端开发工程师2', salary: '18-26K', company: '星海数据', scale: '100-499人', exp: '3-5年', degree: '本科', online: false, active: '刚刚活跃', via: 0, jd: 'Vue3 与 React 项目研发，团队氛围好。' },
  // j3: 今日活跃, 正常, 同公司「极客云科技」-> 开启同公司去重时被去重，否则通过
  { id: 'j3', name: '资深前端开发', salary: '22-35K', company: '极客云科技', scale: '100-499人', exp: '3-5年', degree: '本科', online: false, active: '今日活跃', via: 1, jd: 'TypeScript + Vue3 架构设计，弹性工作。' },
  // j4: 3日内活跃, 正常 -> 通过 (card.json)
  { id: 'j4', name: '前端架构师', salary: '25-40K', company: '蓝鲸智能', scale: '500-999人', exp: '5-10年', degree: '本科', online: false, active: '3日内活跃', via: 1, jd: '主导大型 React 与 TypeScript 架构升级。' },
  // j5: 本月活跃 -> 活跃度不符
  { id: 'j5', name: '前端开发工程师5', salary: '18-25K', company: '远航科技', scale: '100-499人', exp: '3-5年', degree: '本科', online: false, active: '本月活跃', via: 0, jd: 'Vue3 前端研发。' },
  // j6: 中软国际 -> 内置外包库命中
  { id: 'j6', name: '前端开发工程师6', salary: '18-25K', company: '中软国际科技服务', scale: '10000人以上', exp: '3-5年', degree: '本科', online: true, active: '在线', via: 0, jd: 'Vue3 开发。' },
  // j7: JD 含驻场 -> JD外包扫描命中
  { id: 'j7', name: '前端开发工程师7', salary: '18-25K', company: '普通科技公司', scale: '100-499人', exp: '3-5年', degree: '本科', online: false, active: '今日活跃', via: 0, jd: '熟练使用 Vue3，需要驻场客户现场开发。' },
  // j8: JD 含排除词「大小周」-> JD排除词命中
  { id: 'j8', name: '前端开发工程师8', salary: '20-28K', company: '快跑互联', scale: '100-499人', exp: '3-5年', degree: '本科', online: false, active: '今日活跃', via: 0, jd: 'React 开发，能接受大小周和偶尔加班。' },
  // j9: 已沟通 -> 排除已沟通命中
  { id: 'j9', name: '前端开发工程师9', salary: '20-28K', company: '晨曦网络', scale: '100-499人', exp: '3-5年', degree: '本科', online: true, active: '在线', via: 0, contacted: true, jd: 'Vue3 研发。' },
  // j10: 职位含排除词「实习」-> 职位排除词命中
  { id: 'j10', name: '前端开发实习生', salary: '4-6K', company: '新芽科技', scale: '20-99人', exp: '在校/应届', degree: '本科', online: true, active: '在线', via: 0, jd: '实习岗位。' },
  // j11: 猎头代招 -> 猎头/代招命中
  { id: 'j11', name: '高级前端专家', salary: '30-45K', company: '某知名互联网', scale: '1000-9999人', exp: '5-10年', degree: '本科', online: true, active: '在线', via: 0, proxyJob: 1, jd: '代招岗位。' }
];
const SEC_JOBS = [
  { id: 'sj1', name: '高级前端', salary: '20-30K', company: '风控测试公司', scale: '100-499人', exp: '3-5年', degree: '本科', online: false, active: '今日活跃', via: 0, jd: 'Vue3' }
];
const byId = new Map([...JOBS, ...SEC_JOBS].map((j) => [j.id, j]));

const hits = { detail: [], card: [], html: [], apply: [], tokens: [], applyBodies: [] };
let securityMode = false;

const PAGE_HTML = (prefix) => `<!doctype html><html><head><meta charset="utf-8"><title>BOSS模拟</title>
<style>body{margin:0;font-family:sans-serif} li.job-card-box{height:90px;border:1px solid #ddd;margin:8px;padding:8px;list-style:none}</style>
</head><body><h2>模拟职位列表</h2><ul class="job-list-box" id="list"></ul>
<script>
const url = '/wapi/zpgeek/search/joblist.json?prefix=${prefix}&page=1';
fetch(url, { headers: { zp_token: 'mock_zp_tok_123' } }).then(r => r.json()).then(d => {
  const ul = document.getElementById('list');
  d.zpData.jobList.forEach(j => {
    const li = document.createElement('li');
    li.className = 'job-card-box';
    li.innerHTML = '<a class="job-name" href="/job_detail/' + j.encryptJobId + '.html?lid=' + j.lid + '&securityId=' + j.securityId + '">' + j.jobName + '</a>'
      + ' <span class="job-salary">' + j.salaryDesc + '</span> <span class="company-name">' + j.brandName + '</span>';
    ul.appendChild(li);
  });
});
</script></body></html>`;

const CHAT_HTML = `<!doctype html><html><head><meta charset="utf-8"><title>BOSS沟通模拟</title></head><body>
<h3>模拟聊天窗口</h3>
<div id="chat-input" contenteditable="true" style="border:1px solid #ccc;min-height:60px;padding:8px"></div>
<button class="btn-send" onclick="window.__sentText = document.getElementById('chat-input').textContent">发送</button>
</body></html>`;

function json(route, obj) {
  return route.fulfill({ status: 200, contentType: 'application/json;charset=utf-8', body: JSON.stringify(obj) });
}

async function handleBoss(route) {
  const url = new URL(route.request().url());
  const p = url.pathname;
  if (p === '/mock-assets/co.svg') {
    return route.fulfill({
      status: 200,
      contentType: 'image/svg+xml',
      body: '<svg xmlns="http://www.w3.org/2000/svg" width="80" height="80" viewBox="0 0 80 80"><rect width="80" height="80" rx="18" fill="#0f172a"/><path d="M22 46L40 24l18 22-18 14-18-14z" fill="#14b8a6"/></svg>'
    });
  }
  if (p === '/mock-assets/hr.svg') {
    return route.fulfill({
      status: 200,
      contentType: 'image/svg+xml',
      body: '<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64" viewBox="0 0 64 64"><circle cx="32" cy="32" r="32" fill="#e2e8f0"/><circle cx="32" cy="25" r="11" fill="#64748b"/><path d="M14 55c3-10 10-15 18-15s15 5 18 15" fill="#64748b"/></svg>'
    });
  }
  if (p.startsWith('/web/geek/chat')) {
    return route.fulfill({ status: 200, contentType: 'text/html;charset=utf-8', body: CHAT_HTML });
  }
  if (p.startsWith('/web/geek/job')) {
    const prefix = url.searchParams.get('prefix') || 'main';
    return route.fulfill({ status: 200, contentType: 'text/html;charset=utf-8', body: PAGE_HTML(prefix) });
  }
  if (p === '/wapi/zpgeek/search/joblist.json') {
    const scrollTest = url.searchParams.get('prefix') === 'scroll';
    const secondPage = scrollTest && url.searchParams.get('page') === '2';
    const list = (url.searchParams.get('prefix') === 'sec' || secondPage ? SEC_JOBS : JOBS).map((j) => ({
      encryptJobId: j.id,
      securityId: 'sec_' + j.id,
      lid: 'lid_' + j.id,
      jobName: j.name,
      salaryDesc: j.salary,
      brandName: j.company,
      cityName: '北京', areaDistrict: '海淀区',
      jobExperience: j.exp, jobDegree: j.degree,
      bossName: 'HR_' + j.id, bossTitle: '招聘经理',
      brandScaleName: j.scale, brandIndustry: '互联网',
      bossOnline: !!j.online,
      proxyJob: j.proxyJob || 0,
      contact: !!j.contacted,
      encryptBossId: 'boss_' + j.id,
      brandLogo: j.id === 'j1' ? 'https://www.zhipin.com/mock-assets/co.svg' : '',
      bossAvatar: j.id === 'j1' ? 'https://www.zhipin.com/mock-assets/hr.svg' : ''
    }));
    return json(route, { code: 0, message: 'Success', zpData: { hasMore: scrollTest && !secondPage, jobList: list } });
  }
  if (p === '/wapi/zpgeek/job/detail.json') {
    const sec = url.searchParams.get('securityId') || '';
    const j = byId.get(sec.replace(/^sec_/, ''));
    hits.detail.push(j && j.id);
    if (securityMode) return json(route, { code: 37, message: '您的访问行为异常' });
    if (!j || j.via !== 0) return json(route, { code: 1, message: 'fallback' });
    return json(route, {
      code: 0,
      zpData: {
        bossInfo: { bossOnline: !!j.online, activeTimeDesc: j.online ? '' : j.active },
        jobInfo: { encryptId: j.id, postDescription: j.jd, contact: !!j.contacted }
      }
    });
  }
  if (p === '/wapi/zpgeek/job/card.json') {
    const sec = url.searchParams.get('securityId') || '';
    const j = byId.get(sec.replace(/^sec_/, ''));
    hits.card.push(j && j.id);
    hits.tokens.push(route.request().headers()['zp_token'] || '');
    if (securityMode) return json(route, { code: 37, message: '您的访问行为异常' });
    if (!j || j.via !== 1) return json(route, { code: 1, message: 'fallback' });
    return json(route, { code: 0, zpData: { jobCard: { online: !!j.online, activeTimeDesc: j.active, postDescription: j.jd } } });
  }
  if (p === '/wapi/zpgeek/friend/add.json') {
    const id = url.searchParams.get('jobId');
    hits.apply.push(id);
    hits.applyBodies.push({ method: route.request().method(), body: route.request().postData() || '', token: route.request().headers()['zp_token'] || '' });
    return json(route, { code: 0, message: 'Success', zpData: { showGreeting: true } });
  }
  const m = p.match(/^\/job_detail\/([^.]+)\.html$/);
  if (m) {
    const j = byId.get(m[1]);
    hits.html.push(m[1]);
    return route.fulfill({
      status: 200,
      contentType: 'text/html;charset=utf-8',
      body: `<!doctype html><html><head><title>${j ? j.name : ''}</title></head><body>
        <span class="boss-active-time">${j ? j.active : ''}</span>
        <div class="job-sec-text">${j ? j.jd : ''}</div></body></html>`
    });
  }
  return route.fulfill({ status: 404, body: '' });
}

let failed = 0;
function check(cond, msg) {
  if (cond) console.log('  ✔ ' + msg);
  else { failed++; console.log('  ✘ ' + msg); }
}

const SCRATCH = process.env.E2E_SCREENSHOT_DIR || path.join(os.tmpdir(), 'zdtd-e2e-screenshots');
fs.mkdirSync(SCRATCH, { recursive: true });
const userDir = fs.mkdtempSync(path.join(os.tmpdir(), 'zdtd-e2e-v2-'));
const ctx = await chromium.launchPersistentContext(userDir, {
  channel: 'chromium',
  headless: !HEADED,
  viewport: { width: 1360, height: 860 },
  proxy: { server: 'http://127.0.0.1:9', bypass: '127.0.0.1,localhost' },
  args: [`--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`]
});
const consoleErrors = [];
ctx.on('page', (pg) => pg.on('pageerror', (e) => consoleErrors.push(String(e))));
await ctx.route('https://www.zhipin.com/**', handleBoss);

try {
  // [1] 插件加载与 Service Worker
  const ext = await ctx.newPage();
  await ext.goto('chrome://extensions');
  const infos = await ext.evaluate(() => new Promise((r) => chrome.developerPrivate.getExtensionsInfo(r)));
  const me = infos.find((x) => x.name.includes('活跃度'));
  console.log('\n[1] 加载插件 v0.2');
  check(!!me, `插件已加载 id=${me && me.id} version=${me && me.version}`);
  check(me && (!me.runtimeErrors || me.runtimeErrors.length === 0) && (!me.manifestErrors || me.manifestErrors.length === 0), 'manifest 与运行时无错误');

  // [2] Popup 配置与打开页面
  console.log('\n[2] Popup 设置与跳转');
  const popup = await ctx.newPage();
  await popup.setViewportSize({ width: 680, height: 520 });
  await popup.goto(`chrome-extension://${me.id}/popup/popup.html`);
  check(await popup.locator('#profileSel option').count() === 1, '默认方案已加载');
  const popBox = await popup.locator('main.grid').boundingBox();
  check(popBox && popBox.width > 560, `Popup 为横向双卡布局 (width=${popBox && Math.round(popBox.width)})`);
  check(await popup.inputValue('#excludeWords') === '实习', '默认职位排除词为「实习」');
  check(await popup.inputValue('#minSalaryK') === '8' && await popup.inputValue('#maxJobs') === '300', '默认薪资上限 ≥8K 且本轮最多检查 300');
  await popup.fill('#keyword', '前端');
  await popup.selectOption('#maxActiveRank', '3');
  await popup.check('#excludeHunter');
  await popup.check('#useOutsourceList');
  await popup.fill('#excludeWords', '实习');
  await popup.fill('#jdExcludeWords', '大小周');
  await popup.fill('#delayMin', '300');
  await popup.fill('#delayMax', '300');
  await popup.screenshot({ path: `${SCRATCH}/v3-popup.png` });
  const [page] = await Promise.all([ctx.waitForEvent('page'), popup.click('#go')]);
  await page.waitForLoadState('domcontentloaded').catch(() => {});
  await page.goto('https://www.zhipin.com/web/geek/jobs?query=%E5%89%8D%E7%AB%AF&city=101010100');
  await page.waitForSelector('#zdtd-panel', { timeout: 10000 });
  const panelBox = await page.locator('#zdtd-panel').boundingBox();
  const panelPos = await page.locator('#zdtd-panel').evaluate((el) => getComputedStyle(el).position);
  check(panelBox && panelBox.width > 950 && panelPos === 'relative' && panelBox.height < 230,
    `方案 A 内嵌紧凑工具条注入成功 (pos=${panelPos}, w=${panelBox && Math.round(panelBox.width)}, h=${panelBox && Math.round(panelBox.height)})`);
  const brandImgOk = await page.locator('#zdtd-panel .zd-brand-img').evaluate((img) => img.complete && img.naturalWidth > 0);
  check(brandImgOk, '品牌图标真实素材加载成功');
  // 验证插件加载后自动弹出防风控提示弹窗，勾选今日不再自动弹出后关闭
  await page.waitForSelector('#zdtd-panel .zd-safety-dialog[open]', { timeout: 3000 });
  check(true, '插件加载后自动弹出防风控提示弹窗');
  await page.screenshot({ path: `${SCRATCH}/v3-safety.png` });
  await page.check('#zdtd-panel .zd-safety-mute-cb');
  await page.click('#zdtd-panel .zd-safety-ok');
  await page.waitForFunction(() => !document.querySelector('#zdtd-panel .zd-safety-dialog')?.open, null, { timeout: 3000 });

  // 验证「搜索」按钮文案为纯搜索，且从 Popup 点击「搜索」跳转后不会自动触发筛选/投递
  check((await page.textContent('#zdtd-panel .zd-search span')).trim() === '搜索', '工作台搜索按钮仅显示「搜索」');
  await page.waitForTimeout(800);
  check(hits.card.length === 0 && hits.detail.length === 0 && hits.apply.length === 0, '点击「搜索」跳转后不会自动发起筛选或投递请求');

  // [3] 手动开始筛选：验证活跃度 + 外包库 + JD外包扫描 + JD排除词 + 已沟通 + 猎头
  console.log('\n[3] 完整筛选流水线（活跃度 + JD + 外包库 + 已沟通）');
  await page.click('#zdtd-panel .zd-tab[data-tab="filters"]');
  await page.check('#zdtd-panel .zd-jd-outsource', { force: true });
  await page.dispatchEvent('#zdtd-panel .zd-jd-outsource', 'change');
  await page.click('#zdtd-panel .zd-tab[data-tab="dashboard"]');
  await page.click('#zdtd-panel .zd-start');
  await page.waitForFunction(() => /完成/.test(document.querySelector('#zdtd-panel .zd-status')?.textContent || '') &&
    document.querySelector('#zdtd-panel .zd-st-pass')?.textContent === '4', null, { timeout: 30000 });
  const passIds = await page.$$eval('#zdtd-panel .zd-item .zd-name', (els) =>
    els.map((a) => a.getAttribute('href').match(/job_detail\/([^.]+)\.html/)[1]).sort());
  // 期望通过：j1(在线), j2(刚刚活跃), j3(今日活跃), j4(3日内活跃)
  check(JSON.stringify(passIds) === JSON.stringify(['j1', 'j2', 'j3', 'j4']), `通过职位精确匹配：期望 4 个，实际 ${passIds.join(',')}`);
  check(await page.textContent('#zdtd-panel .zd-st-total') === '11', '统计卡：已采集 11');
  check(await page.textContent('#zdtd-panel .zd-st-pass') === '4', '统计卡：通过 4');
  check(await page.textContent('#zdtd-panel .zd-st-fail') === '7', '统计卡：筛除 7');
  check(hits.card.length > 0 && hits.html.length === 0, `优先走 card.json（${hits.card.length}次），默认禁用 HTML 抓取（${hits.html.length}次）`);
  check(hits.tokens.every((t) => t === 'mock_zp_tok_123'), 'MAIN world 代理请求成功透传页面 zp_token 头');

  // [4] 日志与筛除原因统计 Tab
  console.log('\n[4] 日志与筛除原因统计面板');
  await page.click('#zdtd-panel .zd-tab[data-tab="logs"]');
  const bars = await page.$$eval('#zdtd-panel .zd-bar-lbl', (els) => els.map((e) => e.textContent));
  check(bars.includes('外包公司') && bars.includes('JD含外包/驻场') && bars.includes('JD排除词') && bars.includes('活跃度不符'),
    `筛除原因分布包含全部预期分类：${bars.join('、')}`);
  const logCountAll = await page.locator('#zdtd-panel .zd-log-row').count();
  await page.click('#zdtd-panel .zd-lf[data-lf="fail"]');
  const logCountFail = await page.locator('#zdtd-panel .zd-log-row').count();
  check(logCountAll >= 11 && logCountFail === 7, `日志过滤正常（全部 ${logCountAll}，筛除 ${logCountFail}）`);
  await page.screenshot({ path: `${SCRATCH}/v3-logs.png` });

  // [5] 多方案管理 & 同公司去重 & 正则模式
  console.log('\n[5] 多配置方案 + 同公司去重 + 正则模式');
  await page.click('#zdtd-panel .zd-prof-add');
  await page.fill('#zdtd-panel .zd-prof-name', '高薪去重方案');
  await page.press('#zdtd-panel .zd-prof-name', 'Enter');
  check(await page.locator('#zdtd-panel .zd-profile-sel option').count() === 2, '新建配置方案成功');

  await page.click('#zdtd-panel .zd-tab[data-tab="filters"]');
  await page.check('#zdtd-panel .zd-dedupe', { force: true });
  await page.click('#zdtd-panel .zd-match-seg input[value="regex"]', { force: true });
  await page.fill('#zdtd-panel .zd-inc', '[非法正则(');
  await page.dispatchEvent('#zdtd-panel .zd-inc', 'change');
  const regErr = await page.locator('#zdtd-panel .zd-regex-err').isVisible();
  check(regErr, '非法正则实时提示语法错误');
  await page.fill('#zdtd-panel .zd-inc', '^(高级|前端|资深)');
  await page.dispatchEvent('#zdtd-panel .zd-inc', 'change');
  check(!(await page.locator('#zdtd-panel .zd-regex-err').isVisible()), '合法正则校验通过');
  await page.screenshot({ path: `${SCRATCH}/v3-filters.png` });

  await page.click('#zdtd-panel .zd-tab[data-tab="dashboard"]');
  await page.click('#zdtd-panel .zd-start');
  await page.waitForFunction(() => document.querySelector('#zdtd-panel .zd-start')?.textContent === '开始筛选' &&
    /符合 3 个/.test(document.querySelector('#zdtd-panel .zd-status')?.textContent || ''), null, { timeout: 20000 });
  // j3 与 j1 同属「极客云科技」，被去重，剩 j1, j2, j4
  const dedupIds = await page.$$eval('#zdtd-panel .zd-item .zd-name', (els) =>
    els.map((a) => a.getAttribute('href').match(/job_detail\/([^.]+)\.html/)[1]).sort());
  check(JSON.stringify(dedupIds) === JSON.stringify(['j1', 'j2', 'j4']), `同公司去重 + 正则筛选生效：${dedupIds.join(',')}`);

  // [6] AI 接入测试 + AI 匹配度筛选 + AI 招呼语 + 聊天页自动填入
  console.log('\n[6] AI 连接测试 + 匹配打分筛选 + AI 招呼语带入聊天');
  await page.click('#zdtd-panel .zd-tab[data-tab="ai"]');
  await page.selectOption('#zdtd-panel .zd-ai-preset', 'custom');
  await page.fill('#zdtd-panel .zd-ai-url', AI_BASE);
  await page.fill('#zdtd-panel .zd-ai-key', 'sk-test-local');
  await page.fill('#zdtd-panel .zd-ai-model', 'deepseek-reasoner');
  await page.fill('#zdtd-panel .zd-resume', '5年前端开发，精通 Vue3、React、TypeScript 与性能优化');
  await page.click('#zdtd-panel .zd-ai-test');
  await page.waitForFunction(() => /连接成功/.test(document.querySelector('#zdtd-panel .zd-ai-test-msg')?.textContent || ''), null, { timeout: 15000 });
  check(true, 'Service Worker 成功调通本地 OpenAI 兼容接口');

  await page.check('#zdtd-panel .zd-ai-match', { force: true });
  await page.fill('#zdtd-panel .zd-ai-score', '75');
  await page.check('#zdtd-panel .zd-ai-greet', { force: true });
  await page.dispatchEvent('#zdtd-panel .zd-ai-greet', 'change');
  await page.screenshot({ path: `${SCRATCH}/v3-ai.png` });

  await page.click('#zdtd-panel .zd-tab[data-tab="dashboard"]');
  await page.click('#zdtd-panel .zd-start');
  await page.waitForFunction(() => document.querySelector('#zdtd-panel .zd-start')?.textContent === '开始筛选' &&
    /符合 2 个/.test(document.querySelector('#zdtd-panel .zd-status')?.textContent || ''), null, { timeout: 25000 });
  // j2 被 AI 打 55 分筛除，剩 j1、j4
  const aiIds = await page.$$eval('#zdtd-panel .zd-item .zd-name', (els) =>
    els.map((a) => a.getAttribute('href').match(/job_detail\/([^.]+)\.html/)[1]).sort());
  check(JSON.stringify(aiIds) === JSON.stringify(['j1', 'j4']), `AI 匹配筛选筛除低分岗位(j2)，保留 ${aiIds.join(',')}`);
  check(await page.locator('#zdtd-panel .zd-ai-pill').first().textContent() === 'AI 88分', '卡片展示 AI 评分徽标');
  await page.click('#zdtd-panel .zd-toggle-results');
  await page.waitForTimeout(250);
  await page.screenshot({ path: `${SCRATCH}/v3-dashboard.png` });

  // 单条生成 AI 招呼语并带入聊天页
  await page.locator('#zdtd-panel button[data-act="greet"]').first().click();
  await page.waitForFunction(() => {
    const ta = document.querySelector('#zdtd-panel .zd-drawer-text');
    return ta && !ta.disabled && ta.value.includes('Vue3');
  }, null, { timeout: 15000 });
  const greetVal = await page.locator('#zdtd-panel .zd-drawer-text').inputValue();
  check(!greetVal.includes('<think>') && greetVal.includes('Vue3'), 'AI 招呼语自动去除 <think> 并展示');
  await page.screenshot({ path: `${SCRATCH}/v3-drawer.png` });

  const [chatPage] = await Promise.all([ctx.waitForEvent('page'), page.click('#zdtd-panel .zd-drawer-chat')]);
  await chatPage.waitForLoadState('domcontentloaded').catch(() => {});
  await chatPage.goto('https://www.zhipin.com/web/geek/chat?id=boss_j1');
  await chatPage.waitForFunction(() => (document.getElementById('chat-input')?.textContent || '').includes('Vue3'), null, { timeout: 15000 });
  check(true, 'chat_helper.js 自动将 AI 招呼语填入聊天输入框');
  await chatPage.close();

  // 手动打开另一位 HR 的聊天页，绝不会误填不属于该 HR 的招呼语（防串号）
  const strayChat = await ctx.newPage();
  await strayChat.goto('https://www.zhipin.com/web/geek/chat?id=boss_stranger');
  await strayChat.waitForTimeout(800);
  const strayText = await strayChat.evaluate(() => document.getElementById('chat-input')?.textContent || '');
  check(strayText === '', '聊天页按标签页与 HR ID 隔离，手动打开其他会话绝不误填');
  await strayChat.close();

  // 验证按 Esc 键顺滑关闭 AI 招呼语抽屉
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => getComputedStyle(document.querySelector('#zdtd-panel .zd-drawer')).display === 'none', null, { timeout: 3000 });
  check(true, 'AI 招呼语抽屉支持 Esc 快捷关闭');

  // [7] 自动投递模式 + 每日上限控制 + 面板收起为悬浮球
  console.log('\n[7] 自动投递模式 + 每日上限 + 折叠悬浮球 + CSV');
  await page.click('#zdtd-panel .zd-tab[data-tab="ai"]');
  await page.fill('#zdtd-panel .zd-daily-limit', '1');
  await page.fill('#zdtd-panel .zd-amin', '1000');
  await page.fill('#zdtd-panel .zd-amax', '1000');
  await page.dispatchEvent('#zdtd-panel .zd-amax', 'change');

  await page.click('#zdtd-panel .zd-tab[data-tab="dashboard"]');
  await page.click('#zdtd-panel .zd-mode-seg input[value="apply"]', { force: true });
  await page.click('#zdtd-panel .zd-start');
  await page.waitForFunction(() => /开始筛选并投递/.test(document.querySelector('#zdtd-panel .zd-start')?.textContent || ''), null, { timeout: 25000 });
  check(hits.apply.length === 1, `遵守每日上限(1)，实际投递 ${hits.apply.length} 次 (${hits.apply.join(',')})`);
  check(hits.applyBodies[0]?.method === 'POST' && hits.applyBodies[0]?.body === 'sessionId=' && hits.applyBodies[0]?.token === 'mock_zp_tok_123',
    'friend/add.json 使用规范 POST sessionId= 并携带页面 zp_token');
  check(await page.textContent('#zdtd-panel .zd-st-applied') === '1/1', '统计卡更新今日投递 1/1');

  const [dl] = await Promise.all([page.waitForEvent('download'), page.click('#zdtd-panel .zd-export')]);
  const csv = fs.readFileSync(await dl.path(), 'utf8');
  check(csv.includes('"AI评分"') && csv.includes('"已投递"'), '导出 CSV 包含 AI 评分与投递状态');

  await page.click('#zdtd-panel .zd-reset-daily');
  check(await page.textContent('#zdtd-panel .zd-st-applied') === '0/1', '点击概览卡片「清零」后今日投递归零 (0/1)');
  await page.click('#zdtd-panel .zd-tab[data-tab="ai"]');
  check(await page.textContent('#zdtd-panel .zd-applied-total') === '1', '仅清零计数时保留历史去重数 (1)');
  await page.click('#zdtd-panel .zd-clear-applied-2');
  check(await page.textContent('#zdtd-panel .zd-applied-total') === '0', '点击「清空记录」后历史去重一并归零 (0)');
  await page.click('#zdtd-panel .zd-tab[data-tab="dashboard"]');

  await page.click('#zdtd-panel .zd-min');
  const pillBox = await page.locator('#zdtd-pill').boundingBox();
  check(!!pillBox && pillBox.y > 700 && pillBox.width > 240, `收起后显示底部横向控制栏 (y=${pillBox && Math.round(pillBox.y)}, w=${pillBox && Math.round(pillBox.width)})`);
  await page.screenshot({ path: `${SCRATCH}/v3-collapsed.png` });
  await page.click('#zdtd-pill');
  check(await page.locator('#zdtd-panel').isVisible(), '点击底部栏重新展开工作台');
  check(await page.locator('#zdtd-results').isVisible(), '收起再展开工作台会保留原来的职位结果视图');
  // 固定的是紧凑工作台。展开的长列表不会在滚动时被系统强制收起。
  await page.click('#zdtd-panel .zd-toggle-results');
  check(await page.locator('#zdtd-results').isHidden(), '手动收起职位结果后回到紧凑工作台');

  // 向下滚动超过工作台时，工作台自动紧贴 BOSS 固定顶栏下方吸顶跟随（不遮挡原搜索栏）
  await page.evaluate(() => {
    const mockHdr = document.createElement('div');
    mockHdr.id = 'mock-boss-fixed-hdr';
    mockHdr.className = 'job-search-wrapper';
    mockHdr.style.cssText = 'position:fixed;top:0;left:0;right:0;height:96px;z-index:100;background:#1e293b;';
    document.body.prepend(mockHdr);
    document.body.style.minHeight = '3000px';
    window.scrollTo(0, 900);
    window.dispatchEvent(new Event('scroll'));
  });
  // 紧凑工作台随 v0.3 界面重做长高到约 226px（顶栏 58 + 命令区 46 + 记分板），上限放宽到 240px。
  await page.waitForFunction(() => {
    const el = document.getElementById('zdtd-panel');
    return el && el.classList.contains('zd-stuck') && el.getBoundingClientRect().height < 240;
  }, null, { timeout: 5000 });
  const stuckBox = await page.locator('#zdtd-panel').boundingBox();
  const stuckPos = await page.locator('#zdtd-panel').evaluate((el) => getComputedStyle(el).position);
  check(stuckPos === 'fixed' && !!stuckBox && stuckBox.y >= 0 && stuckBox.y <= 12 && stuckBox.height < 240,
    `向下滚动时工作台直接贴齐页面最顶部吸顶可见 (pos=${stuckPos}, y=${stuckBox && Math.round(stuckBox.y)}, h=${stuckBox && Math.round(stuckBox.height)})`);
  await page.screenshot({ path: `${SCRATCH}/v3-stuck.png` });
  await page.evaluate(() => {
    document.getElementById('mock-boss-fixed-hdr')?.remove();
    window.scrollTo(0, 0);
    window.dispatchEvent(new Event('scroll'));
    document.body.style.minHeight = '';
  });
  await page.waitForFunction(() => !document.getElementById('zdtd-panel')?.classList.contains('zd-stuck'), null, { timeout: 5000 });
  check(true, '滚回顶部后自动恢复文档流内嵌状态');

  // [8] 空状态插画素材校验 & 风控验证暂停
  console.log('\n[8] 空状态素材与风控验证自动暂停');
  securityMode = true;
  const sp = await ctx.newPage();
  await sp.goto('https://www.zhipin.com/web/geek/jobs?query=前端&city=101010100&prefix=sec');
  await sp.waitForSelector('#zdtd-panel');
  const emptyImgOk = await sp.locator('#zdtd-panel .zd-empty-img').evaluate((img) => img.complete && img.naturalWidth > 0);
  check(emptyImgOk, '空状态插画素材加载成功');
  await sp.screenshot({ path: `${SCRATCH}/v3-empty.png` });
  await sp.click('#zdtd-panel .zd-mode-seg input[value="filter"]', { force: true });
  // 验证「仅在线」+ 无 JD 过滤时触发 0 次详情请求（防风控直筛模式）
  await sp.selectOption('#zdtd-panel .zd-active-quick', '0');
  await sp.click('#zdtd-panel .zd-tab[data-tab="filters"]');
  await sp.fill('#zdtd-panel .zd-jd-exc', '');
  await sp.uncheck('#zdtd-panel .zd-jd-outsource', { force: true });
  await sp.dispatchEvent('#zdtd-panel .zd-jd-exc', 'change');
  await sp.click('#zdtd-panel .zd-tab[data-tab="ai"]');
  await sp.uncheck('#zdtd-panel .zd-ai-match', { force: true });
  await sp.uncheck('#zdtd-panel .zd-ai-greet', { force: true });
  await sp.dispatchEvent('#zdtd-panel .zd-ai-greet', 'change');
  await sp.click('#zdtd-panel .zd-tab[data-tab="dashboard"]');
  const beforeOnlineOnly = hits.card.length + hits.detail.length;
  await sp.waitForTimeout(600);
  await sp.click('#zdtd-panel .zd-start');
  await sp.waitForFunction(() => /完成/.test(document.querySelector('#zdtd-panel .zd-status')?.textContent || ''), null, { timeout: 15000 });
  const afterOnlineOnly = hits.card.length + hits.detail.length;
  check(afterOnlineOnly === beforeOnlineOnly, `「仅在线」零详情直筛成功（新增详情请求 ${afterOnlineOnly - beforeOnlineOnly}）`);

  // 切换到 3 日内活跃以验证触发风控暂停
  await sp.selectOption('#zdtd-panel .zd-active-quick', '3');
  await sp.dispatchEvent('#zdtd-panel .zd-active-quick', 'change');
  await sp.click('#zdtd-panel .zd-start');
  await sp.waitForFunction(() => /访问验证/.test(document.querySelector('#zdtd-panel .zd-status')?.textContent || ''), null, { timeout: 15000 });
  check(true, '检测到 BOSS 安全验证后立即暂停并告警');
  securityMode = false;

  // [9] 120 次「开聊提醒」+ chatRemindDialog 原生弹窗自动确认并继续 vs 150 次真上限停止
  console.log('\n[9] 120 次「开聊提醒」原生确认与 150 次真上限区分');
  const mp = await ctx.newPage();
  let milestoneCalls = 0;
  let hardLimitCalls = 0;
  let quotaPhase = 'soft';
  await mp.route('https://www.zhipin.com/wapi/zpgeek/friend/add.json*', async (route) => {
    if (quotaPhase === 'soft') {
      milestoneCalls++;
      const acked = await mp.evaluate(() => !!window.__bossNativeAcked).catch(() => false);
      if (!acked) {
        return json(route, {
          code: 1,
          message: '开聊提醒',
          zpData: {
            bizData: {
              chatRemindDialog: {
                title: '温馨提示',
                content: '您今天已与120位BOSS沟通，还剩30次沟通机会哦',
                blockLevel: 0
              }
            }
          }
        });
      }
      return json(route, { code: 0, message: 'Success', zpData: { showGreeting: true } });
    }
    hardLimitCalls++;
    await mp.evaluate(() => {
      const wrap = document.createElement('div');
      wrap.id = 'mock-boss-150-modal';
      wrap.className = 'dialog-wrap';
      wrap.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,0.45);display:flex;align-items:center;justify-content:center;z-index:999999;';
      wrap.innerHTML = '<div class="dialog-container" style="background:#fff;padding:24px;border-radius:12px;">' +
        '<h3>您已达到沟通上限</h3>' +
        '<p>您今天已与150位BOSS沟通，休息一下，明天再来吧～</p>' +
        '<button class="btn" type="button" onclick="this.closest(\'.dialog-wrap\').remove()">知道了</button>' +
        '</div>';
      document.body.appendChild(wrap);
    });
    return json(route, {
      code: 1,
      message: '开聊提醒',
      zpData: {
        bizData: {
          chatRemindDialog: {
            title: '您已达到沟通上限',
            content: '您今天已与150位BOSS沟通，休息一下，明天再来吧～',
            blockLevel: 1
          }
        }
      }
    });
  });

  await mp.goto('https://www.zhipin.com/web/geek/jobs?query=前端&city=101010100&prefix=main');
  await mp.waitForSelector('#zdtd-panel');
  // 注入模拟 BOSS 原生「立即沟通」按钮：点击后弹出 120 次「温馨提示」弹窗，点击「好」才放行后端
  await mp.evaluate(() => {
    const btn = document.createElement('button');
    btn.className = 'btn-startchat';
    btn.type = 'button';
    btn.textContent = '立即沟通';
    btn.onclick = () => {
      const wrap = document.createElement('div');
      wrap.id = 'mock-boss-120-modal';
      wrap.className = 'dialog-wrap';
      wrap.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,0.45);display:flex;align-items:center;justify-content:center;z-index:999999;';
      wrap.innerHTML = '<div class="dialog-container" style="background:#fff;padding:24px;border-radius:12px;">' +
        '<h3>温馨提示</h3>' +
        '<p>您今天已与120位BOSS沟通，还剩30次沟通机会哦</p>' +
        '<button class="btn" type="button" onclick="window.__bossNativeAcked=true;this.closest(\'.dialog-wrap\').remove()">好</button>' +
        '</div>';
      document.body.appendChild(wrap);
    };
    document.body.appendChild(btn);
  });
  await mp.click('#zdtd-panel .zd-tab[data-tab="ai"]');
  await mp.fill('#zdtd-panel .zd-daily-limit', '150');
  await mp.fill('#zdtd-panel .zd-amin', '200');
  await mp.fill('#zdtd-panel .zd-amax', '200');
  await mp.dispatchEvent('#zdtd-panel .zd-amax', 'change');
  await mp.click('#zdtd-panel .zd-tab[data-tab="dashboard"]');
  await mp.click('#zdtd-panel .zd-mode-seg input[value="apply"]', { force: true });
  await mp.click('#zdtd-panel .zd-start');
  await mp.waitForFunction(() => /开始筛选并投递/.test(document.querySelector('#zdtd-panel .zd-start')?.textContent || ''), null, { timeout: 25000 });

  const modalLeft = await mp.locator('#mock-boss-120-modal').count();
  const appliedAfterSoft = parseInt((await mp.textContent('#zdtd-panel .zd-st-applied') || '0').split('/')[0], 10);
  check(modalLeft === 0, '120 次沟通「温馨提示」弹窗已被自动点击「好」关闭');
  check(milestoneCalls >= 2 && appliedAfterSoft >= 1, `遇到 120 次软提醒后自动重试成功并继续投递 (请求 ${milestoneCalls} 次, 今日已投 ${appliedAfterSoft})`);

  quotaPhase = 'hard';
  await mp.click('#zdtd-panel .zd-tab[data-tab="ai"]');
  await mp.click('#zdtd-panel .zd-clear-applied-2');
  await mp.click('#zdtd-panel .zd-tab[data-tab="dashboard"]');
  await mp.click('#zdtd-panel .zd-start');
  await mp.waitForFunction(() => /开始筛选并投递/.test(document.querySelector('#zdtd-panel .zd-start')?.textContent || ''), null, { timeout: 25000 });
  const hardModalLeft = await mp.locator('#mock-boss-150-modal').count();
  const hardStatusText = await mp.textContent('#zdtd-panel .zd-status') || '';
  await mp.click('#zdtd-panel .zd-tab[data-tab="logs"]');
  const logText = await mp.textContent('#zdtd-panel .zd-logs') || '';
  check(hardModalLeft === 0, '150 次「您已达到沟通上限」弹窗已被自动关闭避免遮挡');
  check(/沟通上限/.test(hardStatusText), `状态栏明确提示已达沟通上限 (${hardStatusText})`);
  check(hardLimitCalls === 1 && /BOSS 返回沟通上限/.test(logText), `150 次真每日上限（含「明天再来吧」）不误重试并立即停止 (请求 ${hardLimitCalls} 次)`);

  // [10] GitHub 自动更新检测提示条与忽略机制
  console.log('\n[10] GitHub 版本更新提示条与忽略状态');
  await mp.click('#zdtd-panel .zd-tab[data-tab="dashboard"]');
  const up = await ctx.newPage();
  await up.goto(`chrome-extension://${me.id}/popup/popup.html`);
  await up.evaluate(async () => {
    await chrome.storage.local.set({
      zdtd_update_ignored: '',
      zdtd_update_cache: {
        currentVersion: chrome.runtime.getManifest().version,
        remoteVersion: '9.9.9',
        hasUpdate: true,
        releaseUrl: 'https://github.com/GSCSD1/boss-activity-helper/releases/tag/v9.9.9',
        zipUrl: 'https://github.com/GSCSD1/boss-activity-helper/archive/refs/heads/main.zip',
        notes: '新增测试更新说明',
        source: 'release',
        checkedAt: Date.now()
      }
    });
  });
  await mp.waitForFunction(() => getComputedStyle(document.querySelector('#zdtd-panel .zd-update-bar')).display !== 'none', null, { timeout: 5000 });
  const updText = await mp.textContent('#zdtd-panel .zd-upd-text') || '';
  const hasUpdCls = await mp.locator('#zdtd-panel .zd-check-update.has-update').count();
  check(updText.includes('v9.9.9') && hasUpdCls === 1, `检测到新版本后顶部展示更新提示条与高亮版本号 (${updText.slice(0, 32)})`);
  await up.reload();
  await up.waitForFunction(() => /9\.9\.9/.test(document.querySelector('#verBtn')?.textContent || ''), null, { timeout: 5000 });
  check(true, 'Popup 顶部版本徽章同步显示新版本提示 (发现 v9.9.9)');
  await mp.click('#zdtd-panel .zd-upd-dismiss');
  await mp.waitForFunction(() => getComputedStyle(document.querySelector('#zdtd-panel .zd-update-bar')).display === 'none', null, { timeout: 5000 });
  const ignoredSaved = await up.evaluate(() => chrome.storage.local.get('zdtd_update_ignored').then((r) => r.zdtd_update_ignored));
  check(ignoredSaved === '9.9.9', `点击「忽略」后隐藏提示条并持久化忽略版本 (${ignoredSaved})`);

  // [11] 筛选规则恢复默认 + JSON 导出与导入
  console.log('\n[11] 筛选规则恢复默认 + JSON 导出与导入');
  await mp.click('#zdtd-panel .zd-tab[data-tab="filters"]');
  await mp.click('#zdtd-panel .zd-rules-reset');
  const defExcCom = await mp.inputValue('#zdtd-panel .zd-exc-com');
  const defScales = await mp.$$eval('#zdtd-panel .zd-scale:checked', (els) => els.map((e) => e.value));
  check(
    defExcCom === '外企德科,科锐国际,万宝盛华,勇冠睿智,南京朗钧企业管理,神州锐达数字能源,某' &&
    await mp.inputValue('#zdtd-panel .zd-exc') === '实习' &&
    await mp.inputValue('#zdtd-panel .zd-sal-min') === '8' &&
    await mp.inputValue('#zdtd-panel .zd-max') === '300' &&
    defScales.length === 5 && !defScales.includes('10000人以上'),
    '恢复默认规则后全部默认项（公司黑名单/薪资8K/规模5项/最多300）完全匹配'
  );

  const [rulesDl] = await Promise.all([mp.waitForEvent('download'), mp.click('#zdtd-panel .zd-rules-export')]);
  const exportedJson = JSON.parse(fs.readFileSync(await rulesDl.path(), 'utf8'));
  check(
    exportedJson.type === 'boss-activity-helper-rules' &&
    exportedJson.rules.excludeCompanies.includes('神州锐达数字能源') &&
    !('aiApiKey' in exportedJson.rules),
    '导出规则 JSON 结构完整且不含 AI 密钥'
  );

  const importPath = path.join(SCRATCH, 'test-import-rules.json');
  fs.writeFileSync(importPath, JSON.stringify({
    type: 'boss-activity-helper-rules',
    version: 1,
    rules: {
      ...exportedJson.rules,
      minSalaryK: 16,
      maxJobs: 88,
      excludeCompanies: '测试导入公司A,测试导入公司B'
    }
  }, null, 2), 'utf8');
  await mp.setInputFiles('#zdtd-panel .zd-rules-file', importPath);
  await mp.waitForFunction(() => /已导入/.test(document.querySelector('#zdtd-panel .zd-rules-msg')?.textContent || ''), null, { timeout: 5000 });
  check(
    await mp.inputValue('#zdtd-panel .zd-sal-min') === '16' &&
    await mp.inputValue('#zdtd-panel .zd-max') === '88' &&
    await mp.inputValue('#zdtd-panel .zd-exc-com') === '测试导入公司A,测试导入公司B',
    '导入规则 JSON 后筛选表单实时生效并持久化'
  );

  // [12] 多账号自动识别与今日投递/去重记录隔离
  console.log('\n[12] 多账号自动识别与计数隔离');
  await mp.evaluate(() => {
    const nav = document.createElement('div');
    nav.className = 'nav-figure';
    nav.innerHTML = '<span class="label-text">账号甲</span>';
    document.body.prepend(nav);
  });
  await mp.waitForFunction(() => /账号甲/.test(document.querySelector('#zdtd-panel .zd-acc-badge')?.textContent || ''), null, { timeout: 5000 });
  const acc1Applied = await mp.textContent('#zdtd-panel .zd-st-applied') || '';
  check(acc1Applied.startsWith('0/'), `切换至「账号甲」后自动启用独立计数 (${acc1Applied})`);

  await mp.evaluate(() => {
    const el = document.querySelector('.nav-figure .label-text');
    if (el) el.textContent = '账号乙';
    const d = document.createElement('span');
    document.body.appendChild(d);
    d.remove();
  });
  await mp.waitForFunction(() => /账号乙/.test(document.querySelector('#zdtd-panel .zd-acc-badge')?.textContent || ''), null, { timeout: 5000 });
  check(true, '切换至「账号乙」后自动切换账号标签并隔离存储');

  // [13] 展示页面一键拉黑公司 + 非阻塞撤销 Toast
  console.log('\n[13] 展示页面一键拉黑公司 + 一键撤销 Toast');
  await mp.click('#zdtd-panel .zd-tab[data-tab="filters"]');
  await mp.click('#zdtd-panel .zd-rules-reset');
  await mp.click('#zdtd-panel .zd-tab[data-tab="dashboard"]');
  await mp.click('#zdtd-panel .zd-mode-seg input[value="filter"]', { force: true });
  await mp.click('#zdtd-panel .zd-start');
  await mp.waitForFunction(() => /完成/.test(document.querySelector('#zdtd-panel .zd-status')?.textContent || ''), null, { timeout: 25000 });
  if (await mp.locator('#zdtd-panel .zd-results-wrap.is-collapsed').count()) {
    await mp.click('#zdtd-panel .zd-toggle-results');
  }
  const progWidth = await mp.locator('#zdtd-panel .zd-progress-fill').evaluate((el) => el.style.width);
  check(progWidth === '100%', `筛选全部完成后进度条准确填满 (${progWidth})`);
  const beforeBlockCnt = await mp.locator('#zdtd-panel .zd-item').count();
  const firstCompany = (await mp.locator('#zdtd-panel .zd-item .zd-co-name').first().textContent() || '').trim();
  await mp.locator('#zdtd-panel .zd-item button[data-act="block"]').first().click();
  await mp.waitForFunction((c) => (document.querySelector('#zdtd-panel .zd-exc-com')?.value || '').includes(c), firstCompany, { timeout: 5000 });
  const afterBlockCnt = await mp.locator('#zdtd-panel .zd-item').count();
  const excComAfter = await mp.inputValue('#zdtd-panel .zd-exc-com');
  check(beforeBlockCnt >= 4 && afterBlockCnt < beforeBlockCnt, `切换至新账号「账号乙」后完整通过且拉黑立即移除「${firstCompany}」 (${beforeBlockCnt} -> ${afterBlockCnt})`);
  check(excComAfter.includes(firstCompany), `已自动将「${firstCompany}」写入公司名黑名单并持久化`);

  // 点击 Toast 上的「撤销」按钮，卡片立即恢复
  await mp.locator('#zdtd-toast-host .zd-toast-act').last().click();
  await mp.waitForFunction((c) => !(document.querySelector('#zdtd-panel .zd-exc-com')?.value || '').includes(c), firstCompany, { timeout: 5000 });
  const restoredCnt = await mp.locator('#zdtd-panel .zd-item').count();
  check(restoredCnt === beforeBlockCnt, `点击 Toast「撤销」后立即还原「${firstCompany}」并恢复卡片 (${afterBlockCnt} -> ${restoredCnt})`);

  // [14] 商业级细节：结果搜索/排序工具栏 + 活跃度选中态 + 防风控一键预设 + Popup 实时跨页同步
  console.log('\n[14] 结果搜索排序 + 防风控预设 + Popup 跨页实时同步');
  await mp.selectOption('#zdtd-panel .zd-res-sort', 'salary');
  const topSal = (await mp.locator('#zdtd-panel .zd-item .zd-sal2').first().textContent() || '').trim();
  check(topSal.includes('40K'), `按「薪资上限优先」排序生效，最高薪岗位置顶 (${topSal})`);
  await mp.fill('#zdtd-panel .zd-res-search', '蓝鲸');
  const searchedCnt = await mp.locator('#zdtd-panel .zd-item').count();
  check(searchedCnt === 1, `结果栏关键词即时过滤生效（筛选出 ${searchedCnt} 个）`);
  await mp.click('#zdtd-panel .zd-res-search-clr');
  check(await mp.locator('#zdtd-panel .zd-item').count() === restoredCnt, '清空搜索后恢复全部通过卡片');
  await mp.fill('.zd-res-search', '不存在的职位');
  await mp.click('.zd-reset-view');
  check(await mp.locator('.zd-item').count() === restoredCnt && await mp.inputValue('.zd-res-search') === '',
    '无匹配职位时可一键清除视图过滤条件');

  // 点击生效规则摘要胶囊直达筛选规则 Tab，验证梯队高亮与防风控预设
  await mp.locator('#zdtd-panel .zd-rule-pills .zd-rpill').first().click();
  check(await mp.locator('#zdtd-panel .zd-pane[data-pane="filters"].active').count() === 1, '点击生效规则胶囊直达「筛选规则」Tab');
  check(await mp.locator('#zdtd-panel .zd-tier.is-active').count() === 1, 'HR 活跃度梯队快捷按钮具备清晰选中态');
  await mp.click('#zdtd-panel .zd-preset-pill[data-speed-preset="safe"]');
  check(await mp.inputValue('#zdtd-panel .zd-dmin') === '3000' && await mp.inputValue('#zdtd-panel .zd-batch-sec') === '20', '点击「保守稳健」防风控预设一键生效');

  // Popup 修改薪资下限 -> BOSS 页面工作台免刷新实时同步
  await mp.fill('.zd-inc', '前端\nReact Native');
  await mp.locator('.zd-inc').blur();
  await up.waitForFunction(async () => (await chrome.storage.local.get('zdtd_settings')).zdtd_settings.includeWords.includes('React Native'));
  await up.reload();
  await up.waitForSelector('#minSalaryK');
  await up.waitForFunction(() => document.querySelector('#includeWords').value === '前端，React Native', null, { timeout: 5000 });
  check(true, '弹窗保留工作台的多行词条边界和词组内空格');
  await up.fill('#minSalaryK', '18');
  await up.dispatchEvent('#minSalaryK', 'change');
  await mp.waitForFunction(() => document.querySelector('#zdtd-panel .zd-sal-min')?.value === '18', null, { timeout: 5000 });
  check(true, 'Popup 修改筛选参数后，已打开的 BOSS 工作台实时同步无需刷新');

  console.log('\n[15] 自动加载更多时保持原生页面和隐藏卡片稳定');
  const nested = await ctx.newPage();
  await nested.goto('https://www.zhipin.com/web/geek/jobs?prefix=scroll');
  await nested.waitForFunction(() => document.querySelector('.zd-st-total')?.textContent === '11');
  await nested.selectOption('.zd-active-quick', '0');
  await nested.evaluate(() => {
    document.body.style.minHeight = '2500px';
    const list = document.getElementById('list');
    list.style.cssText = 'height:60px;overflow:auto';
    list.addEventListener('scroll', () => {
      if (window.scrollSample || list.scrollTop === 0) return;
      const hidden = [...list.querySelectorAll('.zd-hidden')];
      window.scrollSample = {
        atEnd: list.scrollTop + list.clientHeight >= list.scrollHeight - 1,
        stable: hidden.length > 0 && hidden.every((card) => !card.getClientRects().length)
      };
      fetch('/wapi/zpgeek/search/joblist.json?prefix=scroll&page=2');
    });
  });
  await nested.click('.zd-start');
  await nested.waitForFunction(() => /完成/.test(document.querySelector('.zd-status')?.textContent || ''), null, { timeout: 15000 });
  const sample = await nested.evaluate(() => ({ ...window.scrollSample, y: scrollY, total: document.querySelector('.zd-st-total').textContent }));
  check(sample.atEnd && sample.stable && sample.y === 0 && sample.total === '12',
    `仅滚动内层列表，筛除职位没有闪回，成功加载第二页 ${JSON.stringify(sample)}`);

  console.log('\n[16] 原生点击投递优先链路（点卡片 → 切右侧详情 → 点「立即沟通」→ 自动点「留在此页」）');
  const np = await ctx.newPage();
  let nativeFallbackApiCalls = 0;
  await np.route('https://www.zhipin.com/wapi/zpgeek/friend/add.json*', (route) => {
    nativeFallbackApiCalls++;
    return json(route, { code: 0, message: 'Success', zpData: { showGreeting: true } });
  });
  await np.goto('https://www.zhipin.com/web/geek/jobs?query=前端&city=101010100&prefix=native');
  await np.waitForSelector('#zdtd-panel');
  await np.waitForFunction(() => document.querySelector('.zd-st-total')?.textContent === '11');
  // 注入模拟 BOSS 右侧分栏详情与卡片点击联动 + 沟通成功后「留在此页」弹窗
  await np.evaluate(() => {
    window.__nativeClicks = { card: 0, chatBtn: 0, stay: 0 };
    const detail = document.createElement('div');
    detail.className = 'job-detail-box';
    detail.style.cssText = 'width:420px;min-height:220px;padding:16px;border:1px solid #ddd;margin-top:12px;';
    detail.innerHTML = '<h2 class="d-title"></h2><div class="job-detail-op"><button type="button" class="op-btn-chat">立即沟通</button></div>';
    document.body.appendChild(detail);

    document.querySelectorAll('#list .job-card-box').forEach((card) => {
      card.addEventListener('click', (e) => {
        e.preventDefault();
        window.__nativeClicks.card++;
        const a = card.querySelector('a[href*="/job_detail/"]');
        const title = a ? a.textContent.trim() : '';
        const href = a ? a.getAttribute('href') : '';
        const m = href.match(/job_detail\/([^.]+)\.html/);
        detail.dataset.jobId = m ? m[1] : '';
        detail.querySelector('.d-title').textContent = title;
        const btn = detail.querySelector('.op-btn-chat');
        btn.textContent = '立即沟通';
        btn.onclick = () => {
          window.__nativeClicks.chatBtn++;
          btn.textContent = '继续沟通';
          const dlg = document.createElement('div');
          dlg.className = 'dialog-wrap greet-boss-dialog';
          dlg.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,0.4);display:flex;align-items:center;justify-content:center;z-index:999999;';
          dlg.innerHTML = '<div class="dialog-container" style="background:#fff;padding:20px;border-radius:10px;">' +
            '<p>已向BOSS打招呼，是否前往聊天？</p>' +
            '<button type="button" class="btn cancel-btn">留在此页</button>' +
            '</div>';
          dlg.querySelector('.cancel-btn').onclick = () => {
            window.__nativeClicks.stay++;
            dlg.remove();
          };
          document.body.appendChild(dlg);
        };
      });
    });
  });
  await np.selectOption('#zdtd-panel .zd-active-quick', '0');
  await np.click('#zdtd-panel .zd-tab[data-tab="ai"]');
  await np.fill('#zdtd-panel .zd-daily-limit', '1');
  await np.fill('#zdtd-panel .zd-amin', '200');
  await np.fill('#zdtd-panel .zd-amax', '200');
  await np.dispatchEvent('#zdtd-panel .zd-amax', 'change');
  await np.click('#zdtd-panel .zd-clear-applied-2');
  await np.click('#zdtd-panel .zd-reset-daily-2');
  await np.click('#zdtd-panel .zd-tab[data-tab="dashboard"]');
  await np.click('#zdtd-panel .zd-mode-seg input[value="apply"]', { force: true });
  await np.click('#zdtd-panel .zd-start');
  await np.waitForFunction(() => /开始筛选并投递/.test(document.querySelector('#zdtd-panel .zd-start')?.textContent || ''), null, { timeout: 20000 });
  const nc = await np.evaluate(() => ({
    clicks: window.__nativeClicks,
    stayLeft: document.querySelectorAll('.greet-boss-dialog').length
  }));
  await np.click('#zdtd-panel .zd-tab[data-tab="logs"]');
  const nativeLogs = await np.textContent('#zdtd-panel .zd-logs') || '';
  check(nc.clicks.card >= 1 && nc.clicks.chatBtn === 1 && nc.clicks.stay === 1 && nc.stayLeft === 0,
    `原生点击完整走通：点卡片 ${nc.clicks.card} 次，点「立即沟通」${nc.clicks.chatBtn} 次，自动点「留在此页」${nc.clicks.stay} 次`);
  check(nativeFallbackApiCalls === 0 && /原生点击/.test(nativeLogs),
    `优先原生点击成功，未触发接口兜底 (fallback=${nativeFallbackApiCalls})`);

  console.log('\n页面 JS 错误：', consoleErrors.length ? consoleErrors : '无');
  check(consoleErrors.length === 0, '无页面脚本异常');
} catch (e) {
  failed++;
  console.error('测试异常：', e);
} finally {
  await ctx.close();
  aiServer.close();
  fs.rmSync(userDir, { recursive: true, force: true });
}

console.log(failed ? `\n❌ ${failed} 项失败` : '\n✅ 全部通过');
process.exit(failed ? 1 : 0);
