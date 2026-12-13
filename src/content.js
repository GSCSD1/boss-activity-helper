// BOSS直聘 活跃度求职助手 —— 核心业务引擎（多方案 / 活跃度+JD+外包筛选 / AI 匹配与招呼语 / 自动投递 / 日志统计）
(function () {
  if (window.__zdtdContent) return;
  window.__zdtdContent = true;

  const {
    DEFAULT_PROFILE_SETTINGS, UNKNOWN_RANK, splitWords,
    parseActiveRank, createProfile, normalizeStore, todayKey,
    renderTemplate, parseAiMatchResponse, cleanGreetingText,
    extractRuleSettings, exportRulesPayload, parseImportedRules,
    extAlive, onExtInvalidated, storageGet, storageSet, storageRemove
  } = window.ZD;
  const { evaluateBasic, evaluateDetail, needsJdText } = window.ZDFilters;
  const { createPanelUI } = window.ZDUI;

  const CACHE_KEY = 'zdtd_active_cache';
  const APPLIED_KEY = 'zdtd_applied_ids';
  const DAILY_KEY = 'zdtd_daily_apply';
  const ACCOUNTS_KEY = 'zdtd_accounts_state';
  const LAST_ACC_KEY = 'zdtd_last_account';
  const CACHE_TTL = 4 * 60 * 60 * 1000;
  const UNKNOWN_TTL = 30 * 60 * 1000;

  /** @type {Map<string, any>} encryptJobId -> job */
  const jobs = new Map();
  let profiles = [];
  let activeProfileId = '';
  let settings = { ...DEFAULT_PROFILE_SETTINGS };
  let cache = {};
  let accountKey = 'default';
  let accountName = '';
  let appliedMap = {};        // { [jobId]: timestamp } (按当前登录 BOSS 账号独立隔离)
  let dailyApply = { date: todayKey(), count: 0 };

  let running = false;
  let stopFlag = false;
  let checkedCount = 0;
  let apiHasMore = null;
  let lastListApiUrl = '';
  let lastApiPage = 0;
  let hasScreenedCurrentSearch = false;
  let lastSearchKey = currentSearchKey();

  const logs = [];
  let breakdown = {};
  let ui = null;

  class SecurityError extends Error {}

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const rand = (a, b) => Math.floor(a + Math.random() * Math.max(0, b - a));

  function nowTime() {
    const d = new Date();
    const p = (n) => String(n).padStart(2, '0');
    return `${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
  }

  function addLog(level, tag, msg) {
    logs.unshift({ time: nowTime(), level, tag, msg });
    if (logs.length > 300) logs.pop();
    if (ui) ui.renderLogs(logs);
  }

  function incBreakdown(cat) {
    if (!cat) return;
    breakdown[cat] = (breakdown[cat] || 0) + 1;
    if (ui) ui.renderBreakdown(breakdown);
  }

  function currentSearchKey() {
    const sp = new URLSearchParams(location.search);
    sp.delete('page');
    sp.sort();
    return location.pathname + '?' + sp.toString();
  }

  function jobUrl(j) {
    const qs = j.securityId ? `?lid=${encodeURIComponent(j.lid || '')}&securityId=${encodeURIComponent(j.securityId)}` : '';
    return `https://www.zhipin.com/job_detail/${j.id}.html${qs}`;
  }

  function chatUrlForJob(j) {
    if (j.encryptBossId) {
      return `https://www.zhipin.com/web/geek/chat?id=${encodeURIComponent(j.encryptBossId)}`;
    }
    return 'https://www.zhipin.com/web/geek/chat';
  }

  function syncUrlSearchIfChanged() {
    const key = currentSearchKey();
    if (key === lastSearchKey) return false;
    lastSearchKey = key;
    jobs.clear();
    apiHasMore = null;
    lastListApiUrl = '';
    lastApiPage = 0;
    hasScreenedCurrentSearch = false;
    if (ui) {
      const sp = new URLSearchParams(location.search);
      const q = sp.get('query');
      if (q !== null) ui.$('.zd-kw').value = q;
      const c = sp.get('city');
      if (c) ui.ensureCityOption(c);
      refreshAllViews();
    }
    return true;
  }

  // ---------------------------------------------------------------- 存储
  let contextLost = false;
  onExtInvalidated(() => {
    if (contextLost) return;
    contextLost = true;
    stopFlag = true;
    clearTimeout(cacheTimer);
    if (ui) ui.setStatus('插件刚刚更新或重载，请按 F5 刷新当前 BOSS 页面后再使用。', true);
  });

  function detectBossAccount() {
    const sels = [
      '.nav-figure .label-text',
      '.user-nav .label-text',
      'a[ka="header-username"]',
      '.header-user .name',
      '.nav-figure span',
      '.user-name'
    ];
    for (const sel of sels) {
      for (const el of document.querySelectorAll(sel)) {
        if (el.closest('#zdtd-slot, #zdtd-panel, #zdtd-pill')) continue;
        const txt = (el.textContent || '').replace(/\s+/g, ' ').trim();
        if (!txt || txt.length > 24) continue;
        if (/^(登录|注册|消息|简历|首页|职位|公司|上传简历|我要招聘|APP|校园|海外|无障碍专区|登录\/注册)$/i.test(txt)) continue;
        return { key: 'acc_' + txt, name: txt };
      }
    }
    return { key: 'default', name: '' };
  }

  function applyAccountRecord(raw) {
    const accMap = (raw && raw[ACCOUNTS_KEY]) || {};
    const td = todayKey();
    const rec = accMap[accountKey];
    if (rec) {
      appliedMap = rec.appliedMap || {};
      dailyApply = (rec.dailyApply && rec.dailyApply.date === td) ? rec.dailyApply : { date: td, count: 0 };
    } else if (accountKey === 'default' || Object.keys(accMap).length === 0) {
      appliedMap = (raw && raw[APPLIED_KEY]) || {};
      dailyApply = (raw && raw[DAILY_KEY] && raw[DAILY_KEY].date === td) ? raw[DAILY_KEY] : { date: td, count: 0 };
    } else {
      appliedMap = {};
      dailyApply = { date: td, count: 0 };
    }
    jobs.forEach((j) => { j.applied = !!appliedMap[j.id]; });
  }

  async function syncDetectedAccount() {
    const det = detectBossAccount();
    if (det.key === accountKey && det.name === accountName) return;
    accountKey = det.key;
    accountName = det.name;
    const r = await storageGet([ACCOUNTS_KEY, APPLIED_KEY, DAILY_KEY]);
    applyAccountRecord(r);
    await storageSet({ [LAST_ACC_KEY]: { key: accountKey, name: accountName } });
    if (ui && ui.setAccountLabel) ui.setAccountLabel(accountName);
    decorateAll();
    refreshAllViews();
  }

  async function loadStore() {
    const det = detectBossAccount();
    accountKey = det.key;
    accountName = det.name;
    const r = await storageGet([
      'zdtd_profiles', 'zdtd_active_profile', 'zdtd_settings',
      CACHE_KEY, APPLIED_KEY, DAILY_KEY, ACCOUNTS_KEY, 'zdtd_ui_collapsed'
    ]);
    const norm = normalizeStore(r);
    profiles = norm.profiles;
    activeProfileId = norm.activeProfileId;
    const active = profiles.find((p) => p.id === activeProfileId) || profiles[0];
    settings = { ...DEFAULT_PROFILE_SETTINGS, ...active.settings };

    cache = r[CACHE_KEY] || {};
    const now = Date.now();
    for (const k of Object.keys(cache)) {
      const ttl = cache[k].text ? CACHE_TTL : UNKNOWN_TTL;
      if (now - cache[k].t > ttl) delete cache[k];
    }

    applyAccountRecord(r);
    storageSet({ [LAST_ACC_KEY]: { key: accountKey, name: accountName } });
    return { collapsed: !!r.zdtd_ui_collapsed };
  }

  function saveStore() {
    const active = profiles.find((p) => p.id === activeProfileId);
    if (active) active.settings = { ...settings };
    return storageSet({
      zdtd_profiles: profiles,
      zdtd_active_profile: activeProfileId,
      zdtd_settings: settings // 保持向后兼容
    });
  }

  let cacheTimer = null;
  function saveCacheSoon() {
    if (!extAlive()) return;
    clearTimeout(cacheTimer);
    cacheTimer = setTimeout(() => { storageSet({ [CACHE_KEY]: cache }); }, 800);
  }

  async function saveAppliedState() {
    const r = await storageGet(ACCOUNTS_KEY);
    const accMap = { ...(r[ACCOUNTS_KEY] || {}) };
    accMap[accountKey] = { dailyApply: { ...dailyApply }, appliedMap: { ...appliedMap } };
    return storageSet({
      [ACCOUNTS_KEY]: accMap,
      [LAST_ACC_KEY]: { key: accountKey, name: accountName },
      [APPLIED_KEY]: appliedMap,
      [DAILY_KEY]: dailyApply
    });
  }

  // ---------------------------------------------------------------- 数据采集
  function upsertJob(data) {
    if (!data.id) return;
    const old = jobs.get(data.id);
    if (old) {
      for (const [k, v] of Object.entries(data)) {
        if (v !== undefined && v !== '' && v !== null && (old[k] === undefined || old[k] === '' || old.src === 'dom')) {
          old[k] = v;
        }
      }
      if (data.src === 'api') old.src = 'api';
      if (data.contacted) old.contacted = true;
    } else {
      jobs.set(data.id, {
        status: 'pending', activeRank: null, activeText: '',
        jd: '', contacted: false, applied: !!appliedMap[data.id],
        aiScore: null, aiReason: '', greeting: '',
        ...data
      });
    }
  }

  function fromApiItem(it) {
    return {
      src: 'api',
      id: it.encryptJobId,
      securityId: it.securityId,
      lid: it.lid,
      name: it.jobName,
      salary: it.salaryDesc,
      company: it.brandName,
      city: [it.cityName, it.areaDistrict, it.businessDistrict].filter(Boolean).join('·'),
      exp: it.jobExperience,
      degree: it.jobDegree,
      bossName: it.bossName,
      bossTitle: it.bossTitle,
      scale: it.brandScaleName,
      industry: it.brandIndustry,
      online: !!it.bossOnline,
      proxyJob: it.proxyJob === 1 || it.proxyJob === true,
      contacted: !!(it.contact || it.hasContact || it.isContact),
      skills: (it.skills || []).join('/'),
      encryptBossId: it.encryptBossId,
      brandLogo: it.brandLogo || '',
      bossAvatar: it.bossAvatar || ''
    };
  }

  window.addEventListener('message', (e) => {
    if (e.source !== window || !e.data || e.data.source !== 'zdtd-hook') return;
    if (e.data.type === 'joblist') {
      syncUrlSearchIfChanged();
      const isSearchPage = new URLSearchParams(location.search).has('query');
      const isRecommendApi = typeof e.data.url === 'string' && /\/pc\/recommend\/job\/list/.test(e.data.url);
      if (!(isSearchPage && isRecommendApi)) {
        if (typeof e.data.hasMore === 'boolean') apiHasMore = e.data.hasMore;
        if (typeof e.data.url === 'string' && e.data.url) {
          try {
            const u = new URL(e.data.url, location.origin);
            if (/^\/wapi\/zpgeek\//.test(u.pathname)) {
              lastListApiUrl = u.pathname + u.search;
              const p = Number(u.searchParams.get('page')) || 1;
              if (p > lastApiPage) lastApiPage = p;
            }
          } catch (err) { /* ignore */ }
        }
      }
      e.data.list.forEach((it) => upsertJob(fromApiItem(it)));
      scheduleDecorate();
      updateStats();
    } else if (e.data.type === 'activity' && e.data.id) {
      const prev = cache[e.data.id] || {};
      const contactedBy = { ...(prev.contactedBy || {}) };
      if (e.data.contacted) contactedBy[accountKey] = true;
      cache[e.data.id] = {
        text: e.data.activeText || prev.text || '',
        jd: e.data.jd || prev.jd || '',
        contactedBy,
        t: Date.now()
      };
      const j = jobs.get(e.data.id);
      if (j) {
        if (e.data.jd && !j.jd) j.jd = e.data.jd;
        if (e.data.contacted) j.contacted = true;
      }
      saveCacheSoon();
      scheduleDecorate();
    } else if (e.data.type === 'fetch-res' && e.data.reqId) {
      const cb = pendingFetch.get(e.data.reqId);
      if (cb) {
        pendingFetch.delete(e.data.reqId);
        cb(e.data);
      }
    }
  });
  window.postMessage({ source: 'zdtd-content', type: 'replay' }, window.location.origin);

  function jobIdFromHref(href) {
    const m = String(href || '').match(/job_detail\/([^/?#.]+)\.html/);
    return m ? m[1] : null;
  }

  function cardOf(a) {
    return a.closest('li.job-card-wrapper, li.job-card-box, li.job-card-item') || a.closest('li') || a.parentElement;
  }

  function scanDom() {
    const links = document.querySelectorAll('a[href*="/job_detail/"]');
    links.forEach((a) => {
      if (a.closest('#zdtd-panel')) return;
      const id = jobIdFromHref(a.getAttribute('href'));
      if (!id) return;
      const card = cardOf(a);
      if (!card) return;
      let securityId, lid;
      try {
        const u = new URL(a.href, location.origin);
        securityId = u.searchParams.get('securityId') || undefined;
        lid = u.searchParams.get('lid') || undefined;
      } catch (e) { /* ignore */ }
      const q = (sel) => { const el = card.querySelector(sel); return el ? el.textContent.trim() : ''; };
      const imgSrc = (sel) => { const el = card.querySelector(sel); return (el && el.getAttribute('src')) || ''; };
      const cardText = card.textContent || '';
      upsertJob({
        src: 'dom',
        id,
        securityId,
        lid,
        name: q('.job-name') || a.textContent.trim().slice(0, 40),
        salary: q('.salary, .job-salary'),
        company: q('.company-name, .boss-name, .company-text h3'),
        city: q('.job-area, .company-location'),
        online: !!card.querySelector('.boss-online-tag, .boss-online-icon'),
        contacted: /继续沟通/.test(cardText),
        brandLogo: imgSrc('.company-logo img, .brand-logo img, img[class*="logo"]'),
        bossAvatar: imgSrc('.boss-avatar img, .boss-info img, img[class*="avatar"]')
      });
    });
  }

  // ---------------------------------------------------------------- MAIN world 请求桥接 & BOSS 接口请求
  let fetchReqSeq = 0;
  const pendingFetch = new Map();

  function mainWorldFetch(url, { method = 'GET', body = null, contentType = '' } = {}) {
    return new Promise((resolve) => {
      const reqId = 'r_' + (++fetchReqSeq);
      const timer = setTimeout(() => {
        if (pendingFetch.has(reqId)) {
          pendingFetch.delete(reqId);
          resolve(null); // 超时回退到 content script 直接 fetch
        }
      }, 15000);
      pendingFetch.set(reqId, (res) => {
        clearTimeout(timer);
        resolve(res);
      });
      window.postMessage({ source: 'zdtd-content', type: 'fetch', reqId, url, method, body, contentType }, window.location.origin);
    });
  }

  function isSecurityResp(json) {
    if (!json) return false;
    return json.code === 35 || json.code === 36 || json.code === 37 || /异常|验证|安全|频繁/.test(json.message || '');
  }

  async function rawFetch(url, { method = 'GET', body = null, contentType = '' } = {}) {
    const bridged = await mainWorldFetch(url, { method, body, contentType });
    if (bridged && !bridged.error) {
      return { status: bridged.status, url: bridged.url || url, text: bridged.text || '' };
    }
    const headers = { 'X-Requested-With': 'XMLHttpRequest', Accept: 'application/json, text/plain, */*' };
    if (contentType) headers['Content-Type'] = contentType;
    const init = { method, credentials: 'include', headers };
    if (method === 'POST' && body != null) init.body = String(body);
    const res = await fetch(url, init);
    return { status: res.status, url: res.url, text: await res.text() };
  }

  async function bossRequest(url, method = 'GET', body = null, contentType = '') {
    const res = await rawFetch(url, { method, body, contentType });
    if (res.status === 403 || res.status === 429 || /security-check|verify/.test(res.url)) {
      throw new SecurityError(`HTTP ${res.status} / 跳转验证页`);
    }
    if (/安全验证|访问行为异常|verify-slider|security-check/.test(res.text.slice(0, 4000))) {
      throw new SecurityError('返回安全验证页面');
    }
    const json = JSON.parse(res.text);
    if (isSecurityResp(json)) {
      throw new SecurityError(`code=${json.code} ${json.message || '触发安全验证'}`);
    }
    return json;
  }

  async function viaDetailApi(job) {
    if (!job.securityId) return null;
    const url = `/wapi/zpgeek/job/detail.json?securityId=${encodeURIComponent(job.securityId)}&lid=${encodeURIComponent(job.lid || '')}`;
    const json = await bossRequest(url);
    if (json.code !== 0 || !json.zpData) return null;
    const zp = json.zpData;
    const b = zp.bossInfo || {};
    const ji = zp.jobInfo || {};
    const bc = zp.brandComInfo || {};
    const activeText = b.bossOnline ? '在线' : (b.activeTimeDesc || '');
    const jd = ji.postDescription || '';
    const contacted = !!(ji.contact || (zp.relationInfo && zp.relationInfo.contact));
    if (b.name && !job.bossName) job.bossName = b.name;
    if (b.title && !job.bossTitle) job.bossTitle = b.title;
    if ((b.tiny || b.avatar) && !job.bossAvatar) job.bossAvatar = b.tiny || b.avatar;
    if (bc.scaleName && !job.scale) job.scale = bc.scaleName;
    if (bc.logo && !job.brandLogo) job.brandLogo = bc.logo;
    if (!activeText && !jd) return null;
    return { activeText, jd, contacted };
  }

  async function viaCardApi(job) {
    if (!job.securityId) return null;
    const url = `/wapi/zpgeek/job/card.json?securityId=${encodeURIComponent(job.securityId)}&lid=${encodeURIComponent(job.lid || '')}`;
    const json = await bossRequest(url);
    if (json.code !== 0 || !json.zpData) return null;
    const c = json.zpData.jobCard || {};
    const activeText = (c.online || c.bossOnline) ? '在线' : (c.activeTimeDesc || '');
    const jd = c.postDescription || '';
    const contacted = !!c.contact;
    if (!activeText && !jd) return null;
    return { activeText, jd, contacted };
  }

  async function viaDetailHtml(job) {
    const qs = job.securityId ? `?lid=${encodeURIComponent(job.lid || '')}&securityId=${encodeURIComponent(job.securityId)}` : '';
    const res = await rawFetch(`/job_detail/${job.id}.html${qs}`);
    if (res.status === 403 || res.status === 429 || /security-check|verify/.test(res.url)) {
      throw new SecurityError(`HTTP ${res.status} / 跳转验证页`);
    }
    const html = res.text;
    const doc = new DOMParser().parseFromString(html, 'text/html');
    if (/安全验证|访问行为异常/.test(doc.title || '')) throw new SecurityError('详情页触发安全验证');
    let activeText = '';
    if (doc.querySelector('.boss-online-tag, .boss-online-icon')) {
      activeText = '在线';
    } else {
      const el = doc.querySelector('.boss-active-time, .active-time, [class*="active-time"]');
      if (el && el.textContent.trim()) {
        activeText = el.textContent.trim();
      } else {
        const m = html.match(/(刚刚活跃|今日活跃|3日内活跃|本周活跃|2周内活跃|本月活跃|2月内活跃|3月内活跃|近半年活跃|半年内活跃|半年前活跃)/);
        if (m) activeText = m[1];
      }
    }
    const jdEl = doc.querySelector('.job-sec-text, .job-detail-section .text, .detail-content');
    const jd = jdEl ? jdEl.textContent.trim() : '';
    const contacted = /继续沟通/.test(doc.querySelector('.btn-startchat, .op-btn-chat')?.textContent || '');
    return { activeText, jd, contacted };
  }

  async function fetchDetail(job, requireJd) {
    const c = cache[job.id];
    const cacheFresh = c && Date.now() - c.t < (c.text ? CACHE_TTL : UNKNOWN_TTL);
    const cacheHasJd = c && c.jd !== undefined && (c.jd !== '' || !requireJd);
    const cachedContacted = !!(c && (c.contactedBy ? c.contactedBy[accountKey] : (accountKey === 'default' && c.contacted)));
    if (cacheFresh && (!requireJd || cacheHasJd)) {
      return { text: c.text || '', jd: c.jd || '', contacted: cachedContacted, cached: true };
    }
    if (job.online && !requireJd) {
      return { text: '在线', jd: (c && c.jd) || job.jd || '', contacted: !!job.contacted, cached: true };
    }
    // 选「仅在线」且不需 JD 时，列表接口已提供 bossOnline=false，无需再发详情请求（零风控直筛）
    if (settings.maxActiveRank === 0 && !requireJd && !settings.keepUnknown && job.src === 'api' && !job.online) {
      return { text: '非在线', jd: (c && c.jd) || job.jd || '', contacted: !!job.contacted, cached: true };
    }

    let got = null;
    // 优先使用轻量的 card.json（与网页端点击卡片同源），减少触发 detail.json 高风控限流；默认不再自动抓 HTML 页面
    const channels = settings.allowHtmlFallback ? [viaCardApi, viaDetailApi, viaDetailHtml] : [viaCardApi, viaDetailApi];
    for (const fn of channels) {
      try {
        const res = await fn(job);
        if (res && (res.activeText || (requireJd && res.jd))) {
          got = res;
          if (!requireJd || res.jd) break;
        }
      } catch (e) {
        if (e instanceof SecurityError) throw e;
      }
    }
    const text = (got && got.activeText) || (job.online ? '在线' : '') || (c && c.text) || '';
    const jd = (got && got.jd) || (c && c.jd) || '';
    const contacted = !!((got && got.contacted) || job.contacted || cachedContacted);
    const contactedBy = { ...(c && c.contactedBy ? c.contactedBy : {}) };
    if (contacted) contactedBy[accountKey] = true;
    cache[job.id] = { text, jd, contactedBy, t: Date.now() };
    saveCacheSoon();
    return { text, jd, contacted, cached: false };
  }

  // ---------------------------------------------------------------- AI 后台桥接
  function callBackground(type, payload) {
    return new Promise((resolve) => {
      if (!extAlive()) {
        resolve({ ok: false, error: '插件已更新，请按 F5 刷新当前页面' });
        return;
      }
      try {
        chrome.runtime.sendMessage({ type, payload }, (res) => {
          try {
            if (chrome.runtime.lastError) {
              resolve({ ok: false, error: chrome.runtime.lastError.message });
            } else {
              resolve(res || { ok: false, error: '后台无响应' });
            }
          } catch (e) {
            resolve({ ok: false, error: '插件已更新，请按 F5 刷新当前页面' });
          }
        });
      } catch (e) {
        resolve({ ok: false, error: '插件已更新，请按 F5 刷新当前页面' });
      }
    });
  }

  function aiReady() {
    return !!(settings.aiBaseUrl && settings.aiModel);
  }

  function buildPromptVars(job) {
    return {
      resume: settings.resumeText || '（未填写个人简历）',
      jobName: job.name || '',
      company: job.company || '',
      salary: job.salary || '',
      exp: job.exp || '',
      degree: job.degree || '',
      city: job.city || '',
      jd: (job.jd || '（暂无职位描述）').slice(0, 1800)
    };
  }

  async function evaluateAiMatch(job) {
    if (!aiReady()) {
      addLog('warn', 'AI', '已启用 AI 匹配但未配置 Base URL 或模型，已跳过 AI 筛选');
      return { pass: true };
    }
    const prompt = renderTemplate(settings.aiMatchPrompt, buildPromptVars(job));
    const res = await callBackground('zdtd-ai-chat', {
      baseUrl: settings.aiBaseUrl,
      apiKey: settings.aiApiKey,
      model: settings.aiModel,
      messages: [{ role: 'user', content: prompt }],
      temperature: 0.2,
      maxTokens: 200
    });
    if (!res.ok) {
      addLog('warn', 'AI', `${job.name} 匹配评估失败：${res.error}`);
      return { pass: true }; // AI 故障不误杀
    }
    const parsed = parseAiMatchResponse(res.content);
    job.aiScore = parsed.score;
    job.aiReason = parsed.reason;
    if (parsed.score == null) {
      addLog('ai', 'AI', `${job.name}：无法解析评分（${parsed.reason}），默认放行`);
      return { pass: true };
    }
    const ok = parsed.score >= settings.aiMatchMinScore;
    addLog('ai', 'AI', `${job.name} @ ${job.company} → ${parsed.score}分（阈值 ${settings.aiMatchMinScore}）${parsed.reason ? ' · ' + parsed.reason : ''}`);
    if (!ok) {
      return { pass: false, category: 'AI匹配分不足', reason: `AI ${parsed.score}分<${settings.aiMatchMinScore}` };
    }
    return { pass: true };
  }

  async function generateGreeting(job, forceRegen) {
    if (job.greeting && !forceRegen) return job.greeting;
    if (!settings.aiGreetingEnabled || !aiReady()) {
      return settings.fallbackGreeting || DEFAULT_PROFILE_SETTINGS.fallbackGreeting;
    }
    if (!job.jd) {
      try {
        const d = await fetchDetail(job, true);
        if (d.jd) job.jd = d.jd;
      } catch (e) { /* ignore */ }
    }
    const prompt = renderTemplate(settings.aiGreetingPrompt, buildPromptVars(job));
    const res = await callBackground('zdtd-ai-chat', {
      baseUrl: settings.aiBaseUrl,
      apiKey: settings.aiApiKey,
      model: settings.aiModel,
      messages: [{ role: 'user', content: prompt }],
      temperature: 0.7,
      maxTokens: 300
    });
    if (!res.ok) {
      addLog('warn', 'AI', `${job.name} 招呼语生成失败（改用兜底话术）：${res.error}`);
      return settings.fallbackGreeting || DEFAULT_PROFILE_SETTINGS.fallbackGreeting;
    }
    const txt = cleanGreetingText(res.content);
    job.greeting = txt || settings.fallbackGreeting;
    addLog('ai', '招呼语', `已为 ${job.name} 生成个性化招呼语（${job.greeting.length}字）`);
    return job.greeting;
  }

  // ---------------------------------------------------------------- 自动投递（打招呼）
  function isHardQuotaLimit(msg) {
    const s = String(msg || '');
    return /已达.*上限|达到.*上限|今日已达|明日再试|明天再试|明天再来|明日再来|休息一下|已用完|还剩\s*0\s*次/.test(s) ||
      (/上限|沟通次数/.test(s) && !/还剩\s*[1-9]\d*\s*次|剩余\s*[1-9]\d*\s*次/.test(s));
  }

  function isSoftQuotaReminder(msg, info) {
    const s = String(msg || '');
    if (isHardQuotaLimit(s)) return false;
    if (/还剩\s*[1-9]\d*\s*次|剩余\s*[1-9]\d*\s*次/.test(s)) return true;
    if (/开聊提醒/.test(s) && (!info || info.blockLevel === 0 || info.blockLevel == null)) return true;
    return false;
  }

  function extractApplyDialogInfo(json) {
    const zp = (json && json.zpData) || {};
    const biz = zp.bizData || {};
    const dlg = biz.chatRemindDialog || zp.chatRemindDialog || biz.dialog || zp.dialog || null;
    const parts = [
      json && json.message,
      dlg && dlg.title,
      dlg && dlg.subTitle,
      dlg && dlg.content,
      dlg && dlg.desc,
      zp.toast,
      zp.stateDesc,
      zp.limitTips
    ].filter((x) => typeof x === 'string' && x.trim());
    const fullText = parts.join(' ');
    const blockLevel = dlg && dlg.blockLevel != null ? Number(dlg.blockLevel) : null;
    return { dlg, fullText, blockLevel };
  }

  function scanBossQuotaModal() {
    const ownPanel = document.getElementById('zdtd-panel');
    const ownPill = document.getElementById('zdtd-pill');
    const seen = new Set();
    const candidates = [
      ...document.querySelectorAll('.dialog-wrap, .dialog-container, .boss-popup__wrapper, .boss-dialog, .dialog-layer, .el-dialog__wrapper, [role="dialog"]')
    ];
    for (const el of document.body ? document.body.children : []) {
      if (candidates.includes(el)) continue;
      if (getComputedStyle(el).position === 'fixed') candidates.push(el);
    }

    for (const dlg of candidates) {
      if (!dlg || seen.has(dlg)) continue;
      seen.add(dlg);
      if (dlg.closest('#zdtd-panel, #zdtd-pill')) continue;
      if ((ownPanel && dlg.contains(ownPanel)) || (ownPill && dlg.contains(ownPill))) continue;
      const st = getComputedStyle(dlg);
      if (st.display === 'none' || st.visibility === 'hidden' || st.opacity === '0') continue;
      const rect = dlg.getBoundingClientRect();
      if (rect.width < 120 || rect.height < 60) continue;

      const txt = (dlg.innerText || dlg.textContent || '').replace(/\s+/g, ' ').trim();
      if (!txt || /安全中心|行为异常|滑块|验证码|登录|扫码/.test(txt)) continue;

      const isQuotaModal =
        /您今天已与\s*\d+\s*位BOSS沟通/.test(txt) ||
        (/温馨提示|沟通上限/.test(txt) && (/还剩\s*\d+\s*次沟通/.test(txt) || isHardQuotaLimit(txt)));
      if (!isQuotaModal) continue;

      const kind = isHardQuotaLimit(txt) ? 'hard' : (isSoftQuotaReminder(txt) ? 'soft' : 'none');
      if (kind === 'none') continue;

      const btns = [...dlg.querySelectorAll('button, a, .btn, .sure-btn, .confirm-btn, .boss-btn, [role="button"], span, .dialog-footer div')];
      let closeBtn = btns.find((b) => {
        const label = (b.textContent || '').replace(/\s+/g, '');
        if (!/^(好|好的|知道了|我知道了|确定|关闭|继续沟通|继续)$/.test(label)) return false;
        const bst = getComputedStyle(b);
        if (bst.display === 'none' || bst.visibility === 'hidden') return false;
        const br = b.getBoundingClientRect();
        return br.width > 0 && br.height > 0;
      });
      if (!closeBtn && kind === 'hard') {
        closeBtn = [...dlg.querySelectorAll('.icon-close, .close, [aria-label="Close"], [aria-label="关闭"]')].find((b) => {
          const bst = getComputedStyle(b);
          if (bst.display === 'none' || bst.visibility === 'hidden') return false;
          const br = b.getBoundingClientRect();
          return br.width > 0 && br.height > 0;
        });
      }
      let clicked = false;
      if (closeBtn) {
        closeBtn.click();
        clicked = true;
      }
      if (kind === 'hard') {
        addLog('warn', '上限', '检测到 BOSS 沟通上限弹窗（「您已达到沟通上限」），已停止投递' + (clicked ? '并关闭弹窗' : ''));
      } else if (clicked) {
        addLog('ai', '提示处理', '检测到 BOSS 余量提醒弹窗（「温馨提示」），已自动点击确认继续');
      }
      return { kind, clicked, text: txt };
    }
    return { kind: 'none', clicked: false, text: '' };
  }

  function findVisibleNativeChatBtn(pattern) {
    const nodes = document.querySelectorAll('.btn-startchat, .op-btn-chat, .job-detail-op a, .job-detail-op button, a[ka*="chat"], button');
    for (const el of nodes) {
      if (el.closest('#zdtd-slot, #zdtd-panel, #zdtd-pill')) continue;
      const txt = (el.textContent || '').replace(/\s+/g, '');
      if (!pattern.test(txt)) continue;
      const st = getComputedStyle(el);
      if (st.display === 'none' || st.visibility === 'hidden') continue;
      const r = el.getBoundingClientRect();
      if (r.width > 0 && r.height > 0) return el;
    }
    return null;
  }

  /**
   * BOSS 在第 120 次触发「开聊提醒」时，若纯接口重试仍被拦截，
   * 通过触发 BOSS 原生「立即沟通」弹出官方温馨提示并点击「好」，走 BOSS 官方确认回调。
   */
  async function acknowledgeViaNativeBossChat(job) {
    try {
      const link = [...document.querySelectorAll('a[href*="/job_detail/"]')]
        .find((a) => !a.closest('#zdtd-slot, #zdtd-panel') && jobIdFromHref(a.getAttribute('href')) === job.id);
      const card = link && cardOf(link);
      if (card) {
        card.click();
        await sleep(500);
      }
      const startBtn = findVisibleNativeChatBtn(/立即沟通/);
      if (!startBtn) return { acknowledged: false, appliedByNative: false, hardLimit: false };

      startBtn.click();
      for (let i = 0; i < 18; i++) {
        await sleep(200);
        const m = scanBossQuotaModal();
        if (m.kind === 'hard') return { acknowledged: false, appliedByNative: false, hardLimit: true, text: m.text };
        if (m.kind === 'soft' && m.clicked) {
          await sleep(750);
          const m2 = scanBossQuotaModal();
          if (m2.kind === 'hard') return { acknowledged: false, appliedByNative: false, hardLimit: true, text: m2.text };
          const appliedByNative = !!findVisibleNativeChatBtn(/继续沟通/);
          return { acknowledged: true, appliedByNative, hardLimit: false };
        }
        if (findVisibleNativeChatBtn(/继续沟通/)) {
          return { acknowledged: true, appliedByNative: true, hardLimit: false };
        }
      }
    } catch (e) { /* ignore */ }
    return { acknowledged: false, appliedByNative: false, hardLimit: false };
  }

  function ensureTodayCounter() {
    const td = todayKey();
    if (dailyApply.date !== td) dailyApply = { date: td, count: 0 };
  }

  async function applyToJob(job, isAuto) {
    ensureTodayCounter();
    if (dailyApply.count >= settings.dailyApplyLimit) {
      addLog('warn', '上限', `今日投递已达上限（${dailyApply.count}/${settings.dailyApplyLimit}），已停止自动投递`);
      return { ok: false, limitReached: true };
    }
    if (job.applied || appliedMap[job.id]) {
      job.applied = true;
      return { ok: true, skipped: true };
    }
    if (!job.securityId) {
      addLog('warn', '投递', `${job.name} 缺少 securityId，无法发起打招呼`);
      return { ok: false };
    }

    if (scanBossQuotaModal().kind === 'hard') {
      return { ok: false, limitReached: true, msg: 'BOSS 页面提示今日沟通已达上限' };
    }
    const url = `/wapi/zpgeek/friend/add.json?securityId=${encodeURIComponent(job.securityId)}&jobId=${encodeURIComponent(job.id)}&lid=${encodeURIComponent(job.lid || '')}`;
    const sendAdd = () => bossRequest(url, 'POST', 'sessionId=', 'application/x-www-form-urlencoded; charset=UTF-8');
    let json = await sendAdd();
    await sleep(300);
    let modalRes = scanBossQuotaModal();

    if (json.code !== 0) {
      const info = extractApplyDialogInfo(json);
      const fullMsg = info.fullText || json.message || `错误码 ${json.code}`;
      if (isHardQuotaLimit(fullMsg) || modalRes.kind === 'hard') {
        addLog('warn', '上限', `BOSS 返回沟通上限：${fullMsg}`);
        return { ok: false, limitReached: true, msg: fullMsg };
      }
      if (isSoftQuotaReminder(fullMsg, info)) {
        addLog('warn', '余量提醒', `${job.name} 触发 BOSS 阶段提醒（${fullMsg}），尝试自动确认并继续`);
        await sleep(350);
        modalRes = scanBossQuotaModal();
        if (modalRes.kind === 'hard') {
          return { ok: false, limitReached: true, msg: fullMsg };
        }
        await sleep(500);
        json = await sendAdd();
        await sleep(250);
        modalRes = scanBossQuotaModal();

        // 若纯接口重试仍返回「开聊提醒」，触发 BOSS 原生「立即沟通」→ 自动点击「好」完成官方确认
        if (json.code !== 0) {
          const info2 = extractApplyDialogInfo(json);
          const fullMsg2 = info2.fullText || json.message || '';
          if (modalRes.kind !== 'hard' && !isHardQuotaLimit(fullMsg2) && isSoftQuotaReminder(fullMsg2, info2)) {
            addLog('ai', '提示处理', '尝试通过 BOSS 原生「立即沟通」弹窗自动确认 120 次提醒…');
            const ack = await acknowledgeViaNativeBossChat(job);
            if (ack.hardLimit) {
              addLog('warn', '上限', `BOSS 返回沟通上限：${ack.text || fullMsg2}`);
              return { ok: false, limitReached: true, msg: ack.text || fullMsg2 };
            }
            if (ack.appliedByNative) {
              json = { code: 0 };
            } else if (ack.acknowledged) {
              await sleep(450);
              json = await sendAdd();
              await sleep(250);
              modalRes = scanBossQuotaModal();
            }
          }
        }
      }
    }

    if (json.code !== 0) {
      const info = extractApplyDialogInfo(json);
      const fullMsg = info.fullText || json.message || `错误码 ${json.code}`;
      if (isHardQuotaLimit(fullMsg) || modalRes.kind === 'hard') {
        addLog('warn', '上限', `BOSS 返回沟通上限：${fullMsg}`);
        return { ok: false, limitReached: true, msg: fullMsg };
      }
      if (isSoftQuotaReminder(fullMsg, info)) {
        const tip = `${fullMsg}（请在右侧任意岗位手动点一次「立即沟通」并在弹窗点「好」后继续）`;
        addLog('warn', '余量提醒', `${job.name} 触发开聊提醒仍未放行：${tip}`);
        return { ok: false, softReminder: true, msg: tip };
      }
      addLog('warn', '投递', `${job.name} 打招呼失败：${fullMsg}`);
      return { ok: false, msg: fullMsg };
    }

    job.applied = true;
    job.contacted = true;
    appliedMap[job.id] = Date.now();
    dailyApply.count++;
    await saveAppliedState();
    addLog('apply', '已投递', `${job.name} @ ${job.company}（${job.activeText || '在线'}）`);

    // 若启用自定义/AI 招呼语发送
    const gm = settings.greetingMode || 'default';
    if (gm === 'fill' || gm === 'auto_send') {
      const greetingText = await generateGreeting(job, false);
      if (greetingText) {
        await callBackground('zdtd-open-chat', {
          url: chatUrlForJob(job),
          active: gm === 'fill' || !isAuto,
          greeting: {
            jobName: job.name,
            company: job.company,
            text: greetingText,
            autoSend: gm === 'auto_send',
            autoCloseTab: gm === 'auto_send' && isAuto
          }
        });
      }
    }
    if (modalRes.kind === 'hard') {
      return { ok: true, limitReached: true, msg: '已达 BOSS 今日沟通上限（150位）' };
    }
    return { ok: true };
  }

  // ---------------------------------------------------------------- 主筛选/投递流水线
  function pendingJobs() {
    return [...jobs.values()].filter((j) => j.status === 'pending');
  }

  async function processJob(job, runCtx) {
    // 阶段 1：列表级基本筛选
    const r1 = evaluateBasic(job, settings, runCtx);
    if (!r1.pass) {
      job.status = 'fail';
      job.reason = r1.reason;
      incBreakdown(r1.category);
      addLog('fail', r1.category, `${job.name} @ ${job.company} — ${r1.reason}`);
      return { requested: false, applied: false };
    }

    // 阶段 2：拉取活跃度 & JD + 详情级筛选
    job.status = 'checking';
    decorateAll();
    const needJd = needsJdText(settings);
    const d = await fetchDetail(job, needJd);
    job.activeText = d.text || '未知';
    job.activeRank = parseActiveRank(d.text);
    if (d.jd) job.jd = d.jd;
    if (d.contacted) job.contacted = true;
    checkedCount++;

    const r2 = evaluateDetail(job, settings);
    if (!r2.pass) {
      job.status = 'fail';
      job.reason = r2.reason;
      incBreakdown(r2.category);
      addLog('fail', r2.category, `${job.name} @ ${job.company} — ${r2.reason}`);
      return { requested: !d.cached, applied: false };
    }

    // 阶段 3：可选 AI 岗位匹配度筛选
    if (settings.aiMatchEnabled) {
      ui.setStatus(`AI 评估匹配度：${job.name || ''}…`);
      const r3 = await evaluateAiMatch(job);
      if (!r3.pass) {
        job.status = 'fail';
        job.reason = r3.reason;
        incBreakdown(r3.category);
        return { requested: !d.cached, applied: false };
      }
    }

    // 通过全部筛选！
    job.status = 'pass';
    job.reason = '';
    if (job.company) runCtx.seenCompanies.add(job.company.toLowerCase());
    addLog('pass', job.activeText, `${job.name} @ ${job.company} (${job.salary || ''})`);

    // 阶段 4：自动投递模式
    let applied = false;
    if (settings.workMode === 'apply' && !stopFlag) {
      ui.setStatus(`自动打招呼：${job.name || ''}…`);
      const ar = await applyToJob(job, true);
      if (ar.limitReached) {
        stopFlag = true;
        if (runCtx) runCtx.stopReason = ar.msg ? `已达沟通上限（${ar.msg}），已自动停止投递` : '今日投递已达上限，已自动停止投递';
        if (ar.ok && !ar.skipped) applied = true;
      } else if (ar.ok && !ar.skipped) {
        applied = true;
      }
    }
    return { requested: !d.cached, applied };
  }

  async function fetchNextListPageViaApi() {
    if (!lastListApiUrl || apiHasMore === false) return false;
    const before = jobs.size;
    for (let attempt = 0; attempt < 3; attempt++) {
      if (stopFlag || apiHasMore === false) return jobs.size > before;
      const nextPage = (lastApiPage || 1) + 1;
      let nextUrl = '';
      try {
        const u = new URL(lastListApiUrl, location.origin);
        u.searchParams.set('page', String(nextPage));
        nextUrl = u.pathname + u.search;
      } catch (e) {
        return false;
      }
      if (attempt > 0 || before > 0) {
        await sleep(rand(600, 1100));
        if (stopFlag) return jobs.size > before;
      }
      const json = await bossRequest(nextUrl);
      if (!json || json.code !== 0 || !json.zpData) return jobs.size > before;
      lastApiPage = nextPage;
      const list = json.zpData.jobList || json.zpData.list;
      if (typeof json.zpData.hasMore === 'boolean') apiHasMore = json.zpData.hasMore;
      if (!Array.isArray(list) || !list.length) {
        apiHasMore = false;
        return jobs.size > before;
      }
      const prevN = jobs.size;
      list.forEach((it) => upsertJob(fromApiItem(it)));
      const added = jobs.size - prevN;
      updateStats();
      if (added > 0) {
        addLog('pass', '翻页', `接口加载第 ${nextPage} 页，新增 ${added} 个职位（累计 ${jobs.size} 个）`);
        return true;
      }
      if (apiHasMore === false) return false;
      await sleep(350);
    }
    return jobs.size > before;
  }

  async function loadMore() {
    scanBossQuotaModal();
    const before = jobs.size;
    const next = document.querySelector('.options-pages a .ui-icon-arrow-right');
    const nextA = next && next.closest('a');
    if (nextA && !nextA.classList.contains('disabled')) {
      nextA.click();
      for (let i = 0; i < 16; i++) {
        await sleep(500);
        scanDom();
        if (jobs.size > before) return true;
      }
      return false;
    }

    // 先尝试触发 BOSS 原生无限滚动（临时恢复被 hideUnmatched 隐藏的卡片占位，动态查找所有真实滚动祖先容器）
    document.documentElement.classList.add('zd-loading-more');
    const triggerScrollLoad = async () => {
      const cards = [...document.querySelectorAll('.job-card-box, .job-card-wrapper')].filter((c) => !c.closest('#zdtd-panel'));
      const lastCard = cards.length ? cards[cards.length - 1] : null;
      const scrollerSet = new Set([
        document.scrollingElement,
        ...document.querySelectorAll('.job-list-container, .rec-job-list, .job-list-box, .search-job-result, .page-jobs-main')
      ].filter(Boolean));
      for (let p = lastCard && lastCard.parentElement; p && p !== document.documentElement; p = p.parentElement) {
        if (p.scrollHeight > p.clientHeight + 20) scrollerSet.add(p);
      }
      const scrollers = [...scrollerSet];
      scrollers.forEach((el) => {
        if (el.scrollHeight > el.clientHeight) {
          el.scrollTop = Math.max(0, el.scrollHeight - el.clientHeight - 260);
        }
      });
      await sleep(100);
      scrollers.forEach((el) => {
        el.scrollTop = el.scrollHeight;
        el.dispatchEvent(new Event('scroll', { bubbles: true }));
      });
      window.scrollTo(0, document.documentElement.scrollHeight);
      window.dispatchEvent(new Event('scroll'));
      if (lastCard) {
        try { lastCard.scrollIntoView({ block: 'end' }); } catch (e) { /* ignore */ }
      }
    };

    try {
      await triggerScrollLoad();
      for (let i = 0; i < 6; i++) {
        if (stopFlag) return false;
        await sleep(380);
        scanDom();
        if (jobs.size > before) return true;
        if (i === 2) await triggerScrollLoad();
      }
    } finally {
      document.documentElement.classList.remove('zd-loading-more');
    }

    // 若 BOSS 原生 DOM 无限滚动未触发（例如前几页全部被隐藏或滚动监听未响应），直接用同源列表接口翻下一页
    if (!stopFlag && lastListApiUrl && apiHasMore !== false) {
      ui.setStatus(`自动翻页（接口加载第 ${(lastApiPage || 1) + 1} 页）…`);
      return await fetchNextListPageViaApi();
    }
    return false;
  }

  async function run() {
    if (running) return;
    running = true;
    hasScreenedCurrentSearch = true;
    stopFlag = false;
    checkedCount = 0;
    breakdown = {};
    jobs.forEach((j) => { j.status = 'pending'; j.reason = ''; });
    const runCtx = {
      seenCompanies: new Set(),
      appliedIds: new Set(Object.keys(appliedMap))
    };

    ui.renderRunButton(true, settings.workMode);
    ui.renderBreakdown(breakdown);
    ui.setStatus(settings.workMode === 'apply' ? '开始筛选并自动投递…' : '筛选中…');
    addLog('pass', '开始', `启动${settings.workMode === 'apply' ? '筛选+自动投递' : '筛选'}（活跃度≤${settings.maxActiveRank}，最多查 ${settings.maxJobs} 个）`);

    let netBurst = 0;
    async function maybeCooldown() {
      const limit = Number(settings.batchSize) || 0;
      const sec = Number(settings.batchCooldownSec) || 0;
      if (limit <= 0 || sec <= 0 || netBurst < limit) return;
      netBurst = 0;
      addLog('ai', '冷却', `已连续请求 ${limit} 次，暂停 ${sec} 秒降低风控风险`);
      for (let left = sec; left > 0 && !stopFlag; left--) {
        ui.setStatus(`防风控分段冷却中（${left}s 后继续）…`);
        await sleep(1000);
      }
    }

    try {
      syncUrlSearchIfChanged();
      scanDom();
      while (!stopFlag) {
        const list = pendingJobs();
        if (!list.length) {
          if (checkedCount >= settings.maxJobs) break;
          if (!settings.autoLoadMore || apiHasMore === false) break;
          ui.setStatus('加载更多职位…');
          const more = await loadMore();
          if (!more) { ui.setStatus('没有更多职位了'); break; }
          continue;
        }
        for (const job of list) {
          if (stopFlag) break;
          if (checkedCount >= settings.maxJobs) {
            job.status = 'skip';
            job.reason = '超出本轮检查上限';
            continue;
          }
          ui.setStatus(`检查活跃度 ${checkedCount + 1}/${settings.maxJobs}：${job.name || ''}`);
          const res = await processJob(job, runCtx);
          decorateAll();
          refreshAllViews();
          if (stopFlag) break;
          if (res.requested) netBurst++;
          if (res.applied) netBurst++;
          await maybeCooldown();
          if (stopFlag) break;
          if (res.applied) {
            await sleep(rand(settings.applyDelayMin, settings.applyDelayMax));
          } else if (res.requested) {
            await sleep(rand(settings.delayMin, settings.delayMax));
          }
        }
        if (checkedCount >= settings.maxJobs) break;
      }
      const passN = countBy('pass');
      if (stopFlag && runCtx.stopReason) {
        ui.setStatus(runCtx.stopReason, true);
        addLog('warn', '停止', runCtx.stopReason);
      } else {
        const finalMsg = stopFlag
          ? `已停止（采集 ${jobs.size} 个，查详情 ${checkedCount} 个，符合 ${passN} 个）`
          : `完成：采集 ${jobs.size} 个，查详情 ${checkedCount} 个，符合 ${passN} 个`;
        ui.setStatus(finalMsg);
        addLog('pass', '完成', finalMsg);
      }
    } catch (e) {
      if (e instanceof SecurityError) {
        jobs.forEach((j) => { if (j.status === 'checking') j.status = 'pending'; });
        const msg = `BOSS 触发访问验证（${e.message}，本轮已查 ${checkedCount} 个）。这通常受短时查详情总量或会话风控限制，建议：切为「仅在线」零详情直筛、每轮查 15~25 个并等待几分钟后重试。`;
        ui.setStatus(msg, true);
        addLog('warn', '风控', msg);
      } else {
        console.error('[zdtd]', e);
        ui.setStatus('出错：' + e.message, true);
        addLog('warn', '异常', e.message);
      }
    } finally {
      running = false;
      decorateAll();
      refreshAllViews();
      ui.renderRunButton(false, settings.workMode);
    }
  }

  function countBy(status) {
    let n = 0;
    jobs.forEach((j) => { if (j.status === status) n++; });
    return n;
  }

  function updateStats() {
    if (!ui) return;
    ensureTodayCounter();
    ui.renderStats({
      total: jobs.size,
      pass: countBy('pass'),
      fail: countBy('fail'),
      appliedToday: dailyApply.count,
      dailyLimit: settings.dailyApplyLimit,
      appliedTotal: Object.keys(appliedMap).length,
      checked: checkedCount,
      maxJobs: settings.maxJobs
    });
  }

  function refreshAllViews() {
    updateStats();
    if (!ui) return;
    const passed = [...jobs.values()].filter((j) => j.status === 'pass');
    // 筛选运行期间保持发现顺序尾部追加，不反复重排导致卡片跳动；结束或停止后再统一按活跃度排序
    if (!running) {
      passed.sort((a, b) => (a.activeRank ?? UNKNOWN_RANK) - (b.activeRank ?? UNKNOWN_RANK));
    }
    ui.renderResults(passed, jobUrl);
    ui.renderBreakdown(breakdown);
  }

  /** 规则变更时立即对已检查过的岗位做本地重算（0 网络请求，修改筛选规则立即可见） */
  function reevaluateCheckedJobs() {
    if (running) return;
    const hasEvaluated = [...jobs.values()].some((j) => j.status === 'pass' || j.status === 'fail');
    if (!hasEvaluated) return;
    const runCtx = { seenCompanies: new Set(), appliedIds: new Set(Object.keys(appliedMap)) };
    breakdown = {};
    for (const job of jobs.values()) {
      if (job.status !== 'pass' && job.status !== 'fail') continue;
      const r1 = evaluateBasic(job, settings, runCtx);
      if (!r1.pass) {
        job.status = 'fail';
        job.reason = r1.reason;
        incBreakdown(r1.category);
        continue;
      }
      if (job.activeRank == null) {
        job.status = 'pending';
        job.reason = '';
        continue;
      }
      const r2 = evaluateDetail(job, settings);
      if (!r2.pass) {
        job.status = 'fail';
        job.reason = r2.reason;
        incBreakdown(r2.category);
        continue;
      }
      if (settings.aiMatchEnabled && job.aiScore != null && job.aiScore < settings.aiMatchMinScore) {
        job.status = 'fail';
        job.reason = `AI ${job.aiScore}分 < ${settings.aiMatchMinScore}`;
        incBreakdown('AI 匹配度不足');
        continue;
      }
      job.status = 'pass';
      job.reason = '';
      if (job.company) runCtx.seenCompanies.add(job.company.toLowerCase());
    }
    decorateAll();
    refreshAllViews();
  }

  // ---------------------------------------------------------------- 页面卡片标记
  /** 筛选结束后若用户继续手动滚动加载了新卡片，零请求本地预筛 Stage1 与缓存活跃度，避免不符合规则的卡片裸露显示 */
  function quickFilterLatePendingJobs() {
    if (running || !hasScreenedCurrentSearch || !settings.hideUnmatched) return;
    const runCtx = { seenCompanies: new Set(), appliedIds: new Set(Object.keys(appliedMap)) };
    jobs.forEach((j) => {
      if (j.status === 'pass' && j.company) runCtx.seenCompanies.add(j.company.toLowerCase());
    });
    for (const job of jobs.values()) {
      if (job.status !== 'pending') continue;
      const r1 = evaluateBasic(job, settings, runCtx);
      if (!r1.pass) {
        job.status = 'fail';
        job.reason = r1.reason;
        continue;
      }
      const c = cache[job.id];
      const fresh = c && Date.now() - c.t < (c.text ? CACHE_TTL : UNKNOWN_TTL);
      if (fresh && c.text) {
        const cachedContacted = !!(c.contactedBy ? c.contactedBy[accountKey] : (accountKey === 'default' && c.contacted));
        if (cachedContacted) job.contacted = true;
        job.activeText = c.text;
        job.activeRank = parseActiveRank(c.text);
        if (c.jd && !job.jd) job.jd = c.jd;
        const r2 = evaluateDetail(job, settings);
        if (!r2.pass) {
          job.status = 'fail';
          job.reason = r2.reason;
        }
      }
    }
  }

  let decoTimer = null;
  function scheduleDecorate() {
    clearTimeout(decoTimer);
    decoTimer = setTimeout(() => {
      if (ui && ui.ensureMounted) ui.ensureMounted();
      syncDetectedAccount();
      scanDom();
      quickFilterLatePendingJobs();
      decorateAll();
      updateStats();
    }, 300);
  }

  function decorateAll() {
    const links = document.querySelectorAll('a[href*="/job_detail/"]');
    const seen = new Set();
    links.forEach((a) => {
      if (a.closest('#zdtd-panel')) return;
      const id = jobIdFromHref(a.getAttribute('href'));
      const card = cardOf(a);
      if (!id || !card || seen.has(card)) return;
      seen.add(card);
      const job = jobs.get(id);
      if (!job) return;
      card.classList.add('zd-card');
      card.classList.toggle('zd-pass', job.status === 'pass');
      card.classList.toggle('zd-fail', job.status === 'fail');
      card.classList.toggle('zd-hidden', settings.hideUnmatched && job.status === 'fail');
      let badge = card.querySelector('.zd-badge');
      const passLabel = `${job.activeText}${job.aiScore != null ? ` · AI ${job.aiScore}分` : ''}${job.applied ? ' · 已投递' : ''}`;
      const text = job.status === 'checking' ? '检测中…'
        : job.status === 'pass' ? passLabel
          : job.status === 'fail' ? `已筛除 · ${job.reason}`
            : (cache[id] && cache[id].text ? cache[id].text : (job.online ? '在线' : ''));
      if (!text) { if (badge) badge.remove(); return; }
      const tagList = card.querySelector('.tag-list, .job-tag-list');
      if (!badge) {
        badge = document.createElement('span');
        badge.className = 'zd-badge';
      }
      if (tagList) {
        badge.classList.add('zd-badge-inline');
        if (badge.parentNode !== tagList) tagList.appendChild(badge);
      } else {
        badge.classList.remove('zd-badge-inline');
        if (badge.parentNode !== card) card.appendChild(badge);
      }
      if (badge.textContent !== text) badge.textContent = text;
      if (badge.dataset.state !== job.status) badge.dataset.state = job.status;
      badge.dataset.applied = job.applied ? '1' : '0';
      const tier = job.activeRank != null && job.activeRank <= 2 ? 't0' : (job.activeRank === 3 ? 't3' : 't4');
      if (badge.dataset.tier !== tier) badge.dataset.tier = tier;
    });
  }

  new MutationObserver((muts) => {
    const relevant = muts.some((m) => m.addedNodes.length && m.target.closest &&
      !m.target.closest('#zdtd-panel, #zdtd-pill, .zd-badge') &&
      ![...m.addedNodes].every((n) => n.classList && n.classList.contains('zd-badge')));
    if (relevant) scheduleDecorate();
  }).observe(document.documentElement, { childList: true, subtree: true });

  // ---------------------------------------------------------------- CSV 导出
  function exportCsv() {
    const passed = [...jobs.values()]
      .filter((j) => j.status === 'pass')
      .sort((a, b) => (a.activeRank ?? UNKNOWN_RANK) - (b.activeRank ?? UNKNOWN_RANK));
    if (!passed.length) { ui.setStatus('暂无符合条件的职位可导出', true); return; }
    const rows = [['活跃度', 'AI评分', '已投递', '职位', '薪资', '公司', '规模', '地点', '经验', '学历', 'HR', 'HR职位', '链接']];
    passed.forEach((j) => rows.push([
      j.activeText, j.aiScore ?? '', j.applied ? '是' : '否',
      j.name, j.salary, j.company, j.scale, j.city, j.exp, j.degree,
      j.bossName, j.bossTitle, jobUrl(j)
    ]));
    const csv = '\ufeff' + rows.map((r) => r.map((v) => `"${String(v == null ? '' : v).replace(/"/g, '""')}"`).join(',')).join('\r\n');
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
    a.download = `boss_活跃职位_${settings.keyword || 'export'}_${todayKey()}.csv`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  }

  // ---------------------------------------------------------------- 构建 UI 与绑定回调
  function buildSearchUrl(kw, city) {
    const path = location.pathname.startsWith('/web/geek/jobs') ? '/web/geek/jobs' : '/web/geek/job';
    return `https://www.zhipin.com${path}?query=${encodeURIComponent(kw)}&city=${city}`;
  }

  function mountUI(collapsed) {
    if (ui) ui.destroy();
    ui = createPanelUI({
      onSettingsChange(target) {
        settings = ui.readSettings(settings);
        saveStore();
        reevaluateCheckedJobs();
        updateStats();
        if (target && target.classList && target.classList.contains('zd-hide')) decorateAll();
      },
      onModeVisualChange(workMode) {
        ui.renderRunButton(running, workMode);
      },
      onLogFilterChange() {
        ui.renderLogs(logs);
      },
      onProfileSwitch(id) {
        const found = profiles.find((p) => p.id === id);
        if (!found) return;
        activeProfileId = found.id;
        settings = { ...DEFAULT_PROFILE_SETTINGS, ...found.settings };
        ui.applySettings(settings, false);
        ui.renderProfiles(profiles, activeProfileId);
        saveStore();
        reevaluateCheckedJobs();
        decorateAll();
        updateStats();
        addLog('pass', '方案', `已切换配置方案「${found.name}」`);
      },
      onProfileAdd() {
        const name = window.prompt('输入新方案名称（将复制当前配置）：', `方案 ${profiles.length + 1}`);
        if (!name || !name.trim()) return;
        settings = ui.readSettings(settings);
        const np = createProfile(name.trim(), settings);
        profiles.push(np);
        activeProfileId = np.id;
        ui.renderProfiles(profiles, activeProfileId);
        saveStore();
        addLog('pass', '方案', `已新建方案「${np.name}」`);
      },
      onProfileRename() {
        const cur = profiles.find((p) => p.id === activeProfileId);
        if (!cur) return;
        const name = window.prompt('重命名当前方案：', cur.name);
        if (!name || !name.trim()) return;
        cur.name = name.trim();
        ui.renderProfiles(profiles, activeProfileId);
        saveStore();
      },
      onProfileDelete() {
        if (profiles.length <= 1) return;
        const cur = profiles.find((p) => p.id === activeProfileId);
        if (!cur || !window.confirm(`确定删除配置方案「${cur.name}」？`)) return;
        profiles = profiles.filter((p) => p.id !== activeProfileId);
        activeProfileId = profiles[0].id;
        settings = { ...DEFAULT_PROFILE_SETTINGS, ...profiles[0].settings };
        ui.renderProfiles(profiles, activeProfileId);
        ui.applySettings(settings, false);
        saveStore();
      },
      async onSearch() {
        settings = ui.readSettings(settings);
        await saveStore();
        if (!settings.keyword) { ui.setStatus('请先输入岗位名称', true); return; }
        await storageSet({ zdtd_autorun: Date.now() });
        location.href = buildSearchUrl(settings.keyword, settings.city);
      },
      onStartStop() {
        if (running) { stopFlag = true; ui.setStatus('正在停止…'); return; }
        settings = ui.readSettings(settings);
        saveStore();
        run();
      },
      onExport: exportCsv,
      async onAiTest() {
        settings = ui.readSettings(settings);
        await saveStore();
        ui.setAiTestMsg('正在测试连接…');
        const res = await callBackground('zdtd-ai-test', {
          baseUrl: settings.aiBaseUrl,
          apiKey: settings.aiApiKey,
          model: settings.aiModel
        });
        if (res.ok) {
          ui.setAiTestMsg(`连接成功（${res.latencyMs}ms）：${res.reply}`, true);
          addLog('ai', '测试', `AI 连接成功（${settings.aiModel}, ${res.latencyMs}ms）`);
        } else {
          ui.setAiTestMsg(`${res.error}`, false);
          addLog('warn', 'AI', `AI 连接失败：${res.error}`);
        }
      },
      async onJobGreeting(id, forceRegen) {
        const job = jobs.get(id);
        if (!job) return;
        settings = ui.readSettings(settings);
        ui.openGreetingDrawer(job, '', true);
        const text = await generateGreeting(job, !!forceRegen);
        ui.openGreetingDrawer(job, text, false);
      },
      async onSendDrawerGreeting(id, text) {
        const job = jobs.get(id);
        if (!job || !text.trim()) return;
        job.greeting = text.trim();
        await callBackground('zdtd-open-chat', {
          url: chatUrlForJob(job),
          active: true,
          greeting: { jobName: job.name, company: job.company, text: job.greeting, autoSend: false, autoCloseTab: false }
        });
      },
      async onJobApply(id) {
        const job = jobs.get(id);
        if (!job) return;
        settings = ui.readSettings(settings);
        try {
          const res = await applyToJob(job, false);
          if (res.ok) ui.setStatus(`已向「${job.name}」打招呼`);
          else if (res.msg) ui.setStatus(`打招呼失败：${res.msg}`, true);
        } catch (e) {
          if (e instanceof SecurityError) ui.setStatus('触发安全验证，请完成验证后重试', true);
          else ui.setStatus('打招呼出错：' + e.message, true);
        }
        decorateAll();
        refreshAllViews();
      },
      async onJobBlock(id) {
        const job = jobs.get(id);
        if (!job) return;
        const company = String(job.company || '').trim();
        if (!company) {
          ui.setStatus('该职位缺少公司名称，无法拉黑', true);
          return;
        }
        settings = ui.readSettings(settings);
        const existing = splitWords(settings.excludeCompanies);
        const low = company.toLowerCase();
        if (!existing.some((x) => x.toLowerCase() === low)) {
          existing.push(company);
          settings.excludeCompanies = existing.join(',');
          const inp = ui.$('.zd-exc-com');
          if (inp) inp.value = settings.excludeCompanies;
          await saveStore();
        }
        if (running) {
          jobs.forEach((j) => {
            const jc = String(j.company || '').trim().toLowerCase();
            if (jc && (jc === low || (settings.matchMode !== 'exact' && jc.includes(low)))) {
              if (j.status !== 'fail') {
                j.status = 'fail';
                j.reason = `排除公司「${company}」`;
                incBreakdown('排除公司');
              }
            }
          });
          decorateAll();
          refreshAllViews();
        } else {
          reevaluateCheckedJobs();
        }
        ui.setStatus(`已拉黑公司「${company}」，并加入公司名黑名单`);
        addLog('fail', '拉黑公司', `已将「${company}」加入公司名黑名单，后续不再展示`);
      },
      onClearLogs() {
        logs.length = 0;
        breakdown = {};
        ui.renderLogs(logs);
        ui.renderBreakdown(breakdown);
      },
      async onClearCache() {
        cache = {};
        await storageRemove(CACHE_KEY);
        jobs.forEach((j) => { j.status = 'pending'; j.activeText = ''; j.activeRank = null; j.jd = ''; });
        decorateAll();
        refreshAllViews();
        ui.setStatus('已清空活跃度与 JD 缓存');
      },
      async onResetDaily() {
        dailyApply = { date: todayKey(), count: 0 };
        await saveAppliedState();
        refreshAllViews();
        ui.setStatus('已清零今日投递计数（保留已投岗位去重记录）');
        addLog('pass', '计数', '已手动清零今日投递计数');
      },
      async onClearApplied() {
        appliedMap = {};
        dailyApply = { date: todayKey(), count: 0 };
        await saveAppliedState();
        jobs.forEach((j) => { j.applied = false; });
        decorateAll();
        refreshAllViews();
        ui.setStatus('已清空本地投递记录与今日计数');
        addLog('pass', '计数', '已手动清空本地投递记录与今日计数');
      },
      async onCheckUpdate() {
        ui.setUpdateChecking(true);
        ui.setStatus('正在检查 GitHub 最新版本…');
        const res = await callBackground('zdtd-check-update', { force: true });
        if (!res.ok) {
          ui.renderUpdateInfo(null);
          ui.setStatus(`检查更新失败：${res.error || '无法连接 GitHub'}`, true);
          return;
        }
        ui.renderUpdateInfo({ ...res, ignored: false });
        if (res.hasUpdate) {
          ui.setStatus(`发现新版本 v${res.remoteVersion}（当前 v${res.currentVersion}），可双击 update.bat 一键更新或下载 ZIP 覆盖`);
          addLog('ai', '更新', `发现 GitHub 新版本 v${res.remoteVersion}`);
        } else {
          ui.setStatus(`当前已是最新版本 v${res.currentVersion}`);
        }
      },
      async onIgnoreUpdate(version) {
        await callBackground('zdtd-ignore-update', { version });
      },
      onExportRules() {
        settings = ui.readSettings(settings);
        const active = profiles.find((p) => p.id === activeProfileId);
        const payload = exportRulesPayload(settings, active && active.name);
        const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json;charset=utf-8' });
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = `boss-rules-${todayKey()}.json`;
        a.click();
        setTimeout(() => URL.revokeObjectURL(a.href), 2000);
        ui.setRulesMsg(`已导出当前方案规则（${a.download}）`, true);
        addLog('pass', '规则', `已导出筛选规则：${a.download}`);
      },
      async onImportRules(rawText, fileName) {
        const res = parseImportedRules(rawText);
        if (!res.ok) {
          ui.setRulesMsg(`导入失败：${res.error}`, false);
          addLog('warn', '规则', `导入筛选规则失败：${res.error}`);
          return;
        }
        settings = { ...ui.readSettings(settings), ...res.rules };
        await saveStore();
        ui.applySettings(settings, true);
        reevaluateCheckedJobs();
        ui.setRulesMsg(`已导入 ${res.count} 项筛选规则${fileName ? `（${fileName}）` : ''}并自动保存`, true);
        addLog('pass', '规则', `已从${fileName ? `「${fileName}」` : '文件'}导入 ${res.count} 项筛选规则`);
      },
      async onResetRules() {
        settings = { ...ui.readSettings(settings), ...extractRuleSettings(DEFAULT_PROFILE_SETTINGS) };
        await saveStore();
        ui.applySettings(settings, true);
        reevaluateCheckedJobs();
        ui.setRulesMsg('已恢复为默认筛选规则并保存', true);
        addLog('pass', '规则', '已将当前方案筛选规则恢复为默认值');
      }
    });

    ui.renderProfiles(profiles, activeProfileId);
    ui.applySettings(settings, true);
    ui.setCollapsed(collapsed, false);
    ui.renderRunButton(running, settings.workMode);
    if (ui.setAccountLabel) ui.setAccountLabel(accountName);
    refreshAllViews();
    // 静默检查 GitHub 版本更新（6 小时缓存，不阻塞页面）
    callBackground('zdtd-check-update', { force: false }).then((res) => {
      if (ui && res && res.ok) ui.renderUpdateInfo(res);
    }).catch(() => {});
  }

  // popup 发来的指令与跨页同步
  if (extAlive()) {
    chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
      if (msg && msg.type === 'zdtd-start') {
        (async () => {
          if (running) {
            stopFlag = true;
            for (let i = 0; i < 40 && running; i++) await sleep(100);
          }
          const st = await loadStore();
          mountUI(false);
          ui.setCollapsed(false, true);
          if (!st.collapsed) ui.switchTab('dashboard');
          run();
        })();
        sendResponse({ ok: true });
      }
    });

    chrome.storage.onChanged.addListener((changes, area) => {
      if (area !== 'local') return;
      let changed = false;
      if (changes[ACCOUNTS_KEY]) {
        const accMap = changes[ACCOUNTS_KEY].newValue || {};
        const rec = accMap[accountKey];
        if (rec) {
          const td = todayKey();
          dailyApply = (rec.dailyApply && rec.dailyApply.date === td) ? rec.dailyApply : { date: td, count: 0 };
          appliedMap = rec.appliedMap || {};
          jobs.forEach((j) => { j.applied = !!appliedMap[j.id]; });
          changed = true;
        }
      } else {
        if (changes[DAILY_KEY]) {
          const v = changes[DAILY_KEY].newValue;
          dailyApply = (v && v.date === todayKey()) ? v : { date: todayKey(), count: 0 };
          changed = true;
        }
        if (changes[APPLIED_KEY]) {
          appliedMap = changes[APPLIED_KEY].newValue || {};
          jobs.forEach((j) => { j.applied = !!appliedMap[j.id]; });
          changed = true;
        }
      }
      if (changes.zdtd_update_cache || changes.zdtd_update_ignored) {
        storageGet(['zdtd_update_cache', 'zdtd_update_ignored']).then((st) => {
          if (ui && st.zdtd_update_cache) {
            const c = st.zdtd_update_cache;
            ui.renderUpdateInfo({
              ok: true,
              ...c,
              ignored: !!(c.hasUpdate && st.zdtd_update_ignored && c.remoteVersion === st.zdtd_update_ignored)
            });
          }
        });
      }
      if (changed) { decorateAll(); refreshAllViews(); }
    });
  }

  // ---------------------------------------------------------------- 启动
  (async function init() {
    const { collapsed } = await loadStore();
    mountUI(collapsed);
    scheduleDecorate();
    const r = await storageGet('zdtd_autorun');
    if (r.zdtd_autorun && Date.now() - r.zdtd_autorun < 60000) {
      await storageRemove('zdtd_autorun');
      ui.setCollapsed(false, false);
      ui.setStatus('等待页面加载职位…');
      for (let i = 0; i < 20 && jobs.size === 0; i++) { await sleep(500); scanDom(); }
      run();
    }
  })();
})();
