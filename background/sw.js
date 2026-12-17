// 后台 Service Worker：统一代理 AI（OpenAI 兼容格式）请求、GitHub 自动检查更新与聊天页按标签页隔离协同（规避网页 CSP/CORS）
try { importScripts('../src/common.js'); } catch (e) { /* standalone test fallback */ }

const GITHUB_REPO = 'GSCSD1/boss-activity-helper';
const GITHUB_BRANCH = 'main';
const UPDATE_CACHE_TTL = 10 * 60 * 1000;
const GREETING_TTL = 2 * 60 * 1000;
const GREETINGS_KEY = 'zdtd_pending_greetings';

const compareSemver = (self.ZD && self.ZD.compareSemver) || function fallbackCompareSemver(a, b) {
  const pa = String(a || '0').replace(/^v/i, '').split('.').map((x) => parseInt(x, 10) || 0);
  const pb = String(b || '0').replace(/^v/i, '').split('.').map((x) => parseInt(x, 10) || 0);
  const n = Math.max(pa.length, pb.length, 3);
  for (let i = 0; i < n; i++) {
    const da = pa[i] || 0;
    const db = pb[i] || 0;
    if (da !== db) return da > db ? 1 : -1;
  }
  return 0;
};

async function fetchJsonWithTimeout(url, headers, timeoutMs = 8000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { headers: headers || {}, cache: 'no-store', signal: controller.signal });
    const text = await res.text();
    let data = null;
    try { data = JSON.parse(text); } catch (e) { /* ignore */ }
    return { ok: res.ok, status: res.status, data };
  } finally {
    clearTimeout(timer);
  }
}

async function checkGithubUpdate({ force = false } = {}) {
  const currentVersion = (chrome.runtime.getManifest && chrome.runtime.getManifest().version) || '0.0.0';
  const stored = await chrome.storage.local.get(['zdtd_update_cache', 'zdtd_update_ignored']).catch(() => ({}));
  const ignoredVer = stored.zdtd_update_ignored || '';
  const cached = stored.zdtd_update_cache;

  if (!force && cached && cached.currentVersion === currentVersion &&
      Date.now() - (cached.checkedAt || 0) < UPDATE_CACHE_TTL) {
    return {
      ok: true,
      ...cached,
      ignored: !!(cached.hasUpdate && ignoredVer && cached.remoteVersion === ignoredVer),
      fromCache: true
    };
  }

  let remoteVersion = '';
  let releaseUrl = `https://github.com/${GITHUB_REPO}`;
  let zipUrl = `https://github.com/${GITHUB_REPO}/archive/refs/heads/${GITHUB_BRANCH}.zip`;
  let notes = '';
  let source = '';

  try {
    const rel = await fetchJsonWithTimeout(
      `https://api.github.com/repos/${GITHUB_REPO}/releases/latest`,
      { Accept: 'application/vnd.github+json' },
      8000
    );
    if (rel.ok && rel.data && rel.data.tag_name) {
      remoteVersion = String(rel.data.tag_name).replace(/^v/i, '').trim();
      releaseUrl = rel.data.html_url || releaseUrl;
      const zipAsset = Array.isArray(rel.data.assets)
        ? rel.data.assets.find((a) => /\.zip$/i.test(a.name || '') && a.browser_download_url)
        : null;
      zipUrl = (zipAsset && zipAsset.browser_download_url) || rel.data.zipball_url || zipUrl;
      notes = String(rel.data.body || '').replace(/\r/g, '').trim().slice(0, 240);
      source = 'release';
    }
  } catch (e) { /* 继续尝试网页重定向或 main 分支 manifest.json */ }

  // 若 api.github.com 触发共享代理 IP 60次/小时限流 (403)，通过 github.com/releases/latest 302 重定向零配额即时获取最新 Release tag
  if (!remoteVersion) {
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 8000);
      try {
        const res = await fetch(`https://github.com/${GITHUB_REPO}/releases/latest`, {
          method: 'HEAD',
          cache: 'no-store',
          redirect: 'follow',
          signal: controller.signal
        });
        const m = String((res && res.url) || '').match(/\/releases\/tag\/([^/?#]+)/i);
        if (m && m[1]) {
          const rawTag = decodeURIComponent(m[1]).trim();
          remoteVersion = rawTag.replace(/^v/i, '');
          releaseUrl = `https://github.com/${GITHUB_REPO}/releases/tag/${rawTag}`;
          zipUrl = `https://github.com/${GITHUB_REPO}/releases/download/${rawTag}/boss-activity-helper-${rawTag}.zip`;
          source = 'release-web';
        }
      } finally {
        clearTimeout(timer);
      }
    } catch (e) { /* 继续对比 main 分支 manifest.json */ }
  }

  // 同时检查 main 分支 manifest.json，避免忘记发 Release 时被旧 Release tag 卡住版本号
  let branchVersion = '';
  let branchSource = '';
  try {
    const apiManifest = await fetchJsonWithTimeout(
      `https://api.github.com/repos/${GITHUB_REPO}/contents/manifest.json?ref=${GITHUB_BRANCH}`,
      { Accept: 'application/vnd.github.raw+json' },
      8000
    );
    if (apiManifest.ok && apiManifest.data && apiManifest.data.version) {
      branchVersion = String(apiManifest.data.version).replace(/^v/i, '').trim();
      branchSource = 'main-api';
    }
  } catch (e) { /* 回退到 raw.githubusercontent.com */ }

  if (!branchVersion) {
    try {
      const raw = await fetchJsonWithTimeout(
        `https://raw.githubusercontent.com/${GITHUB_REPO}/${GITHUB_BRANCH}/manifest.json?t=${Date.now()}`,
        {},
        8000
      );
      if (raw.ok && raw.data && raw.data.version) {
        branchVersion = String(raw.data.version).replace(/^v/i, '').trim();
        branchSource = 'main';
      } else if (!remoteVersion) {
        throw new Error(`无法连接 GitHub 检查更新 (HTTP ${(raw && raw.status) || 'network'})`);
      }
    } catch (e) {
      if (!remoteVersion) {
        throw new Error(e && e.message ? e.message : '无法连接 GitHub 检查更新（网络超时或受限）');
      }
    }
  }

  if (branchVersion && (!remoteVersion || compareSemver(branchVersion, remoteVersion) > 0)) {
    remoteVersion = branchVersion;
    releaseUrl = `https://github.com/${GITHUB_REPO}`;
    zipUrl = `https://github.com/${GITHUB_REPO}/archive/refs/heads/${GITHUB_BRANCH}.zip`;
    notes = '';
    source = branchSource;
  }

  const hasUpdate = compareSemver(remoteVersion, currentVersion) > 0;
  const info = {
    currentVersion,
    remoteVersion,
    hasUpdate,
    releaseUrl,
    zipUrl,
    notes,
    source,
    checkedAt: Date.now()
  };
  await chrome.storage.local.set({ zdtd_update_cache: info }).catch(() => {});
  return {
    ok: true,
    ...info,
    ignored: !!(hasUpdate && ignoredVer && remoteVersion === ignoredVer),
    fromCache: false
  };
}

chrome.runtime.onInstalled.addListener(() => {
  // 安装、升级或在扩展页点击刷新时强制拉取一次最新版本号，避免命中旧缓存
  checkGithubUpdate({ force: true }).catch(() => {});
});
chrome.runtime.onStartup.addListener(() => {
  checkGithubUpdate({ force: true }).catch(() => {});
});

function normalizeChatUrl(baseUrl) {
  const u = String(baseUrl || '').trim().replace(/\/+$/, '');
  if (!u) throw new Error('请先配置 AI 接口地址（Base URL）');
  if (!/^https?:\/\//i.test(u)) {
    throw new Error('AI 接口地址格式错误，请以 https:// 或 http:// 开头');
  }
  if (/\/chat\/completions$/i.test(u)) return u;
  return u + '/chat/completions';
}

function extractMessageContent(choice) {
  const msg = choice && choice.message;
  if (!msg) return '';
  if (typeof msg.content === 'string' && msg.content.trim()) return msg.content;
  if (Array.isArray(msg.content)) {
    const joined = msg.content
      .map((part) => (typeof part === 'string' ? part : (part && (part.text || part.content)) || ''))
      .filter(Boolean)
      .join('');
    if (joined.trim()) return joined;
  }
  if (typeof msg.reasoning_content === 'string' && msg.reasoning_content.trim()) return msg.reasoning_content;
  return '';
}

async function callAiChat({ baseUrl, apiKey, model, messages, temperature = 0.6, maxTokens = 400, timeoutMs = 45000 }) {
  const endpoint = normalizeChatUrl(baseUrl);
  if (!model || !String(model).trim()) throw new Error('请先配置 AI 模型名称');
  const headers = { 'Content-Type': 'application/json' };
  if (apiKey && String(apiKey).trim()) {
    headers.Authorization = `Bearer ${String(apiKey).trim()}`;
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const t0 = Date.now();
  try {
    const body = { model: String(model).trim(), messages };
    // DeepSeek-R1 / o1 / o3 / o4 等推理模型部分不支持 temperature 参数，避免报错
    if (!/(?:reasoner|deepseek-r1|\bo1\b|\bo3\b|\bo4\b)/i.test(body.model)) {
      body.temperature = temperature;
      body.max_tokens = maxTokens;
    }
    const res = await fetch(endpoint, {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
      signal: controller.signal
    });
    const rawText = await res.text();
    let json = null;
    try { json = JSON.parse(rawText); } catch (e) { /* ignore */ }
    if (!res.ok) {
      const msg = (json && json.error && (json.error.message || json.error.code)) || rawText.slice(0, 180) || `HTTP ${res.status}`;
      throw new Error(`AI 请求失败 (${res.status}): ${msg}`);
    }
    const choice = json && json.choices && json.choices[0];
    const content = extractMessageContent(choice);
    if (!content) throw new Error('AI 返回内容为空');
    return {
      ok: true,
      content: String(content),
      latencyMs: Date.now() - t0,
      usage: json.usage || null
    };
  } catch (e) {
    if (e.name === 'AbortError') throw new Error(`AI 请求超时 (${Math.round(timeoutMs / 1000)}s)`);
    throw e;
  } finally {
    clearTimeout(timer);
  }
}

// 按标签页隔离管理待填入招呼语，杜绝多标签并发覆盖或误填到手动打开的聊天窗口
let greetingQueue = Promise.resolve();
function withGreetingLock(fn) {
  const next = greetingQueue.then(fn, fn);
  greetingQueue = next.catch(() => {});
  return next;
}

function pruneGreetingsMap(map) {
  const now = Date.now();
  const out = {};
  for (const [k, v] of Object.entries(map || {})) {
    if (v && v.text && now - (v.ts || 0) <= GREETING_TTL) out[k] = v;
  }
  return out;
}

function sanitizeChatUrl(url) {
  const fallback = 'https://www.zhipin.com/web/geek/chat';
  if (typeof url !== 'string' || !url.trim()) return fallback;
  try {
    const parsed = new URL(url);
    if (parsed.origin === 'https://www.zhipin.com' && parsed.pathname.startsWith('/web/geek/chat')) {
      return parsed.href;
    }
  } catch (e) { /* ignore */ }
  return fallback;
}

chrome.tabs.onRemoved.addListener((tabId) => {
  withGreetingLock(async () => {
    const r = await chrome.storage.local.get(GREETINGS_KEY).catch(() => ({}));
    const map = pruneGreetingsMap(r[GREETINGS_KEY]);
    if (Object.prototype.hasOwnProperty.call(map, String(tabId))) {
      delete map[String(tabId)];
      await chrome.storage.local.set({ [GREETINGS_KEY]: map }).catch(() => {});
    }
  });
});

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!msg || !msg.type) return;

  if (msg.type === 'zdtd-ai-chat') {
    callAiChat(msg.payload || {})
      .then((res) => sendResponse(res))
      .catch((err) => sendResponse({ ok: false, error: err.message || String(err) }));
    return true;
  }

  if (msg.type === 'zdtd-ai-test') {
    const p = msg.payload || {};
    callAiChat({
      baseUrl: p.baseUrl,
      apiKey: p.apiKey,
      model: p.model,
      messages: [{ role: 'user', content: '请只回复 OK' }],
      maxTokens: 20,
      timeoutMs: 25000
    })
      .then((res) => sendResponse({ ok: true, latencyMs: res.latencyMs, reply: res.content.slice(0, 60) }))
      .catch((err) => sendResponse({ ok: false, error: err.message || String(err) }));
    return true;
  }

  if (msg.type === 'zdtd-open-chat') {
    const { url, active, greeting } = msg.payload || {};
    const safeUrl = sanitizeChatUrl(url);
    let bossId = '';
    try { bossId = new URL(safeUrl).searchParams.get('id') || ''; } catch (e) { /* ignore */ }
    withGreetingLock(async () => {
      const tab = await chrome.tabs.create({ url: safeUrl, active: !!active });
      if (greeting && greeting.text) {
        const r = await chrome.storage.local.get(GREETINGS_KEY).catch(() => ({}));
        const map = pruneGreetingsMap(r[GREETINGS_KEY]);
        map[String(tab.id)] = {
          ...greeting,
          bossId: greeting.bossId || bossId,
          tabId: tab.id,
          ts: Date.now()
        };
        await chrome.storage.local.set({ [GREETINGS_KEY]: map });
      }
      return { ok: true, tabId: tab.id };
    })
      .then((res) => sendResponse(res))
      .catch((err) => sendResponse({ ok: false, error: err.message || String(err) }));
    return true;
  }

  if (msg.type === 'zdtd-get-greeting') {
    const tabId = sender && sender.tab && sender.tab.id;
    const reqBossId = String((msg.payload && msg.payload.bossId) || '').trim();
    withGreetingLock(async () => {
      const r = await chrome.storage.local.get([GREETINGS_KEY, 'zdtd_pending_greeting']).catch(() => ({}));
      const map = pruneGreetingsMap(r[GREETINGS_KEY]);
      const key = tabId != null ? String(tabId) : '';
      let entry = key ? map[key] : null;
      let changed = false;

      if (entry) {
        // 如果页面 URL 指向了另一位不同的 BOSS，则拒绝投放，防止串号误发
        if (reqBossId && entry.bossId && reqBossId !== entry.bossId) {
          return { ok: true, greeting: null };
        }
        if (entry.autoSend) {
          delete map[key];
          changed = true;
        } else {
          // 非自动发送模式：保留 15 秒幂等重填窗口（兼容 BOSS 跳转重定向后再次加载），过期即清
          if (entry.deliveredAt && Date.now() - entry.deliveredAt > 15000) {
            delete map[key];
            changed = true;
            entry = null;
          } else {
            map[key] = { ...entry, deliveredAt: entry.deliveredAt || Date.now() };
            changed = true;
          }
        }
      } else if (r.zdtd_pending_greeting && r.zdtd_pending_greeting.text &&
          Date.now() - (r.zdtd_pending_greeting.ts || 0) <= GREETING_TTL) {
        // 兼容旧版 storage 字段
        const legacy = r.zdtd_pending_greeting;
        if (!reqBossId || !legacy.bossId || reqBossId === legacy.bossId) {
          entry = legacy;
          await chrome.storage.local.remove('zdtd_pending_greeting').catch(() => {});
        }
      }

      if (changed) {
        await chrome.storage.local.set({ [GREETINGS_KEY]: map }).catch(() => {});
      }
      return { ok: true, greeting: entry || null };
    })
      .then((res) => sendResponse(res))
      .catch((err) => sendResponse({ ok: false, error: err.message || String(err) }));
    return true;
  }

  if (msg.type === 'zdtd-close-sender-tab') {
    if (sender && sender.tab && sender.tab.id) {
      chrome.tabs.remove(sender.tab.id).catch(() => {});
    }
    sendResponse({ ok: true });
    return;
  }

  if (msg.type === 'zdtd-check-update') {
    checkGithubUpdate({ force: !!(msg.payload && msg.payload.force) })
      .then((res) => sendResponse(res))
      .catch((err) => sendResponse({ ok: false, error: err.message || String(err) }));
    return true;
  }

  if (msg.type === 'zdtd-ignore-update') {
    const ver = String((msg.payload && msg.payload.version) || '').trim();
    chrome.storage.local.set({ zdtd_update_ignored: ver })
      .then(() => sendResponse({ ok: true }))
      .catch((err) => sendResponse({ ok: false, error: err.message || String(err) }));
    return true;
  }
});
