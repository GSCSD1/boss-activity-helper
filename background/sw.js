// 后台 Service Worker：统一代理 AI（OpenAI 兼容格式）请求、GitHub 自动检查更新与聊天页协同（规避网页 CSP/CORS）

const GITHUB_REPO = 'GSCSD1/boss-activity-helper';
const GITHUB_BRANCH = 'main';
const UPDATE_CACHE_TTL = 6 * 60 * 60 * 1000;

function compareSemver(a, b) {
  const pa = String(a || '0').replace(/^v/i, '').split('.').map((x) => parseInt(x, 10) || 0);
  const pb = String(b || '0').replace(/^v/i, '').split('.').map((x) => parseInt(x, 10) || 0);
  const n = Math.max(pa.length, pb.length, 3);
  for (let i = 0; i < n; i++) {
    const da = pa[i] || 0;
    const db = pb[i] || 0;
    if (da !== db) return da > db ? 1 : -1;
  }
  return 0;
}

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
  } catch (e) { /* 回退到 main 分支 manifest.json */ }

  if (!remoteVersion) {
    try {
      const apiManifest = await fetchJsonWithTimeout(
        `https://api.github.com/repos/${GITHUB_REPO}/contents/manifest.json?ref=${GITHUB_BRANCH}`,
        { Accept: 'application/vnd.github.raw+json' },
        8000
      );
      if (apiManifest.ok && apiManifest.data && apiManifest.data.version) {
        remoteVersion = String(apiManifest.data.version).replace(/^v/i, '').trim();
        source = 'main-api';
      }
    } catch (e) { /* 回退到 raw.githubusercontent.com */ }
  }

  if (!remoteVersion) {
    const raw = await fetchJsonWithTimeout(
      `https://raw.githubusercontent.com/${GITHUB_REPO}/${GITHUB_BRANCH}/manifest.json?t=${Date.now()}`,
      {},
      8000
    );
    if (!raw.ok || !raw.data || !raw.data.version) {
      throw new Error(`无法连接 GitHub 检查更新 (HTTP ${raw.status || 'network'})`);
    }
    remoteVersion = String(raw.data.version).replace(/^v/i, '').trim();
    source = 'main';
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
  checkGithubUpdate({ force: false }).catch(() => {});
});
chrome.runtime.onStartup.addListener(() => {
  checkGithubUpdate({ force: false }).catch(() => {});
});

function normalizeChatUrl(baseUrl) {
  let u = String(baseUrl || '').trim().replace(/\/+$/, '');
  if (!u) throw new Error('请先配置 AI 接口地址（Base URL）');
  if (/\/chat\/completions$/i.test(u)) return u;
  return u + '/chat/completions';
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
    // DeepSeek-R1 / o1 等推理模型部分不支持 temperature 参数，避免报错
    if (!/reasoner|^o1|^o3/i.test(body.model)) {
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
    const content = choice && choice.message && (choice.message.content || choice.message.reasoning_content || '');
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
    (async () => {
      if (greeting) {
        await chrome.storage.local.set({ zdtd_pending_greeting: { ...greeting, ts: Date.now() } });
      }
      const tab = await chrome.tabs.create({ url: url || 'https://www.zhipin.com/web/geek/chat', active: !!active });
      sendResponse({ ok: true, tabId: tab.id });
    })().catch((err) => sendResponse({ ok: false, error: err.message || String(err) }));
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
