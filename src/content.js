// BOSS直聘 活跃度求职助手 —— 核心业务引擎（多方案 / 活跃度+JD+外包筛选 / AI 匹配与招呼语 / 自动投递 / 日志统计）
(function () {
  if (window.__zdtdContent) return;
  window.__zdtdContent = true;

  const {
    DEFAULT_PROFILE_SETTINGS, UNKNOWN_RANK, DEGREES, SCALES, EXPERIENCES, splitWords,
    parseActiveRank, createProfile, normalizeStore, sanitizeSettings, summarizeActiveRules, todayKey,
    renderTemplate, parseAiMatchResponse, cleanGreetingText,
    escapeRegex, sanitizeFilename, pruneCache, pruneAppliedMap,
    parseBossBlockUntil, humanDelayMs, nextRandomThreshold, jitterCooldownMs,
    extractRuleSettings, exportRulesPayload, parseImportedRules,
    extAlive, onExtInvalidated, storageGet, storageSet, storageRemove
  } = window.ZD;
  const {
    AI_MATCH_FAIL_CATEGORY, evaluateBasic, evaluateDetail, needsJdText,
    isHardQuotaLimit, isSoftQuotaReminder, extractApplyDialogInfo, sortPassedJobs
  } = window.ZDFilters;
  const { createPanelUI } = window.ZDUI;

  const CACHE_KEY = 'zdtd_active_cache';
  const APPLIED_KEY = 'zdtd_applied_ids';
  const DAILY_KEY = 'zdtd_daily_apply';
  const ACCOUNTS_KEY = 'zdtd_accounts_state';
  const LAST_ACC_KEY = 'zdtd_last_account';
  const RISK_LOCK_KEY = 'zdtd_risk_lock';
  const SAFETY_MUTE_KEY = 'zdtd_safety_mute_date';
  const CACHE_TTL = 4 * 60 * 60 * 1000;
  const UNKNOWN_TTL = 30 * 60 * 1000;

  /** @type {Map<string, any>} encryptJobId -> job */
  const jobs = new Map();
  let profiles = [];
  let activeProfileId = '';
  let settings = sanitizeSettings(DEFAULT_PROFILE_SETTINGS);
  let cache = {};
  let accountKey = 'default';
  let accountName = '';
  let riskLockUntil = 0;
  let riskLockReason = '';
  let safetyMutedToday = false;
  let safetyAutoOpened = false;
  let highLoadWarned = false;
  let appliedMap = {};        // { [jobId]: timestamp } (按当前登录 BOSS 账号独立隔离)
  let dailyApply = { date: todayKey(), count: 0 };

  let running = false;
  let stopFlag = false;
  let checkedCount = 0;
  let netCheckedCount = 0;
  let activeRunCtx = null;
  let apiHasMore = null;
  let lastListApiUrl = '';
  let lastApiPage = 0;
  let hasScreenedCurrentSearch = false;
  let lastSearchKey = currentSearchKey();

  // 结果列表客户端视图过滤/排序态
  let resultView = { query: '', sortBy: 'active', onlyUnapplied: false };

  // 并发锁与防竞态序号
  const applyingIds = new Set();
  let drawerReqSeq = 0;
  let aiTesting = false;
  let lastStoreSig = '';
  let appliedWriteQueue = Promise.resolve();

  function computeStoreSig(profList, activeId) {
    try { return JSON.stringify({ profiles: profList, activeProfileId: activeId }); }
    catch (e) { return ''; }
  }

  const logs = [];
  let breakdown = {};
  let ui = null;

  class SecurityError extends Error {}

  // 可即时中断的延时（点击「停止」时毫秒级响应，无需干等 4~8 秒间隔）
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const stopWaiters = new Set();
  function waitOrStop(ms) {
    if (stopFlag || ms <= 0) return Promise.resolve();
    return new Promise((resolve) => {
      const done = () => {
        clearTimeout(timer);
        stopWaiters.delete(done);
        resolve();
      };
      const timer = setTimeout(done, ms);
      stopWaiters.add(done);
    });
  }
  function triggerStop() {
    stopFlag = true;
    for (const wake of [...stopWaiters]) wake();
  }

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
    if (ui && running) ui.renderBreakdown(breakdown);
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
    if (running) triggerStop();
    jobs.clear();
    checkedCount = 0;
    breakdown = {};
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

  window.addEventListener('popstate', () => {
    syncUrlSearchIfChanged();
  });

  // ---------------------------------------------------------------- 存储与账号隔离
  let contextLost = false;
  onExtInvalidated(() => {
    if (contextLost) return;
    contextLost = true;
    triggerStop();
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
        if (el.closest('#zdtd-slot, #zdtd-panel, #zdtd-pill, #zdtd-toast-host')) continue;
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
      appliedMap = pruneAppliedMap(rec.appliedMap || {});
      dailyApply = (rec.dailyApply && rec.dailyApply.date === td) ? rec.dailyApply : { date: td, count: 0 };
    } else if (accountKey === 'default' || Object.keys(accMap).length === 0) {
      appliedMap = pruneAppliedMap((raw && raw[APPLIED_KEY]) || {});
      dailyApply = (raw && raw[DAILY_KEY] && raw[DAILY_KEY].date === td) ? raw[DAILY_KEY] : { date: td, count: 0 };
    } else {
      appliedMap = {};
      dailyApply = { date: td, count: 0 };
    }
    jobs.forEach((j) => {
      j.applied = !!appliedMap[j.id];
      j.contacted = !!j.siteContacted;
    });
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
      CACHE_KEY, APPLIED_KEY, DAILY_KEY, ACCOUNTS_KEY, 'zdtd_ui_collapsed', RISK_LOCK_KEY, SAFETY_MUTE_KEY
    ]);
    safetyMutedToday = (r[SAFETY_MUTE_KEY] || '') === todayKey();
    if (r[RISK_LOCK_KEY] && Number(r[RISK_LOCK_KEY].until) > Date.now()) {
      riskLockUntil = Number(r[RISK_LOCK_KEY].until);
      riskLockReason = String(r[RISK_LOCK_KEY].reason || '');
    }
    const norm = normalizeStore(r);
    profiles = norm.profiles;
    activeProfileId = norm.activeProfileId;
    const active = profiles.find((p) => p.id === activeProfileId) || profiles[0];
    settings = sanitizeSettings(active.settings);
    lastStoreSig = computeStoreSig(profiles, activeProfileId);

    cache = pruneCache(r[CACHE_KEY] || {}, { ttlMs: CACHE_TTL, unknownTtlMs: UNKNOWN_TTL });
    applyAccountRecord(r);
    storageSet({ [LAST_ACC_KEY]: { key: accountKey, name: accountName } });
    return { collapsed: !!r.zdtd_ui_collapsed };
  }

  function saveStore() {
    settings = sanitizeSettings(settings);
    const active = profiles.find((p) => p.id === activeProfileId);
    if (active) active.settings = { ...settings };
    lastStoreSig = computeStoreSig(profiles, activeProfileId);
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
    cacheTimer = setTimeout(() => {
      cache = pruneCache(cache, { ttlMs: CACHE_TTL, unknownTtlMs: UNKNOWN_TTL });
      storageSet({ [CACHE_KEY]: cache });
    }, 800);
  }

  function saveAppliedState() {
    const snapAccountKey = accountKey;
    const snapAccountName = accountName;
    const snapDaily = { ...dailyApply };
    const snapApplied = pruneAppliedMap(appliedMap);
    appliedMap = snapApplied;

    const job = appliedWriteQueue.then(async () => {
      const r = await storageGet(ACCOUNTS_KEY);
      const accMap = { ...(r[ACCOUNTS_KEY] || {}) };
      accMap[snapAccountKey] = { dailyApply: snapDaily, appliedMap: snapApplied };
      return storageSet({
        [ACCOUNTS_KEY]: accMap,
        [LAST_ACC_KEY]: { key: snapAccountKey, name: snapAccountName },
        [APPLIED_KEY]: snapApplied,
        [DAILY_KEY]: snapDaily
      });
    });
    appliedWriteQueue = job.catch(() => {});
    return job;
  }

  // ---------------------------------------------------------------- 数据采集
  function upsertJob(data) {
    if (!data || !data.id) return;
    const old = jobs.get(data.id);
    if (old) {
      for (const [k, v] of Object.entries(data)) {
        if (v !== undefined && v !== '' && v !== null && (old[k] === undefined || old[k] === '' || old.src === 'dom')) {
          old[k] = v;
        }
      }
      if (data.src === 'api') old.src = 'api';
      if (data.online) old.online = true;
      if (data.contacted) {
        old.contacted = true;
        old.siteContacted = true;
      }
    } else {
      jobs.set(data.id, {
        status: 'pending', activeRank: null, activeText: '',
        jd: '', contacted: false, siteContacted: !!data.contacted, applied: !!appliedMap[data.id],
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
      listActiveText: it.bossOnline ? '在线' : (it.activeTimeDesc || it.bossActiveTimeDesc || ''),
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
        jd: (e.data.jd || prev.jd || '').slice(0, 2600),
        contactedBy,
        t: Date.now()
      };
      const j = jobs.get(e.data.id);
      if (j) {
        if (e.data.jd && !j.jd) j.jd = e.data.jd;
        if (e.data.contacted) {
          j.contacted = true;
          j.siteContacted = true;
        }
        // 用户手动点击卡片触发 BOSS 原生 card.json 时，零额外请求实时完成该卡片核验
        if (hasScreenedCurrentSearch && !running && (j.status === 'pending' || j.status === 'skip')) {
          if (e.data.activeText) {
            j.activeText = e.data.activeText;
            j.activeRank = parseActiveRank(e.data.activeText);
          }
          const runCtx = { seenCompanies: new Set(), appliedIds: new Set(Object.keys(appliedMap)) };
          jobs.forEach((x) => { if (x.status === 'pass' && x.company) runCtx.seenCompanies.add(x.company.toLowerCase()); });
          const r1 = evaluateBasic(j, settings, runCtx);
          if (!r1.pass) {
            j.status = 'fail';
            j.reason = r1.reason;
          } else if (j.activeRank != null) {
            const r2 = evaluateDetail(j, settings);
            if (!r2.pass) {
              j.status = 'fail';
              j.reason = r2.reason;
            } else if (!settings.aiMatchEnabled) {
              j.status = 'pass';
              j.reason = '';
            }
          }
          decorateAll();
          refreshAllViews();
        }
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
    return a.closest('.job-card-wrapper, .job-card-box, .job-card-item, li[ka*="search_list"]') || a.closest('li') || a.parentElement;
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
      const tagTexts = [...card.querySelectorAll('.tag-list li, .job-tag-list li, .company-tag-list li, .tag-list span')]
        .map((el) => el.textContent.trim())
        .filter(Boolean);
      const exp = tagTexts.find((t) => EXPERIENCES.includes(t)) || '';
      const degree = tagTexts.find((t) => DEGREES.includes(t)) || '';
      const scale = tagTexts.find((t) => SCALES.includes(t)) || '';
      upsertJob({
        src: 'dom',
        id,
        securityId,
        lid,
        name: q('.job-name') || a.textContent.trim().slice(0, 40),
        salary: q('.salary, .job-salary'),
        company: q('.company-name, .boss-name, .company-text h3'),
        city: q('.job-area, .company-location'),
        exp,
        degree,
        scale,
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

  function mainWorldFetch(url, { method = 'GET', body = null, contentType = '', timeoutMs = 14000 } = {}) {
    return new Promise((resolve) => {
      const reqId = 'r_' + (++fetchReqSeq);
      const timer = setTimeout(() => {
        if (pendingFetch.has(reqId)) {
          pendingFetch.delete(reqId);
          resolve(null); // 超时回退到 content script 直接 fetch
        }
      }, timeoutMs + 1000);
      pendingFetch.set(reqId, (res) => {
        clearTimeout(timer);
        resolve(res);
      });
      window.postMessage(
        { source: 'zdtd-content', type: 'fetch', reqId, url, method, body, contentType, timeoutMs },
        window.location.origin
      );
    });
  }

  function isSecurityResp(json) {
    if (!json) return false;
    return json.code === 35 || json.code === 36 || json.code === 37 || /异常|验证|安全|频繁/.test(json.message || '');
  }

  async function rawFetch(url, { method = 'GET', body = null, contentType = '', timeoutMs = 14000 } = {}) {
    const bridged = await mainWorldFetch(url, { method, body, contentType, timeoutMs });
    if (bridged && !bridged.error) {
      return { status: bridged.status, url: bridged.url || url, text: bridged.text || '' };
    }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const headers = { 'X-Requested-With': 'XMLHttpRequest', Accept: 'application/json, text/plain, */*' };
      if (contentType) headers['Content-Type'] = contentType;
      const init = { method, credentials: 'include', headers, signal: controller.signal };
      if (method === 'POST' && body != null) init.body = String(body);
      const res = await fetch(url, init);
      return { status: res.status, url: res.url, text: await res.text() };
    } catch (e) {
      if (e && e.name === 'AbortError') throw new Error('BOSS 接口请求超时');
      throw e;
    } finally {
      clearTimeout(timer);
    }
  }

  async function bossRequest(url, method = 'GET', body = null, contentType = '') {
    const res = await rawFetch(url, { method, body, contentType });
    if (res.status === 403 || res.status === 429 || /security-check|verify/.test(res.url)) {
      throw new SecurityError(`HTTP ${res.status} / 跳转验证页`);
    }
    const headText = res.text.slice(0, 4000);
    if (/安全验证|访问行为异常|访问受限|暂时无法访问|限制访问|异常行为|verify-slider|security-check/.test(headText)) {
      const unlockTs = parseBossBlockUntil(headText);
      const err = new SecurityError('返回安全验证或访问受限页面');
      err.unlockUntil = unlockTs;
      throw err;
    }
    let json;
    try {
      json = JSON.parse(res.text);
    } catch (e) {
      throw new Error(`BOSS 接口返回非 JSON 响应 (HTTP ${res.status})`);
    }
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
    if (json.code !== 0 || !json.zpData || !json.zpData.jobCard) return null;
    const c = json.zpData.jobCard;
    const activeText = (c.online || c.bossOnline) ? '在线' : (c.activeTimeDesc || '');
    const jd = c.postDescription || '';
    const contacted = !!c.contact;
    return { activeText, jd, contacted, ok: true };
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
      return { text: c.text || '', jd: c.jd || '', contacted: cachedContacted, cached: true, reqCount: 0 };
    }
    if (job.online && !requireJd) {
      return { text: '在线', jd: (c && c.jd) || job.jd || '', contacted: !!job.contacted, cached: true, reqCount: 0 };
    }
    if (job.listActiveText && !requireJd) {
      return { text: job.listActiveText, jd: (c && c.jd) || job.jd || '', contacted: !!job.contacted, cached: true, reqCount: 0 };
    }
    // 选「仅在线」且不需 JD 时，列表接口已提供 bossOnline=false，无需再发详情请求（零风控直筛）
    if (settings.maxActiveRank === 0 && !requireJd && !settings.keepUnknown && job.src === 'api' && !job.online) {
      return { text: '非在线', jd: (c && c.jd) || job.jd || '', contacted: !!job.contacted, cached: true, reqCount: 0 };
    }

    let got = null;
    let reqCount = 0;
    // 优先使用轻量的 card.json（与网页端点击卡片同源），减少触发 detail.json 高风控限流；默认不再自动抓 HTML 页面
    const channels = settings.allowHtmlFallback ? [viaCardApi, viaDetailApi, viaDetailHtml] : [viaCardApi, viaDetailApi];
    for (let i = 0; i < channels.length; i++) {
      if (stopFlag) break;
      // 同一职位回退到第二个接口（如 detail.json）前插入随机间隔，杜绝 0ms 双连击触发 code=37
      if (i > 0 && reqCount > 0) {
        await waitOrStop(rand(900, 1600));
        if (stopFlag) break;
      }
      try {
        reqCount++;
        const res = await channels[i](job);
        if (res) {
          got = {
            activeText: res.activeText || (got && got.activeText) || '',
            jd: res.jd || (got && got.jd) || '',
            contacted: !!(res.contacted || (got && got.contacted))
          };
          // 若 card.json 已成功返回（含该 HR 本身未公开活跃度的情况），且无需 JD，不再补发高风控 detail.json
          if (!requireJd && (res.ok || res.activeText)) break;
          // 若已拿到明确活跃度且已不满足阈值，直接结束，不再浪费 detail.json 额度拉 JD
          if (res.activeText) {
            const rank = parseActiveRank(res.activeText);
            if (rank !== UNKNOWN_RANK && rank > settings.maxActiveRank) break;
          }
          if (requireJd && got.jd) break;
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
    cache[job.id] = { text, jd: jd.slice(0, 2600), contactedBy, t: Date.now() };
    saveCacheSoon();
    return { text, jd, contacted, cached: false, reqCount };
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
      return { pass: false, category: AI_MATCH_FAIL_CATEGORY, reason: `AI ${parsed.score}分<${settings.aiMatchMinScore}` };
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
      if (dlg.closest('#zdtd-panel, #zdtd-pill, #zdtd-toast-host')) continue;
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

  function dispatchHumanClick(el) {
    if (!el) return;
    try {
      const r = el.getBoundingClientRect();
      const x = r.left + r.width * (0.28 + Math.random() * 0.44);
      const y = r.top + r.height * (0.28 + Math.random() * 0.44);
      const base = { bubbles: true, cancelable: true, view: window, clientX: x, clientY: y, button: 0 };
      if (typeof PointerEvent === 'function') {
        el.dispatchEvent(new PointerEvent('pointerover', { ...base, pointerType: 'mouse' }));
        el.dispatchEvent(new PointerEvent('pointerenter', { ...base, bubbles: false, pointerType: 'mouse' }));
        el.dispatchEvent(new PointerEvent('pointermove', { ...base, pointerType: 'mouse' }));
      }
      el.dispatchEvent(new MouseEvent('mouseover', base));
      el.dispatchEvent(new MouseEvent('mouseenter', { ...base, bubbles: false }));
      el.dispatchEvent(new MouseEvent('mousemove', base));
      if (typeof PointerEvent === 'function') {
        el.dispatchEvent(new PointerEvent('pointerdown', { ...base, buttons: 1, pointerType: 'mouse' }));
      }
      el.dispatchEvent(new MouseEvent('mousedown', { ...base, buttons: 1 }));
      if (typeof PointerEvent === 'function') {
        el.dispatchEvent(new PointerEvent('pointerup', { ...base, buttons: 0, pointerType: 'mouse' }));
      }
      el.dispatchEvent(new MouseEvent('mouseup', { ...base, buttons: 0 }));
      el.click();
    } catch (e) {
      try { el.click(); } catch (_) { /* ignore */ }
    }
  }

  function dismissGreetSuccessModal() {
    const ownPanel = document.getElementById('zdtd-panel');
    const ownPill = document.getElementById('zdtd-pill');
    const seen = new Set();
    const candidates = [
      ...document.querySelectorAll('.dialog-wrap, .dialog-container, .boss-popup__wrapper, .boss-dialog, .dialog-layer, .el-dialog__wrapper, .greet-boss-dialog, [role="dialog"]')
    ];
    for (const el of document.body ? document.body.children : []) {
      if (candidates.includes(el)) continue;
      if (getComputedStyle(el).position === 'fixed') candidates.push(el);
    }
    for (const dlg of candidates) {
      if (!dlg || seen.has(dlg)) continue;
      seen.add(dlg);
      if (dlg.closest('#zdtd-panel, #zdtd-pill, #zdtd-toast-host')) continue;
      if ((ownPanel && dlg.contains(ownPanel)) || (ownPill && dlg.contains(ownPill))) continue;
      const st = getComputedStyle(dlg);
      if (st.display === 'none' || st.visibility === 'hidden' || st.opacity === '0') continue;
      const rect = dlg.getBoundingClientRect();
      if (rect.width < 120 || rect.height < 60) continue;
      const txt = (dlg.innerText || dlg.textContent || '').replace(/\s+/g, ' ').trim();
      if (!txt || /安全中心|行为异常|滑块|验证码|登录|扫码|沟通上限|温馨提示|位BOSS沟通/.test(txt)) continue;
      if (!/(留在此页|继续浏览|已向.*(?:打招呼|发送)|已发送招呼|沟通已发起|继续找工作)/.test(txt)) continue;

      const btns = [...dlg.querySelectorAll('button, a, .btn, .cancel-btn, .boss-btn, [role="button"], span')];
      let stayBtn = btns.find((b) => {
        const label = (b.textContent || '').replace(/\s+/g, '');
        if (!/^(留在此页|继续浏览|继续找工作|稍后再说|暂不|关闭)$/.test(label)) return false;
        const bst = getComputedStyle(b);
        if (bst.display === 'none' || bst.visibility === 'hidden') return false;
        const br = b.getBoundingClientRect();
        return br.width > 0 && br.height > 0;
      });
      if (!stayBtn) {
        stayBtn = [...dlg.querySelectorAll('.icon-close, .close, [aria-label="Close"], [aria-label="关闭"]')].find((b) => {
          const bst = getComputedStyle(b);
          if (bst.display === 'none' || bst.visibility === 'hidden') return false;
          const br = b.getBoundingClientRect();
          return br.width > 0 && br.height > 0;
        });
      }
      if (stayBtn) {
        dispatchHumanClick(stayBtn);
        return { dismissed: true, greeted: true };
      }
      return { dismissed: false, greeted: true };
    }
    return { dismissed: false, greeted: false };
  }

  function findVisibleNativeChatBtn(pattern, scope = document) {
    const root = scope || document;
    const nodes = root.querySelectorAll('.btn-startchat, .op-btn-chat, .job-detail-op a, .job-detail-op button, a[ka*="chat"], button');
    for (const el of nodes) {
      if (el.closest('#zdtd-slot, #zdtd-panel, #zdtd-pill, #zdtd-toast-host')) continue;
      const txt = (el.textContent || '').replace(/\s+/g, '');
      if (!pattern.test(txt)) continue;
      const st = getComputedStyle(el);
      if (st.display === 'none' || st.visibility === 'hidden') continue;
      const r = el.getBoundingClientRect();
      if (r.width > 0 && r.height > 0) return el;
    }
    return null;
  }

  function findNativeJobCard(job) {
    const links = [...document.querySelectorAll('a[href*="/job_detail/"]')];
    for (const a of links) {
      if (a.closest('#zdtd-slot, #zdtd-panel, #zdtd-pill, #zdtd-toast-host')) continue;
      if (jobIdFromHref(a.getAttribute('href')) !== job.id) continue;
      const card = cardOf(a);
      if (!card || card.classList.contains('zd-hidden')) continue;
      const st = getComputedStyle(card);
      if (st.display === 'none' || st.visibility === 'hidden') continue;
      const r = card.getBoundingClientRect();
      if (r.width > 0 && r.height > 0) return { link: a, card };
    }
    return null;
  }

  function findNativeDetailContainer() {
    const sels = ['.job-detail-box', '.job-detail-container', '.job-detail-area', '.job-detail-wrapper', '.detail-box'];
    for (const sel of sels) {
      for (const el of document.querySelectorAll(sel)) {
        if (el.closest('#zdtd-slot, #zdtd-panel, #zdtd-pill, #zdtd-toast-host')) continue;
        const st = getComputedStyle(el);
        if (st.display === 'none' || st.visibility === 'hidden') continue;
        const r = el.getBoundingClientRect();
        if (r.width > 200 && r.height > 120) return el;
      }
    }
    return null;
  }

  function detailMatchesJob(container, job) {
    if (!container || !job) return false;
    const links = container.querySelectorAll('a[href*="/job_detail/"]');
    for (const a of links) {
      if (jobIdFromHref(a.getAttribute('href')) === job.id) return true;
    }
    if (container.dataset && container.dataset.jobId === job.id) return true;
    const txt = (container.innerText || container.textContent || '').replace(/\s+/g, ' ');
    const nameKey = String(job.name || '').trim().slice(0, 12);
    const compKey = String(job.company || '').trim();
    if (nameKey && txt.includes(nameKey)) return true;
    if (compKey.length >= 2 && txt.includes(compKey)) return true;
    return false;
  }

  /**
   * 原生点击投递优先链路：
   * 1. 在列表 DOM 中定位该职位卡片并温和滚入视野，模拟鼠标点击展开右侧详情；
   * 2. 校验右侧详情确实切换到当前岗位后，随机停顿模拟阅读 JD；
   * 3. 点击原生「立即沟通」按钮，自动处理「留在此页」提示框与 120/150 次配额弹窗；
   * 4. 若卡片不在 DOM 或未找到匹配详情的原生按钮，返回 fallbackToApi=true 由调用方无缝兜底。
   */
  async function tryNativeApplyJob(job) {
    try {
      const found = findNativeJobCard(job);
      if (!found) return { attempted: false, fallbackToApi: true };
      const { card } = found;

      // 优先检查卡片内部是否直接自带可见的沟通按钮；否则走右侧分栏详情链路
      let btnScope = findVisibleNativeChatBtn(/立即沟通|继续沟通/, card) ? card : null;
      if (!btnScope) {
        const cr = card.getBoundingClientRect();
        if (cr.top < 80 || cr.bottom > window.innerHeight - 40) {
          card.scrollIntoView({ behavior: 'smooth', block: 'center' });
          await waitOrStop(rand(180, 340));
          if (stopFlag) return { attempted: true, ok: false, stopped: true };
        }
        // 避免直接点击带 target="_blank" 的 <a> 导致跳新标签，优先点卡片容器或非链接内容区
        const safeTarget = card.querySelector('.job-card-body, .job-info, .job-card-left') || card;
        const clickTarget = (safeTarget.tagName === 'A' && safeTarget.target === '_blank') ? card : safeTarget;
        dispatchHumanClick(clickTarget);

        for (let i = 0; i < 16; i++) {
          if (stopFlag) return { attempted: true, ok: false, stopped: true };
          await waitOrStop(150);
          const dc = findNativeDetailContainer();
          if (dc && detailMatchesJob(dc, job) && findVisibleNativeChatBtn(/立即沟通|继续沟通/, dc)) {
            btnScope = dc;
            break;
          }
        }
      }

      if (!btnScope) return { attempted: false, fallbackToApi: true };

      // 若原生按钮已是「继续沟通」，说明此前已沟通过，直接判定已投
      if (findVisibleNativeChatBtn(/继续沟通/, btnScope) && !findVisibleNativeChatBtn(/立即沟通/, btnScope)) {
        return { attempted: true, ok: true, alreadyContacted: true };
      }

      // 模拟真人打开右侧 JD 后自然阅读停顿再点击沟通
      const readMs = settings.applyDelayMin >= 2000 ? humanDelayMs(1200, 2600) : 120;
      await waitOrStop(readMs);
      if (stopFlag) return { attempted: true, ok: false, stopped: true };

      let startBtn = findVisibleNativeChatBtn(/立即沟通/, btnScope);
      if (!startBtn) return { attempted: false, fallbackToApi: true };

      dispatchHumanClick(startBtn);
      let softRetried = false;

      for (let i = 0; i < 20; i++) {
        if (stopFlag) return { attempted: true, ok: false, stopped: true };
        await waitOrStop(180);

        const liveBlock = detectLivePageBlock();
        if (liveBlock.blocked) {
          const err = new SecurityError(liveBlock.reason);
          err.unlockUntil = liveBlock.until;
          throw err;
        }

        const qm = scanBossQuotaModal();
        if (qm.kind === 'hard') {
          return { attempted: true, ok: false, limitReached: true, msg: qm.text };
        }
        if (qm.kind === 'soft' && qm.clicked) {
          await waitOrStop(650);
          const qm2 = scanBossQuotaModal();
          if (qm2.kind === 'hard') return { attempted: true, ok: false, limitReached: true, msg: qm2.text };
          const gm2 = dismissGreetSuccessModal();
          if (gm2.greeted || findVisibleNativeChatBtn(/继续沟通/, btnScope)) {
            return { attempted: true, ok: true };
          }
          if (!softRetried) {
            softRetried = true;
            startBtn = findVisibleNativeChatBtn(/立即沟通/, btnScope);
            if (startBtn) dispatchHumanClick(startBtn);
          }
          continue;
        }

        const gm = dismissGreetSuccessModal();
        if (gm.greeted) {
          return { attempted: true, ok: true };
        }
        if (findVisibleNativeChatBtn(/继续沟通/, btnScope)) {
          dismissGreetSuccessModal();
          return { attempted: true, ok: true };
        }
      }
      return { attempted: true, ok: false, fallbackToApi: true };
    } catch (e) {
      if (e instanceof SecurityError) throw e;
      return { attempted: false, fallbackToApi: true };
    }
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
    if (applyingIds.has(job.id)) {
      return { ok: true, skipped: true };
    }
    if (!job.securityId) {
      addLog('warn', '投递', `${job.name} 缺少 securityId，无法发起打招呼`);
      return { ok: false };
    }

    applyingIds.add(job.id);
    try {
      if (scanBossQuotaModal().kind === 'hard') {
        return { ok: false, limitReached: true, msg: 'BOSS 页面提示今日沟通已达上限' };
      }

      // 优先走原生点击链路（点卡片看详情 → 随机停顿 → 点原生「立即沟通」→ 自动「留在此页」）
      let applyVia = 'native';
      let modalRes = { kind: 'none', clicked: false, text: '' };
      let json = null;

      const nativeRes = await tryNativeApplyJob(job);
      if (nativeRes.stopped) {
        return { ok: false, stopped: true };
      }
      if (nativeRes.limitReached) {
        addLog('warn', '上限', `BOSS 返回沟通上限：${nativeRes.msg || '已达今日沟通上限'}`);
        return { ok: false, limitReached: true, msg: nativeRes.msg || '已达今日沟通上限' };
      }
      if (nativeRes.ok) {
        json = { code: 0 };
      } else {
        // 原生卡片不可见或页面未提供可匹配的原生按钮时，无缝回退同源接口
        applyVia = 'api';
        const url = `/wapi/zpgeek/friend/add.json?securityId=${encodeURIComponent(job.securityId)}&jobId=${encodeURIComponent(job.id)}&lid=${encodeURIComponent(job.lid || '')}`;
        const sendAdd = () => bossRequest(url, 'POST', 'sessionId=', 'application/x-www-form-urlencoded; charset=UTF-8');
        json = await sendAdd();
        await sleep(300);
        modalRes = scanBossQuotaModal();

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
      appliedMap[job.id] = Date.now();
      dailyApply.count++;
      await saveAppliedState();
      addLog('apply', '已投递', `${job.name} @ ${job.company}（${job.activeText || '在线'} · ${applyVia === 'native' ? '原生点击' : '接口兜底'}）`);

      // 若启用自定义/AI 招呼语发送
      const gm = settings.greetingMode || 'default';
      if (gm === 'fill' || gm === 'auto_send') {
        const greetingText = await generateGreeting(job, false);
        if (greetingText) {
          await callBackground('zdtd-open-chat', {
            url: chatUrlForJob(job),
            active: gm === 'fill' || !isAuto,
            greeting: {
              bossId: job.encryptBossId || '',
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
    } finally {
      applyingIds.delete(job.id);
    }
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
    const reqCount = d.reqCount || (d.cached ? 0 : 1);
    if (reqCount > 0) netCheckedCount += reqCount;

    const r2 = evaluateDetail(job, settings);
    if (!r2.pass) {
      job.status = 'fail';
      job.reason = r2.reason;
      incBreakdown(r2.category);
      addLog('fail', r2.category, `${job.name} @ ${job.company} — ${r2.reason}`);
      return { requested: !d.cached, reqCount, applied: false };
    }

    // 阶段 3：可选 AI 岗位匹配度筛选
    if (settings.aiMatchEnabled) {
      ui.setStatus(`AI 评估匹配度：${job.name || ''}…`);
      const r3 = await evaluateAiMatch(job);
      if (!r3.pass) {
        job.status = 'fail';
        job.reason = r3.reason;
        incBreakdown(r3.category);
        return { requested: !d.cached, reqCount, applied: false };
      }
    }

    // 通过全部筛选！
    job.status = 'pass';
    job.reason = '';
    if (job.company) runCtx.seenCompanies.add(job.company.toLowerCase());
    addLog('pass', job.activeText, `${job.name} @ ${job.company} (${job.salary || ''})`);

    // 阶段 4：自动投递模式（若本条刚发起过网络详情请求且非极速测试态，先自然停顿 1.8~3.6s 模拟阅读 JD）
    let applied = false;
    if (settings.workMode === 'apply' && !stopFlag) {
      if (reqCount > 0 && settings.applyDelayMin >= 2000) {
        await waitOrStop(humanDelayMs(1800, 3600));
        if (stopFlag) return { requested: !d.cached, reqCount, applied: false };
      }
      ui.setStatus(`自动打招呼：${job.name || ''}…`);
      const ar = await applyToJob(job, true);
      if (ar.limitReached) {
        triggerStop();
        if (runCtx) runCtx.stopReason = ar.msg ? `已达沟通上限（${ar.msg}），已自动停止投递` : '今日投递已达上限，已自动停止投递';
        if (ar.ok && !ar.skipped) applied = true;
      } else if (ar.ok && !ar.skipped) {
        applied = true;
      }
    }
    return { requested: !d.cached, reqCount, applied };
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
        await waitOrStop(rand(600, 1100));
        if (stopFlag) return jobs.size > before;
      }
      let json;
      try {
        json = await bossRequest(nextUrl);
      } catch (e) {
        if (e instanceof SecurityError) throw e;
        addLog('warn', '翻页', `接口翻页失败：${e.message || e}`);
        return jobs.size > before;
      }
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
      await waitOrStop(350);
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
        if (stopFlag) return false;
        await waitOrStop(500);
        scanDom();
        if (jobs.size > before) return true;
      }
      return false;
    }

    // 一次滚至实际列表底部。隐藏的职位始终保持隐藏，不临时撑高页面再收回。
    // 在工作台编辑时也不移动页面，仍可通过下方列表请求继续加载。
    const editing = ui?.panel.contains(document.activeElement) &&
      document.activeElement.matches('input:not([type=radio],[type=checkbox]), textarea, select');
    if (!editing) {
      const list = document.querySelector('.job-card-box, .job-card-wrapper, .job-card-item')?.parentElement
        || document.querySelector('.job-list-box') || document.querySelector('.rec-job-list, .job-list-container');
      let scroller = document.scrollingElement;
      for (let el = list; el && el !== document.body; el = el.parentElement) {
        if (el.scrollHeight > el.clientHeight && /^(auto|scroll)$/.test(getComputedStyle(el).overflowY)) {
          scroller = el;
          break;
        }
      }
      if (scroller) scroller.scrollTop = scroller.scrollHeight;
      const target = scroller === document.scrollingElement ? window : scroller;
      target.dispatchEvent(new Event('scroll', { bubbles: true }));
      for (let i = 0; i < 6; i++) {
        if (stopFlag) return false;
        await waitOrStop(380);
        scanDom();
        if (jobs.size > before) return true;
        if (i === 2) target.dispatchEvent(new Event('scroll', { bubbles: true }));
      }
    }

    // 若 BOSS 原生 DOM 无限滚动未触发（例如前几页全部被隐藏或滚动监听未响应），直接用同源列表接口翻下一页
    if (!stopFlag && lastListApiUrl && apiHasMore !== false) {
      ui.setStatus(`自动翻页（接口加载第 ${(lastApiPage || 1) + 1} 页）…`);
      return await fetchNextListPageViaApi();
    }
    return false;
  }

  function syncSafetyUI(extra) {
    if (!ui || typeof ui.renderSafetyState !== 'function') return;
    ensureTodayCounter();
    ui.renderSafetyState({
      lockUntil: riskLockUntil > Date.now() ? riskLockUntil : 0,
      reason: riskLockReason,
      appliedToday: dailyApply.count,
      dailyLimit: settings.dailyApplyLimit,
      applyDelayMin: settings.applyDelayMin,
      applyDelayMax: settings.applyDelayMax,
      ...(extra || {})
    });
  }

  function detectLivePageBlock() {
    try {
      const txt = String(document.body?.innerText || '').slice(0, 1200);
      if (/访问受限[\s\S]{0,120}(?:异常行为|限制访问|暂时无法访问)/.test(txt)) {
        const ts = parseBossBlockUntil(txt) || (Date.now() + 15 * 60 * 1000);
        return { blocked: true, until: ts, reason: '当前页面已触发 BOSS「访问受限」临时保护，请在解封时间后再继续操作，期间切勿频繁刷新。' };
      }
    } catch (e) { /* ignore */ }
    return { blocked: false, until: 0, reason: '' };
  }

  async function setRiskLock(untilTs, reason, persist) {
    riskLockUntil = Number(untilTs) || 0;
    riskLockReason = String(reason || '');
    if (persist && riskLockUntil > Date.now()) {
      await storageSet({ [RISK_LOCK_KEY]: { until: riskLockUntil, reason: riskLockReason } });
    }
    syncSafetyUI({ level: riskLockUntil > Date.now() ? 'danger' : 'ok' });
  }

  async function clearRiskLock() {
    riskLockUntil = 0;
    riskLockReason = '';
    await storageRemove([RISK_LOCK_KEY]);
    syncSafetyUI({ level: 'ok', lockUntil: 0, reason: '' });
  }

  async function run() {
    if (running) return;
    const liveBlock = detectLivePageBlock();
    if (liveBlock.blocked) {
      await setRiskLock(liveBlock.until, liveBlock.reason, true);
      ui.setStatus(liveBlock.reason, true);
      ui.openSafetyDialog({ level: 'danger', lockUntil: liveBlock.until, reason: liveBlock.reason });
      return;
    }
    if (riskLockUntil > Date.now()) {
      ui.openSafetyDialog({ level: 'danger', lockUntil: riskLockUntil, reason: riskLockReason });
      ui.setStatus('风控冷却锁定中，请查看防风控弹窗并等待解封后再试', true);
      return;
    }
    running = true;
    hasScreenedCurrentSearch = true;
    stopFlag = false;
    checkedCount = 0;
    netCheckedCount = 0;
    breakdown = {};
    jobs.forEach((j) => { j.status = 'pending'; j.reason = ''; });
    const runCtx = {
      seenCompanies: new Set(),
      appliedIds: new Set(Object.keys(appliedMap))
    };
    activeRunCtx = runCtx;

    ui.renderRunButton(true, settings.workMode);
    ui.renderBreakdown(breakdown);
    ui.setStatus(settings.workMode === 'apply' ? '开始筛选并自动投递…' : '筛选中…');
    addLog('pass', '开始', `启动${settings.workMode === 'apply' ? '筛选+自动投递' : '筛选'}（活跃度≤${settings.maxActiveRank}，最多查 ${settings.maxJobs} 个）`);

    let netBurst = 0;
    let nextBatchLimit = nextRandomThreshold(settings.batchSize, { minRatio: 0.7, maxRatio: 1.3, min: 3 });
    let applyBurst = 0;
    let nextApplyRestAt = rand(5, 12); // 每 5~11 次随机触发深冷却，杜绝固定 8 次周期特征
    let deepCooldownStage = 0;
    async function countdownWait(totalMs, labelFn) {
      const wholeSec = Math.floor(totalMs / 1000);
      const tailMs = totalMs % 1000;
      for (let left = wholeSec; left > 0 && !stopFlag; left--) {
        ui.setStatus(labelFn(left));
        await waitOrStop(1000);
      }
      if (!stopFlag && tailMs > 0) await waitOrStop(tailMs);
    }
    async function maybeCooldown() {
      const limit = Number(settings.batchSize) || 0;
      const baseSec = Number(settings.batchCooldownSec) || 0;
      if (limit <= 0 || baseSec <= 0) return;
      if (!nextBatchLimit || nextBatchLimit > Math.max(limit * 2, 10)) {
        nextBatchLimit = nextRandomThreshold(limit, { minRatio: 0.7, maxRatio: 1.3, min: 3 });
      }
      if (netBurst < nextBatchLimit) return;
      const usedBurst = netBurst;
      netBurst = 0;
      nextBatchLimit = nextRandomThreshold(limit, { minRatio: 0.7, maxRatio: 1.3, min: 3 });
      // 随本轮累计网络详情请求量阶梯加长冷却（>60 次 +50%，>120 次 +100%），并叠加随机浮动与毫秒尾数
      let sec = baseSec;
      if (netCheckedCount >= 120) {
        sec = Math.min(90, Math.round(baseSec * 2));
        if (deepCooldownStage < 2) {
          deepCooldownStage = 2;
          addLog('ai', '风控保护', `本轮已累计网络查详情 ${netCheckedCount} 次，自动加倍分段冷却基准至 ~${sec}s 降低环境异常风险`);
        }
      } else if (netCheckedCount >= 60) {
        sec = Math.min(60, Math.round(baseSec * 1.5));
        if (deepCooldownStage < 1) {
          deepCooldownStage = 1;
          addLog('ai', '风控保护', `本轮已累计网络查详情 ${netCheckedCount} 次，自动延长分段冷却基准至 ~${sec}s`);
        }
      }
      const coolMs = jitterCooldownMs(sec, { minRatio: 0.7, maxRatio: 1.35, minSec: 3, maxSec: 120 });
      addLog('ai', '冷却', `已连续请求 ${usedBurst} 次，随机暂停 ${(coolMs / 1000).toFixed(1)} 秒降低风控风险`);
      await countdownWait(coolMs, (left) => `防风控随机冷却中（${left}s 后继续，本轮网络请求 ${netCheckedCount} 次）…`);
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
          if (job.status !== 'pending') continue;
          if (checkedCount >= settings.maxJobs) {
            // 即使达到本轮详情上限，仍免费执行一阶段本地基础筛选，不让明显不符合的卡片裸露
            const r1 = evaluateBasic(job, settings, runCtx);
            if (!r1.pass) {
              job.status = 'fail';
              job.reason = r1.reason;
              incBreakdown(r1.category);
            } else {
              job.status = 'skip';
              job.reason = '超出本轮检查上限';
            }
            continue;
          }
          ui.setStatus(`检查活跃度 ${checkedCount + 1}/${Math.min(settings.maxJobs, Math.max(jobs.size, checkedCount + 1))}：${job.name || ''}`);
          const res = await processJob(job, runCtx);
          decorateAll();
          refreshAllViews();
          if (stopFlag) break;
          if (res.reqCount > 0) netBurst += res.reqCount;
          if (res.applied) {
            netBurst++;
            applyBurst++;
          }
          await maybeCooldown();
          if (stopFlag) break;
          // 连续自动投递每 5~11 次随机强制深冷却 45~90 秒（极速测试间隔 <2000ms 时跳过），模拟真人间歇沟通
          if (res.applied && settings.applyDelayMin >= 2000 && applyBurst >= nextApplyRestAt) {
            const usedApplies = applyBurst;
            applyBurst = 0;
            nextApplyRestAt = rand(5, 12);
            const restMs = Math.round((45 + Math.random() * 45) * 1000);
            addLog('ai', '防封休息', `已连续自动投递 ${usedApplies} 个，随机拟人休息 ${(restMs / 1000).toFixed(1)} 秒降低风控风险`);
            await countdownWait(restMs, (left) => `防封号随机休息中（${left}s 后继续自动投递）…`);
            if (stopFlag) break;
          }
          if (res.applied) {
            ensureTodayCounter();
            const loadFactor = dailyApply.count >= 100 ? 1.8 : (dailyApply.count >= 60 ? 1.45 : 1);
            if (loadFactor > 1 && !highLoadWarned) {
              highLoadWarned = true;
              addLog('ai', '防封降速', `今日已投递 ${dailyApply.count} 次，已自动放慢投递间隔（×${loadFactor}），建议分早中晚时段投递`);
            }
            await waitOrStop(humanDelayMs(settings.applyDelayMin, settings.applyDelayMax, {
              allowLongPause: settings.applyDelayMin >= 2000,
              loadFactor
            }));
          } else if (res.requested) {
            await waitOrStop(humanDelayMs(settings.delayMin, settings.delayMax, {
              allowLongPause: settings.delayMax >= 3000
            }));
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
        const explicitUntil = Number(e.unlockUntil) || 0;
        const softUntil = explicitUntil || (Date.now() + 15 * 60 * 1000);
        await setRiskLock(softUntil, msg, explicitUntil > Date.now());
        ui.openSafetyDialog({ level: 'danger', lockUntil: softUntil, reason: msg });
      } else {
        console.error('[zdtd]', e);
        ui.setStatus('出错：' + e.message, true);
        addLog('warn', '异常', e.message);
      }
    } finally {
      running = false;
      activeRunCtx = null;
      // 提前停止（如到达每日投递上限或触发风控）时，对剩余待处理卡片立即执行零请求本地预筛，避免已明确不符的卡片裸露
      quickFilterLatePendingJobs();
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
    const total = jobs.size;
    const pass = countBy('pass');
    const fail = countBy('fail');
    const skip = countBy('skip');
    const processed = pass + fail + skip;
    const completed = !running && hasScreenedCurrentSearch && total > 0 && processed >= total;
    ui.renderStats({
      total,
      pass,
      fail,
      processed,
      appliedToday: dailyApply.count,
      dailyLimit: settings.dailyApplyLimit,
      appliedTotal: Object.keys(appliedMap).length,
      checked: checkedCount,
      maxJobs: settings.maxJobs,
      running,
      completed,
      rulePills: summarizeActiveRules(settings)
    });
    syncSafetyUI();
  }

  function filterAndSortPassed(passed) {
    let list = passed;
    if (resultView.onlyUnapplied) {
      list = list.filter((j) => !j.applied);
    }
    const q = (resultView.query || '').trim().toLowerCase();
    if (q) {
      list = list.filter((j) =>
        (j.name || '').toLowerCase().includes(q) ||
        (j.company || '').toLowerCase().includes(q) ||
        (j.city || '').toLowerCase().includes(q) ||
        (j.bossName || '').toLowerCase().includes(q) ||
        (j.skills || '').toLowerCase().includes(q)
      );
    }
    // 筛选运行期间保持发现顺序尾部追加，不反复重排导致卡片跳动；结束或停止后再统一排序
    if (!running) {
      list = sortPassedJobs(list, resultView.sortBy);
    }
    return list;
  }

  function refreshAllViews() {
    updateStats();
    if (!ui) return;
    const allPassed = [...jobs.values()].filter((j) => j.status === 'pass');
    const visiblePassed = filterAndSortPassed(allPassed);
    ui.renderResults(visiblePassed, jobUrl, { totalPassed: allPassed.length, filtered: visiblePassed.length !== allPassed.length });
    ui.renderBreakdown(breakdown);
  }

  /** 规则变更时立即对已检查过的岗位做本地重算（0 网络请求，修改筛选规则立即可见） */
  function reevaluateCheckedJobs() {
    if (running) return;
    const hasEvaluated = [...jobs.values()].some((j) => j.status === 'pass' || j.status === 'fail');
    if (!hasEvaluated) return;
    const runCtx = { seenCompanies: new Set(), appliedIds: new Set(Object.keys(appliedMap)) };
    const needJd = needsJdText(settings);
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
      // 尝试用本地新鲜缓存或列表在线态补齐活跃度，无需重新发网
      if (job.activeRank == null) {
        const c = cache[job.id];
        const fresh = c && Date.now() - c.t < (c.text ? CACHE_TTL : UNKNOWN_TTL);
        if (fresh && c.text) {
          job.activeText = c.text;
          job.activeRank = parseActiveRank(c.text);
          if (c.jd && !job.jd) job.jd = c.jd;
        } else if (job.online && !needJd) {
          job.activeText = '在线';
          job.activeRank = 0;
        } else {
          job.status = 'pending';
          job.reason = '';
          continue;
        }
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
        job.reason = `AI ${job.aiScore}分<${settings.aiMatchMinScore}`;
        incBreakdown(AI_MATCH_FAIL_CATEGORY);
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
  /**
   * 零请求本地预筛：
   * - 筛选运行期间：对滚动新加载的 pending 卡片立即执行一阶段规则预筛，提前隐藏明显不符项（不等待详情轮询慢慢爬到末尾）
   * - 筛选停止/完成后：对继续向下滚动加载的新卡片及 skip 卡片，执行一阶段规则 + 缓存活跃度 +「仅在线」零请求直筛，杜绝越往下拉不符项越多
   */
  function quickFilterLatePendingJobs() {
    if (!hasScreenedCurrentSearch) return;
    const runCtx = running && activeRunCtx
      ? activeRunCtx
      : { seenCompanies: new Set(), appliedIds: new Set(Object.keys(appliedMap)) };
    if (!running) {
      jobs.forEach((j) => {
        if (j.status === 'pass' && j.company) runCtx.seenCompanies.add(j.company.toLowerCase());
      });
    }
    const needJd = needsJdText(settings);
    const onlineOnlyFast = settings.maxActiveRank === 0 && !needJd && !settings.aiMatchEnabled;
    let changed = false;

    for (const job of jobs.values()) {
      if (running) {
        if (job.status !== 'pending') continue;
        const r1 = evaluateBasic(job, settings, runCtx);
        if (!r1.pass) {
          job.status = 'fail';
          job.reason = r1.reason;
          incBreakdown(r1.category);
          addLog('fail', r1.category, `${job.name} @ ${job.company} — ${r1.reason}`);
          changed = true;
        }
        continue;
      }

      if (job.status !== 'pending' && job.status !== 'skip') continue;
      const r1 = evaluateBasic(job, settings, runCtx);
      if (!r1.pass) {
        job.status = 'fail';
        job.reason = r1.reason;
        changed = true;
        continue;
      }
      // 「仅在线」且无需 JD/AI 时，列表接口已提供在线态，下拉新卡片 0 请求 100% 即时判定
      if (onlineOnlyFast && job.src === 'api') {
        if (job.online) {
          job.activeText = '在线';
          job.activeRank = 0;
          job.status = 'pass';
          job.reason = '';
          if (job.company) runCtx.seenCompanies.add(job.company.toLowerCase());
          changed = true;
        } else if (!settings.keepUnknown) {
          job.activeText = '非在线';
          job.activeRank = UNKNOWN_RANK;
          job.status = 'fail';
          job.reason = '活跃度：非在线';
          changed = true;
        }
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
          changed = true;
        } else if (!settings.aiMatchEnabled && (!needJd || job.jd)) {
          job.status = 'pass';
          job.reason = '';
          if (job.company) runCtx.seenCompanies.add(job.company.toLowerCase());
          changed = true;
        }
      }
    }
    return changed;
  }

  let decoTimer = null;
  function scheduleDecorate() {
    clearTimeout(decoTimer);
    decoTimer = setTimeout(() => {
      syncUrlSearchIfChanged();
      if (ui && ui.ensureMounted) ui.ensureMounted();
      syncDetectedAccount().catch(() => {});
      scanDom();
      const changed = quickFilterLatePendingJobs();
      decorateAll();
      if (changed) refreshAllViews();
      else updateStats();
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
      const isUnscreened = hasScreenedCurrentSearch && !running && (job.status === 'pending' || job.status === 'skip');
      card.classList.add('zd-card');
      card.classList.toggle('zd-pass', job.status === 'pass');
      card.classList.toggle('zd-fail', job.status === 'fail');
      card.classList.toggle('zd-unscreened', isUnscreened);
      card.classList.toggle('zd-hidden', settings.hideUnmatched && job.status === 'fail');
      let badge = card.querySelector('.zd-badge');
      const passLabel = `${job.activeText}${job.aiScore != null ? ` · AI ${job.aiScore}分` : ''}${job.applied ? ' · 已投递' : ''}`;
      const text = job.status === 'checking' ? '检测中…'
        : job.status === 'pass' ? passLabel
          : job.status === 'fail' ? `已筛除 · ${job.reason}`
            : isUnscreened ? '待核验活跃度（点卡片或继续筛选）'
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
    const relevant = muts.some((m) => m.addedNodes.length && m.target && m.target.closest &&
      !m.target.closest('#zdtd-panel, #zdtd-pill, #zdtd-toast-host, .zd-badge') &&
      ![...m.addedNodes].every((n) => n.classList && n.classList.contains('zd-badge')));
    if (relevant) scheduleDecorate();
  }).observe(document.documentElement, { childList: true, subtree: true });

  // ---------------------------------------------------------------- CSV 导出
  function exportCsv() {
    const passed = sortPassedJobs([...jobs.values()].filter((j) => j.status === 'pass'), resultView.sortBy);
    if (!passed.length) {
      ui.setStatus('暂无符合条件的职位可导出', true);
      ui.showToast('暂无符合条件的职位可导出', { tone: 'warn' });
      return;
    }
    const rows = [['活跃度', 'AI评分', '已投递', '职位', '薪资', '公司', '规模', '地点', '经验', '学历', 'HR', 'HR职位', '链接']];
    passed.forEach((j) => rows.push([
      j.activeText, j.aiScore ?? '', j.applied ? '是' : '否',
      j.name, j.salary, j.company, j.scale, j.city, j.exp, j.degree,
      j.bossName, j.bossTitle, jobUrl(j)
    ]));
    const csv = '\ufeff' + rows.map((r) => r.map((v) => `"${String(v == null ? '' : v).replace(/"/g, '""')}"`).join(',')).join('\r\n');
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
    a.download = `boss_活跃职位_${sanitizeFilename(settings.keyword, 'export')}_${todayKey()}.csv`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
    ui.showToast(`已导出 ${passed.length} 个符合条件的职位 CSV`, { tone: 'ok' });
  }

  // ---------------------------------------------------------------- 构建 UI 与绑定回调
  function buildSearchUrl(kw, city) {
    const path = location.pathname.startsWith('/web/geek/jobs') ? '/web/geek/jobs' : '/web/geek/job';
    return `https://www.zhipin.com${path}?query=${encodeURIComponent(kw)}&city=${city}`;
  }

  const SPEED_PRESETS = {
    safeApply: {
      label: '防封安全投递',
      maxJobs: 40,
      delayMin: 3500,
      delayMax: 6500,
      batchSize: 8,
      batchCooldownSec: 30,
      applyDelayMin: 7000,
      applyDelayMax: 15000,
      dailyApplyLimit: 60,
      allowHtmlFallback: false
    },
    safe: { label: '保守稳健', maxJobs: 120, delayMin: 3000, delayMax: 5500, batchSize: 10, batchCooldownSec: 20, allowHtmlFallback: false },
    balanced: { label: '均衡推荐', maxJobs: 300, delayMin: 2200, delayMax: 4200, batchSize: 15, batchCooldownSec: 15, allowHtmlFallback: false },
    online: { label: '仅在线零风控', maxActiveRank: 0, maxJobs: 300, delayMin: 1200, delayMax: 2400, batchSize: 25, batchCooldownSec: 10, allowHtmlFallback: false }
  };

  function mountUI(collapsed) {
    if (ui) ui.destroy();
    ui = createPanelUI({
      onSettingsChange(target) {
        settings = sanitizeSettings(ui.readSettings(settings));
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
      onResultViewChange(patch) {
        resultView = { ...resultView, ...patch };
        refreshAllViews();
      },
      onApplySpeedPreset(presetKey) {
        const p = SPEED_PRESETS[presetKey];
        if (!p) return;
        const { label, ...patch } = p;
        settings = sanitizeSettings({ ...ui.readSettings(settings), ...patch });
        ui.applySettings(settings, false);
        saveStore();
        reevaluateCheckedJobs();
        updateStats();
        ui.showToast(`已应用「${label}」防风控节奏预设`, { tone: 'ok' });
        addLog('pass', '预设', `切换抓取节奏预设：${label}`);
      },
      async onClearRiskLock() {
        await clearRiskLock();
        ui.showToast('已解除风控冷却锁，建议降低单轮频率后运行', { tone: 'ok' });
        addLog('pass', '风控', '用户已手动解除风控冷却锁');
      },
      async onMuteSafetyToday(mute) {
        safetyMutedToday = !!mute;
        if (mute) await storageSet({ [SAFETY_MUTE_KEY]: todayKey() });
        else await storageRemove([SAFETY_MUTE_KEY]);
      },
      async onCopyLogs(filterLevel) {
        const list = filterLevel === 'all' ? logs : logs.filter((l) => l.level === filterLevel);
        if (!list.length) {
          ui.showToast('当前过滤条件下暂无日志可复制', { tone: 'warn' });
          return;
        }
        const text = list.map((l) => `[${l.time}] [${l.tag}] ${l.msg}`).join('\n');
        try {
          await navigator.clipboard.writeText(text);
          ui.showToast(`已复制 ${list.length} 条运行日志到剪贴板`, { tone: 'ok' });
        } catch (e) {
          const ta = document.createElement('textarea');
          ta.value = text;
          ta.style.cssText = 'position:fixed;left:-9999px';
          document.body.appendChild(ta);
          ta.select();
          document.execCommand('copy');
          ta.remove();
          ui.showToast(`已复制 ${list.length} 条运行日志到剪贴板`, { tone: 'ok' });
        }
      },
      onProfileSwitch(id) {
        const found = profiles.find((p) => p.id === id);
        if (!found) return;
        activeProfileId = found.id;
        settings = sanitizeSettings(found.settings);
        ui.applySettings(settings, false);
        ui.renderProfiles(profiles, activeProfileId);
        saveStore();
        reevaluateCheckedJobs();
        decorateAll();
        updateStats();
        ui.showToast(`已切换到配置方案「${found.name}」`, { tone: 'ok' });
        addLog('pass', '方案', `已切换配置方案「${found.name}」`);
      },
      onProfileAdd(name) {
        if (!name || !name.trim()) return;
        settings = sanitizeSettings(ui.readSettings(settings));
        const np = createProfile(name.trim(), settings);
        profiles.push(np);
        activeProfileId = np.id;
        ui.renderProfiles(profiles, activeProfileId);
        saveStore();
        ui.showToast(`已新建方案「${np.name}」`, { tone: 'ok' });
        addLog('pass', '方案', `已新建方案「${np.name}」`);
      },
      onProfileRename(name) {
        const cur = profiles.find((p) => p.id === activeProfileId);
        if (!cur) return;
        if (!name || !name.trim()) return;
        cur.name = name.trim();
        ui.renderProfiles(profiles, activeProfileId);
        saveStore();
        ui.showToast(`已重命名为「${cur.name}」`, { tone: 'ok' });
      },
      onProfileDelete() {
        if (profiles.length <= 1) return;
        const cur = profiles.find((p) => p.id === activeProfileId);
        if (!cur) return;
        profiles = profiles.filter((p) => p.id !== activeProfileId);
        activeProfileId = profiles[0].id;
        settings = sanitizeSettings(profiles[0].settings);
        ui.renderProfiles(profiles, activeProfileId);
        ui.applySettings(settings, false);
        saveStore();
        reevaluateCheckedJobs();
        decorateAll();
        updateStats();
        ui.showToast(`已删除方案「${cur.name}」`, { tone: 'info' });
      },
      async onSearch() {
        settings = sanitizeSettings(ui.readSettings(settings));
        await saveStore();
        if (!settings.keyword) {
          ui.setStatus('请先输入岗位名称', true);
          ui.$('.zd-kw')?.focus();
          return;
        }
        location.href = buildSearchUrl(settings.keyword, settings.city);
      },
      onStartStop() {
        if (running) {
          triggerStop();
          ui.setStatus('正在停止…');
          return;
        }
        settings = sanitizeSettings(ui.readSettings(settings));
        saveStore();
        run();
      },
      onExport: exportCsv,
      async onAiTest() {
        if (aiTesting) return;
        aiTesting = true;
        settings = sanitizeSettings(ui.readSettings(settings));
        await saveStore();
        ui.setAiTestMsg('正在测试连接…');
        ui.setAiTestBusy(true);
        try {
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
        } finally {
          aiTesting = false;
          ui.setAiTestBusy(false);
        }
      },
      async onJobGreeting(id, forceRegen) {
        const job = jobs.get(id);
        if (!job) return;
        const seq = ++drawerReqSeq;
        settings = sanitizeSettings(ui.readSettings(settings));
        ui.openGreetingDrawer(job, '', true);
        const text = await generateGreeting(job, !!forceRegen);
        if (seq !== drawerReqSeq || !ui.isDrawerOpenFor(job.id)) return;
        ui.openGreetingDrawer(job, text, false);
      },
      async onSendDrawerGreeting(id, text) {
        const job = jobs.get(id);
        if (!job || !text.trim()) return;
        job.greeting = text.trim();
        await callBackground('zdtd-open-chat', {
          url: chatUrlForJob(job),
          active: true,
          greeting: {
            bossId: job.encryptBossId || '',
            jobName: job.name,
            company: job.company,
            text: job.greeting,
            autoSend: false,
            autoCloseTab: false
          }
        });
        ui.showToast('已打开 BOSS 聊天窗口并准备自动填入招呼语', { tone: 'ok' });
      },
      async onJobApply(id) {
        const job = jobs.get(id);
        if (!job || applyingIds.has(id)) return;
        settings = sanitizeSettings(ui.readSettings(settings));
        ui.setCardApplying(id, true);
        try {
          const res = await applyToJob(job, false);
          if (res.ok && !res.skipped) {
            ui.setStatus(`已向「${job.name}」打招呼`);
            ui.showToast(`已向「${job.name}」发送打招呼`, { tone: 'ok' });
          } else if (res.msg) {
            ui.setStatus(`打招呼失败：${res.msg}`, true);
            ui.showToast(`打招呼失败：${res.msg}`, { tone: 'err' });
          }
        } catch (e) {
          if (e instanceof SecurityError) {
            ui.setStatus('触发安全验证，请完成验证后重试', true);
            ui.showToast('触发 BOSS 安全验证，请完成验证后重试', { tone: 'err' });
          } else {
            ui.setStatus('打招呼出错：' + e.message, true);
            ui.showToast('打招呼出错：' + e.message, { tone: 'err' });
          }
        } finally {
          ui.setCardApplying(id, false);
          decorateAll();
          refreshAllViews();
        }
      },
      async onJobBlock(id) {
        const job = jobs.get(id);
        if (!job) return;
        const company = String(job.company || '').trim();
        if (!company) {
          ui.setStatus('该职位缺少公司名称，无法拉黑', true);
          return;
        }
        settings = sanitizeSettings(ui.readSettings(settings));
        const prevExclude = settings.excludeCompanies;
        const existing = splitWords(settings.excludeCompanies);
        const entryTerm = settings.matchMode === 'regex' ? escapeRegex(company) : company;
        const low = entryTerm.toLowerCase();
        const companyLow = company.toLowerCase();
        const added = !existing.some((x) => x.toLowerCase() === low || x.toLowerCase() === companyLow);
        if (added) {
          existing.push(entryTerm);
          settings.excludeCompanies = existing.join(',');
          const inp = ui.$('.zd-exc-com');
          if (inp) inp.value = settings.excludeCompanies;
          ui.refreshFieldMeta();
          await saveStore();
        }
        if (running) {
          jobs.forEach((j) => {
            const jc = String(j.company || '').trim().toLowerCase();
            if (jc && (jc === companyLow || (settings.matchMode === 'fuzzy' && jc.includes(companyLow)))) {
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
        ui.showToast(`已拉黑「${company}」`, {
          tone: 'info',
          actionLabel: added ? '撤销' : '',
          onAction: added ? async () => {
            settings.excludeCompanies = prevExclude;
            const inp = ui.$('.zd-exc-com');
            if (inp) inp.value = prevExclude;
            ui.refreshFieldMeta();
            await saveStore();
            reevaluateCheckedJobs();
            ui.setStatus(`已撤销拉黑「${company}」`);
            addLog('pass', '撤销', `已将「${company}」移出公司名黑名单`);
          } : null
        });
      },
      onClearLogs() {
        logs.length = 0;
        breakdown = {};
        ui.renderLogs(logs);
        ui.renderBreakdown(breakdown);
        ui.showToast('已清空运行日志与统计', { tone: 'info' });
      },
      async onClearCache() {
        cache = {};
        await storageRemove(CACHE_KEY);
        jobs.forEach((j) => { j.status = 'pending'; j.activeText = ''; j.activeRank = null; j.jd = ''; });
        decorateAll();
        refreshAllViews();
        ui.setStatus('已清空活跃度与 JD 缓存');
        ui.showToast('已清空活跃度与 JD 缓存', { tone: 'info' });
      },
      async onResetDaily() {
        const prevDaily = { ...dailyApply };
        dailyApply = { date: todayKey(), count: 0 };
        await saveAppliedState();
        refreshAllViews();
        ui.setStatus('已清零今日投递计数（保留已投岗位去重记录）');
        addLog('pass', '计数', '已手动清零今日投递计数');
        if (prevDaily.count > 0) {
          ui.showToast(`已清零今日投递计数（原 ${prevDaily.count} 次）`, {
            tone: 'info',
            actionLabel: '撤销',
            onAction: async () => {
              dailyApply = prevDaily;
              await saveAppliedState();
              refreshAllViews();
              ui.setStatus('已恢复今日投递计数');
            }
          });
        }
      },
      async onClearApplied() {
        const prevMap = { ...appliedMap };
        const prevDaily = { ...dailyApply };
        const hadData = Object.keys(prevMap).length > 0 || prevDaily.count > 0;
        appliedMap = {};
        dailyApply = { date: todayKey(), count: 0 };
        await saveAppliedState();
        jobs.forEach((j) => {
          j.applied = false;
          j.contacted = !!j.siteContacted;
        });
        decorateAll();
        refreshAllViews();
        ui.setStatus('已清空本地投递记录与今日计数');
        addLog('pass', '计数', '已手动清空本地投递记录与今日计数');
        if (hadData) {
          ui.showToast('已清空本地投递记录与今日计数', {
            tone: 'info',
            actionLabel: '撤销',
            onAction: async () => {
              appliedMap = prevMap;
              dailyApply = prevDaily;
              await saveAppliedState();
              jobs.forEach((j) => {
      j.applied = !!appliedMap[j.id];
      j.contacted = !!j.siteContacted;
    });
              decorateAll();
              refreshAllViews();
              ui.setStatus('已恢复投递记录与今日计数');
            }
          });
        }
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
          ui.showToast(`当前已是最新版本 v${res.currentVersion}`, { tone: 'ok' });
        }
      },
      async onIgnoreUpdate(version) {
        await callBackground('zdtd-ignore-update', { version });
      },
      onExportRules() {
        settings = sanitizeSettings(ui.readSettings(settings));
        const active = profiles.find((p) => p.id === activeProfileId);
        const payload = exportRulesPayload(settings, active && active.name);
        const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json;charset=utf-8' });
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = `boss-rules-${todayKey()}.json`;
        a.click();
        setTimeout(() => URL.revokeObjectURL(a.href), 2000);
        ui.setRulesMsg(`已导出当前方案规则（${a.download}）`, true);
        ui.showToast(`已导出筛选规则：${a.download}`, { tone: 'ok' });
        addLog('pass', '规则', `已导出筛选规则：${a.download}`);
      },
      async onImportRules(rawText, fileName) {
        const res = parseImportedRules(rawText);
        if (!res.ok) {
          ui.setRulesMsg(`导入失败：${res.error}`, false);
          ui.showToast(`导入失败：${res.error}`, { tone: 'err' });
          addLog('warn', '规则', `导入筛选规则失败：${res.error}`);
          return;
        }
        const prevRules = extractRuleSettings(settings);
        settings = sanitizeSettings({ ...ui.readSettings(settings), ...res.rules });
        await saveStore();
        ui.applySettings(settings, true);
        reevaluateCheckedJobs();
        ui.setRulesMsg(`已导入 ${res.count} 项筛选规则${fileName ? `（${fileName}）` : ''}并自动保存`, true);
        addLog('pass', '规则', `已从${fileName ? `「${fileName}」` : '文件'}导入 ${res.count} 项筛选规则`);
        ui.showToast(`已导入 ${res.count} 项筛选规则`, {
          tone: 'ok',
          actionLabel: '撤销',
          onAction: async () => {
            settings = sanitizeSettings({ ...settings, ...prevRules });
            await saveStore();
            ui.applySettings(settings, true);
            reevaluateCheckedJobs();
            ui.setRulesMsg('已撤销规则导入', true);
          }
        });
      },
      async onResetRules() {
        const prevRules = extractRuleSettings(settings);
        settings = sanitizeSettings({ ...ui.readSettings(settings), ...extractRuleSettings(DEFAULT_PROFILE_SETTINGS) });
        await saveStore();
        ui.applySettings(settings, true);
        reevaluateCheckedJobs();
        ui.setRulesMsg('已恢复为默认筛选规则并保存', true);
        addLog('pass', '规则', '已将当前方案筛选规则恢复为默认值');
        ui.showToast('已恢复默认筛选规则', {
          tone: 'info',
          actionLabel: '撤销',
          onAction: async () => {
            settings = sanitizeSettings({ ...settings, ...prevRules });
            await saveStore();
            ui.applySettings(settings, true);
            reevaluateCheckedJobs();
            ui.setRulesMsg('已恢复撤销前的筛选规则', true);
          }
        });
      }
    });

    ui.renderProfiles(profiles, activeProfileId);
    ui.applySettings(settings, true);
    ui.setCollapsed(collapsed, false);
    ui.renderRunButton(running, settings.workMode);
    if (ui.setAccountLabel) ui.setAccountLabel(accountName);
    refreshAllViews();
    // 静默检查 GitHub 版本更新（10 分钟缓存，不阻塞页面）
    callBackground('zdtd-check-update', { force: false }).then((res) => {
      if (ui && res && res.ok) ui.renderUpdateInfo(res);
    }).catch(() => {});

    // 插件加载完成后自动弹出防风控提示弹窗（勾选「今日不再自动弹出」或收起态时跳过）
    if (!collapsed && !safetyAutoOpened && !safetyMutedToday) {
      safetyAutoOpened = true;
      setTimeout(() => {
        if (ui && typeof ui.openSafetyDialog === 'function') {
          const liveBlock = detectLivePageBlock();
          if (liveBlock.blocked) {
            setRiskLock(liveBlock.until, liveBlock.reason, true).catch(() => {});
          }
          syncSafetyUI();
          ui.openSafetyDialog();
        }
      }, 280);
    }
  }

  // popup 发来的指令与跨页同步
  if (extAlive()) {
    chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
      if (msg && msg.type === 'zdtd-start') {
        (async () => {
          if (running) {
            triggerStop();
            for (let i = 0; i < 40 && running; i++) await sleep(50);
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

      if (changes.zdtd_update_cache && changes.zdtd_update_cache.newValue && ui) {
        const nextUpd = changes.zdtd_update_cache.newValue;
        storageGet(['zdtd_update_ignored']).then((st) => {
          const ign = (st && st.zdtd_update_ignored) || '';
          if (ui) {
            ui.renderUpdateInfo({
              ok: true,
              ...nextUpd,
              ignored: !!(nextUpd.hasUpdate && ign && nextUpd.remoteVersion === ign)
            });
          }
        }).catch(() => {});
      }

      // 实时同步来自 Popup 或其他 BOSS 标签页的配置方案变更（基于快照签名精确去重，零时间窗竞态）
      if (changes.zdtd_profiles || changes.zdtd_active_profile) {
        storageGet(['zdtd_profiles', 'zdtd_active_profile', 'zdtd_settings']).then((st) => {
          const norm = normalizeStore(st);
          const nextSig = computeStoreSig(norm.profiles, norm.activeProfileId);
          if (nextSig && nextSig === lastStoreSig) return;
          lastStoreSig = nextSig;
          profiles = norm.profiles;
          activeProfileId = norm.activeProfileId;
          const active = profiles.find((p) => p.id === activeProfileId) || profiles[0];
          settings = sanitizeSettings(active.settings);
          if (ui) {
            ui.renderProfiles(profiles, activeProfileId);
            if (!running) {
              ui.applySettings(settings, false);
              reevaluateCheckedJobs();
              decorateAll();
              updateStats();
            }
          }
        }).catch(() => {});
      }

      if (changes[ACCOUNTS_KEY]) {
        const accMap = changes[ACCOUNTS_KEY].newValue || {};
        const rec = accMap[accountKey];
        if (rec) {
          const td = todayKey();
          dailyApply = (rec.dailyApply && rec.dailyApply.date === td) ? rec.dailyApply : { date: td, count: 0 };
          appliedMap = rec.appliedMap || {};
          jobs.forEach((j) => {
      j.applied = !!appliedMap[j.id];
      j.contacted = !!j.siteContacted;
    });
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
          jobs.forEach((j) => {
      j.applied = !!appliedMap[j.id];
      j.contacted = !!j.siteContacted;
    });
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
