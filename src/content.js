// BOSS直聘 活跃度求职助手 —— 核心业务引擎（多方案 / 活跃度+JD+外包筛选 / AI 匹配与招呼语 / 自动投递 / 日志统计）
(function () {
  if (window.__zdtdContent) return;
  window.__zdtdContent = true;

  const {
    DEFAULT_PROFILE_SETTINGS, UNKNOWN_RANK,
    parseActiveRank, createProfile, normalizeStore, todayKey,
    renderTemplate, parseAiMatchResponse, cleanGreetingText
  } = window.ZD;
  const { evaluateBasic, evaluateDetail, needsJdText } = window.ZDFilters;
  const { createPanelUI } = window.ZDUI;

  const CACHE_KEY = 'zdtd_active_cache';
  const APPLIED_KEY = 'zdtd_applied_ids';
  const DAILY_KEY = 'zdtd_daily_apply';
  const CACHE_TTL = 4 * 60 * 60 * 1000;
  const UNKNOWN_TTL = 30 * 60 * 1000;

  /** @type {Map<string, any>} encryptJobId -> job */
  const jobs = new Map();
  let profiles = [];
  let activeProfileId = '';
  let settings = { ...DEFAULT_PROFILE_SETTINGS };
  let cache = {};
  let appliedMap = {};        // { [jobId]: timestamp }
  let dailyApply = { date: todayKey(), count: 0 };

  let running = false;
  let stopFlag = false;
  let checkedCount = 0;
  let apiHasMore = null;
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
  async function loadStore() {
    const r = await chrome.storage.local.get([
      'zdtd_profiles', 'zdtd_active_profile', 'zdtd_settings',
      CACHE_KEY, APPLIED_KEY, DAILY_KEY, 'zdtd_ui_collapsed'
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

    appliedMap = r[APPLIED_KEY] || {};
    const td = todayKey();
    dailyApply = (r[DAILY_KEY] && r[DAILY_KEY].date === td) ? r[DAILY_KEY] : { date: td, count: 0 };
    return { collapsed: !!r.zdtd_ui_collapsed };
  }

  function saveStore() {
    const active = profiles.find((p) => p.id === activeProfileId);
    if (active) active.settings = { ...settings };
    return chrome.storage.local.set({
      zdtd_profiles: profiles,
      zdtd_active_profile: activeProfileId,
      zdtd_settings: settings // 保持向后兼容
    });
  }

  let cacheTimer = null;
  function saveCacheSoon() {
    clearTimeout(cacheTimer);
    cacheTimer = setTimeout(() => chrome.storage.local.set({ [CACHE_KEY]: cache }), 800);
  }

  function saveAppliedState() {
    return chrome.storage.local.set({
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
      if (typeof e.data.hasMore === 'boolean') apiHasMore = e.data.hasMore;
      e.data.list.forEach((it) => upsertJob(fromApiItem(it)));
      scheduleDecorate();
      updateStats();
    } else if (e.data.type === 'activity' && e.data.id) {
      const prev = cache[e.data.id] || {};
      cache[e.data.id] = {
        text: e.data.activeText || prev.text || '',
        jd: e.data.jd || prev.jd || '',
        contacted: !!(e.data.contacted || prev.contacted),
        t: Date.now()
      };
      const j = jobs.get(e.data.id);
      if (j) {
        if (e.data.jd && !j.jd) j.jd = e.data.jd;
        if (e.data.contacted) j.contacted = true;
      }
      saveCacheSoon();
      scheduleDecorate();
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

  // ---------------------------------------------------------------- BOSS 接口请求（详情 + 投递）
  function isSecurityResp(json) {
    if (!json) return false;
    return json.code === 35 || json.code === 36 || json.code === 37 || /异常|验证|安全|频繁/.test(json.message || '');
  }

  async function bossRequest(url, method = 'GET') {
    const res = await fetch(url, {
      method,
      credentials: 'include',
      headers: { 'X-Requested-With': 'XMLHttpRequest', Accept: 'application/json, text/plain, */*' }
    });
    if (res.status === 403 || res.status === 429 || /security-check|verify/.test(res.url)) {
      throw new SecurityError('触发安全验证');
    }
    const text = await res.text();
    if (/安全验证|访问行为异常|verify-slider|security-check/.test(text.slice(0, 4000))) {
      throw new SecurityError('触发安全验证');
    }
    const json = JSON.parse(text);
    if (isSecurityResp(json)) throw new SecurityError(json.message || '触发安全验证');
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
    const res = await fetch(`/job_detail/${job.id}.html${qs}`, { credentials: 'include' });
    if (res.status === 403 || res.status === 429 || /security-check|verify/.test(res.url)) {
      throw new SecurityError('触发安全验证');
    }
    const html = await res.text();
    const doc = new DOMParser().parseFromString(html, 'text/html');
    if (/安全验证|访问行为异常/.test(doc.title || '')) throw new SecurityError('触发安全验证');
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
    if (cacheFresh && (!requireJd || cacheHasJd)) {
      return { text: c.text || '', jd: c.jd || '', contacted: !!c.contacted, cached: true };
    }
    if (job.online && !requireJd) {
      return { text: '在线', jd: (c && c.jd) || job.jd || '', contacted: !!job.contacted, cached: true };
    }

    let got = null;
    for (const fn of [viaDetailApi, viaCardApi, viaDetailHtml]) {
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
    const contacted = !!((got && got.contacted) || job.contacted || (c && c.contacted));
    cache[job.id] = { text, jd, contacted, t: Date.now() };
    saveCacheSoon();
    return { text, jd, contacted, cached: false };
  }

  // ---------------------------------------------------------------- AI 后台桥接
  function callBackground(type, payload) {
    return new Promise((resolve) => {
      chrome.runtime.sendMessage({ type, payload }, (res) => {
        if (chrome.runtime.lastError) {
          resolve({ ok: false, error: chrome.runtime.lastError.message });
        } else {
          resolve(res || { ok: false, error: '后台无响应' });
        }
      });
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

    const url = `/wapi/zpgeek/friend/add.json?securityId=${encodeURIComponent(job.securityId)}&jobId=${encodeURIComponent(job.id)}&lid=${encodeURIComponent(job.lid || '')}`;
    let json;
    try {
      json = await bossRequest(url, 'POST');
    } catch (e) {
      if (e instanceof SecurityError) throw e;
      // 某些版本 friend/add.json 接收 GET
      json = await bossRequest(url, 'GET');
    }
    if (json.code !== 0) {
      const msg = json.message || `错误码 ${json.code}`;
      if (/上限|已达|明天再试|沟通次数/.test(msg)) {
        addLog('warn', '上限', `BOSS 返回沟通上限：${msg}`);
        return { ok: false, limitReached: true, msg };
      }
      addLog('warn', '投递', `${job.name} 打招呼失败：${msg}`);
      return { ok: false, msg };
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
      } else if (ar.ok && !ar.skipped) {
        applied = true;
      }
    }
    return { requested: !d.cached, applied };
  }

  async function loadMore() {
    const before = jobs.size;
    const next = document.querySelector('.options-pages a .ui-icon-arrow-right');
    const nextA = next && next.closest('a');
    if (nextA && !nextA.classList.contains('disabled')) {
      nextA.click();
    } else {
      const scrollers = [document.scrollingElement,
        ...document.querySelectorAll('.job-list-container, .rec-job-list, .job-list-box, .search-job-result')];
      scrollers.forEach((el) => { if (el) el.scrollTop = el.scrollHeight; });
      window.scrollTo(0, document.body.scrollHeight);
    }
    for (let i = 0; i < 16; i++) {
      await sleep(500);
      scanDom();
      if (jobs.size > before) return true;
    }
    return false;
  }

  async function run() {
    if (running) return;
    running = true;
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
          if (res.applied) {
            await sleep(rand(settings.applyDelayMin, settings.applyDelayMax));
          } else if (res.requested) {
            await sleep(rand(settings.delayMin, settings.delayMax));
          }
        }
        if (checkedCount >= settings.maxJobs) break;
      }
      const passN = countBy('pass');
      const finalMsg = stopFlag
        ? `已停止（已查 ${checkedCount} 个，符合 ${passN} 个）`
        : `完成：检查 ${checkedCount} 个，符合 ${passN} 个`;
      ui.setStatus(finalMsg);
      addLog('pass', '完成', finalMsg);
    } catch (e) {
      if (e instanceof SecurityError) {
        jobs.forEach((j) => { if (j.status === 'checking') j.status = 'pending'; });
        const msg = 'BOSS 触发了访问验证，已自动暂停。请手动完成验证后再继续，建议调大请求间隔。';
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
      checked: checkedCount,
      maxJobs: settings.maxJobs
    });
  }

  function refreshAllViews() {
    updateStats();
    if (!ui) return;
    const passed = [...jobs.values()]
      .filter((j) => j.status === 'pass')
      .sort((a, b) => (a.activeRank ?? UNKNOWN_RANK) - (b.activeRank ?? UNKNOWN_RANK));
    ui.renderResults(passed, jobUrl);
    ui.renderBreakdown(breakdown);
  }

  // ---------------------------------------------------------------- 页面卡片标记
  let decoTimer = null;
  function scheduleDecorate() {
    clearTimeout(decoTimer);
    decoTimer = setTimeout(() => { scanDom(); decorateAll(); updateStats(); }, 300);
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
      let badge = card.querySelector(':scope > .zd-badge');
      const passLabel = `${job.activeText}${job.aiScore != null ? ` · AI ${job.aiScore}分` : ''}${job.applied ? ' · 已投递' : ''}`;
      const text = job.status === 'checking' ? '检测中…'
        : job.status === 'pass' ? passLabel
          : job.status === 'fail' ? `已筛除 · ${job.reason}`
            : (cache[id] && cache[id].text ? cache[id].text : (job.online ? '在线' : ''));
      if (!text) { if (badge) badge.remove(); return; }
      if (!badge) {
        badge = document.createElement('span');
        badge.className = 'zd-badge';
        if (getComputedStyle(card).position === 'static') card.style.position = 'relative';
        card.appendChild(badge);
      }
      if (badge.textContent !== text) badge.textContent = text;
      if (badge.dataset.state !== job.status) badge.dataset.state = job.status;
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
        await chrome.storage.local.set({ zdtd_autorun: Date.now() });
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
      onClearLogs() {
        logs.length = 0;
        breakdown = {};
        ui.renderLogs(logs);
        ui.renderBreakdown(breakdown);
      },
      async onClearCache() {
        cache = {};
        await chrome.storage.local.remove(CACHE_KEY);
        jobs.forEach((j) => { j.status = 'pending'; j.activeText = ''; j.activeRank = null; j.jd = ''; });
        decorateAll();
        refreshAllViews();
        ui.setStatus('已清空活跃度与 JD 缓存');
      },
      async onClearApplied() {
        appliedMap = {};
        dailyApply = { date: todayKey(), count: 0 };
        await saveAppliedState();
        jobs.forEach((j) => { j.applied = false; });
        refreshAllViews();
        ui.setStatus('已清空本地投递记录');
      }
    });

    ui.renderProfiles(profiles, activeProfileId);
    ui.applySettings(settings, true);
    ui.setCollapsed(collapsed, false);
    ui.renderRunButton(running, settings.workMode);
    refreshAllViews();
  }

  // popup 发来的指令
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

  // ---------------------------------------------------------------- 启动
  (async function init() {
    const { collapsed } = await loadStore();
    mountUI(collapsed);
    scheduleDecorate();
    const r = await chrome.storage.local.get('zdtd_autorun');
    if (r.zdtd_autorun && Date.now() - r.zdtd_autorun < 60000) {
      await chrome.storage.local.remove('zdtd_autorun');
      ui.setCollapsed(false, false);
      ui.setStatus('等待页面加载职位…');
      for (let i = 0; i < 20 && jobs.size === 0; i++) { await sleep(500); scanDom(); }
      run();
    }
  })();
})();
