// 后台 Service Worker：统一代理 AI（OpenAI 兼容格式）请求与聊天页协同（规避网页 CSP/CORS）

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
  }
});
