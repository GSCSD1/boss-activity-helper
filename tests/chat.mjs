// 运行 node tests/chat.mjs。用伪造的 BOSS 聊天页验证 AI 回复助手：
// 读取会话 → 生成建议 → 只填入输入框、不自动发送 → 关闭开关即卸载。
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const local = (file) => fileURLToPath(new URL('../' + file, import.meta.url));

let browser;
before(async () => { browser = await chromium.launch({ channel: 'chromium' }); });
after(async () => { await browser?.close(); });

const REPLIES = [
  '方便的话我今晚整理一份项目说明发您，里面有两个 React + TypeScript 的落地案例。',
  '有的，上一家公司我用 React + TypeScript 做了两年多，负责过核心交易页的重构。',
  '您看明天上午十点方便电话聊十分钟吗？我可以先按您的节奏同步一下经历。'
];

async function mountChat(t, options = {}) {
  const enabled = options.enabled !== false;
  const lastMine = !!options.lastMine;
  const page = await browser.newPage({ viewport: { width: 1180, height: 860 }, offline: true });
  const errors = [];
  page.on('pageerror', (err) => errors.push(err.message));
  t.after(async () => {
    await page.close();
    assert.deepEqual(errors, []);
  });
  page.setDefaultTimeout(5000);
  await page.route('**/*', (route) => route.abort());

  const conversation = lastMine
    ? `<div class="item-friend"><div class="text">你好，先发一份简历看看吧。</div></div>
       <div class="item-myself"><div class="text">好的，简历已发，期待您的回复。</div></div>`
    : `<div class="item-friend"><div class="text">你好，方便发一份简历吗？</div></div>
       <div class="item-myself"><div class="text">可以的，我整理一下。</div></div>
       <div class="item-friend"><div class="text">我们这边是 React + TypeScript，你之前有相关经验吗？</div></div>
       <div class="item-time">10:24</div>
       <div class="item-system">对方已读</div>`;

  await page.setContent(`
    <!doctype html><html lang="zh-CN"><head><style>
      body { margin: 0; font: 14px/1.6 sans-serif; background: #eef0f2; }
      .chat-panel { width: 720px; margin: 40px auto; background: #fff; padding: 18px; border-radius: 12px; }
      .chat-title { display: flex; gap: 12px; padding-bottom: 12px; border-bottom: 1px solid #eee; }
      .chat-message-list { min-height: 180px; padding: 14px 0; }
      .item-friend, .item-myself { margin: 8px 0; padding: 8px 12px; border-radius: 10px; max-width: 70%; }
      .item-friend { background: #f1f3f5; }
      .item-myself { background: #e8f3ef; margin-left: auto; }
      .item-time, .item-system { color: #999; font-size: 12px; text-align: center; }
      #chat-input { min-height: 52px; border: 1px solid #ddd; border-radius: 8px; padding: 8px; }
    </style></head><body>
      <div class="chat-panel">
        <div class="chat-title">
          <span class="name">李经理</span>
          <span class="job-name">高级前端开发工程师</span>
          <span class="company-name">云上科技</span>
        </div>
        <div class="chat-message-list">${conversation}</div>
        <div id="chat-input" contenteditable="true"></div>
        <button class="btn-send" type="button">发送</button>
      </div>
    </body></html>`);

  await page.evaluate(({ enabled, replies }) => {
    window.__aiCalls = [];
    window.__storeWrites = [];
    window.__sendClicks = 0;
    document.querySelector('.btn-send').addEventListener('click', () => { window.__sendClicks += 1; });

    const listeners = [];
    const store = {
      profiles: [{
        id: 'p1',
        name: '默认方案',
        settings: {
          aiReplyEnabled: enabled,
          aiBaseUrl: 'https://ai.example.test/v1',
          aiApiKey: 'sk-test',
          aiModel: 'demo-model',
          resumeText: '5 年前端经验，主要做 React / TypeScript 与性能优化。',
          aiReplyStyle: 'warm',
          aiReplyExtraPrompt: ''
        }
      }],
      active: 'p1'
    };
    window.__store = store;
    window.__fireStorageChange = () => {
      listeners.forEach((fn) => fn({ zdtd_profiles: {} }, 'local'));
    };

    const stub = (window.chrome && typeof window.chrome === 'object') ? window.chrome : {};
    stub.runtime = {
      id: 'test-extension',
      lastError: undefined,
      getURL: () => '',
      sendMessage(msg, cb) {
        window.__aiCalls.push(msg);
        if (msg.type === 'zdtd-ai-chat') {
          setTimeout(() => cb({ ok: true, content: JSON.stringify(replies), latencyMs: 900 }), 25);
          return;
        }
        setTimeout(() => cb({ ok: false }), 0);
      }
    };
    stub.storage = {
      onChanged: { addListener(fn) { listeners.push(fn); } },
      local: {
        async get() {
          return {
            zdtd_profiles: store.profiles,
            zdtd_active_profile: store.active,
            zdtd_settings: store.profiles[0].settings
          };
        },
        async set(obj) {
          window.__storeWrites.push(obj);
          if (obj.zdtd_profiles) store.profiles = obj.zdtd_profiles;
          if (obj.zdtd_active_profile) store.active = obj.zdtd_active_profile;
        }
      }
    };
    window.chrome = stub;
  }, { enabled, replies: REPLIES });

  for (const script of ['common', 'chat_helper']) {
    await page.addScriptTag({ path: local('src/' + script + '.js') });
  }
  return page;
}

async function waitReplies(page) {
  await page.waitForFunction(() => {
    const api = window.__zdtdChatAssistant;
    return !!api && api.state().replies.length === 3;
  });
}

const aiCalls = (page) => page.evaluate(() =>
  window.__aiCalls.filter((m) => m.type === 'zdtd-ai-chat'));

test('读取当前会话并自动生成，建议只填入不发送，Esc 可收起', async (t) => {
  const page = await mountChat(t);
  await waitReplies(page);

  const state = await page.evaluate(() => window.__zdtdChatAssistant.state());
  assert.equal(state.enabled, true);
  assert.equal(state.messages.length, 3);
  assert.equal(state.last.role, 'them');
  assert.equal(state.context.jobName, '高级前端开发工程师');
  assert.equal(state.context.company, '云上科技');
  assert.equal(state.context.bossName, '李经理');

  const calls = await aiCalls(page);
  assert.equal(calls.length, 1, '同一段会话只自动生成一次');
  const prompt = calls[0].payload.messages[1].content;
  assert.match(prompt, /React \+ TypeScript/);
  assert.match(prompt, /5 年前端经验/);
  assert.match(prompt, /高级前端开发工程师/);
  assert.match(prompt, /真诚自然/);
  assert.doesNotMatch(prompt, /对方已读/, '系统提示不进入提示词');
  assert.equal(calls[0].payload.messages[0].role, 'system');

  await page.locator('.zdq-fab').click();
  await page.locator('.zdq-panel').waitFor({ state: 'visible' });
  assert.equal(await page.locator('.zdq-card').count(), 3);
  assert.equal(await page.locator('.zdq-quote-text').textContent(), '我们这边是 React + TypeScript，你之前有相关经验吗？');

  await page.locator('.zdq-card').first().locator('button[data-act="fill"]').click();
  assert.equal(await page.locator('#chat-input').textContent(), REPLIES[0]);
  assert.equal(await page.evaluate(() => window.__sendClicks), 0, '填入后绝不自动点发送');

  await page.locator('.zdq-generate').focus();
  await page.keyboard.press('Escape');
  assert.equal(await page.evaluate(() => window.__zdtdChatAssistant.state().open), false);
  assert.equal(await page.locator('.zdq-panel').isVisible(), false);
});

test('切换回复风格会写入设置并按新风格重新生成', async (t) => {
  const page = await mountChat(t);
  await waitReplies(page);
  await page.locator('.zdq-fab').click();

  await page.locator('.zdq-style', { hasText: '专业干练' }).click();
  await page.waitForFunction(() => {
    const calls = window.__aiCalls.filter((m) => m.type === 'zdtd-ai-chat');
    return calls.length >= 2 && window.__zdtdChatAssistant.state().busy === false;
  });

  const state = await page.evaluate(() => window.__zdtdChatAssistant.state());
  assert.equal(state.style, 'pro');
  assert.equal(state.replies.length, 3);

  const calls = await aiCalls(page);
  assert.match(calls[calls.length - 1].payload.messages[1].content, /专业干练/);

  const writes = await page.evaluate(() => window.__storeWrites);
  assert.ok(writes.some((w) => w.zdtd_profiles?.[0]?.settings?.aiReplyStyle === 'pro'), '风格应持久化到当前方案');
});

test('未开启回复助手时完全不挂载、不请求 AI', async (t) => {
  const page = await mountChat(t, { enabled: false });
  await page.waitForTimeout(1200);
  const hasHost = await page.evaluate(() => !!document.getElementById('zdtd-chat-assistant-host'));
  assert.equal(hasHost, false);
  assert.equal((await aiCalls(page)).length, 0);
  assert.equal(await page.evaluate(() => window.__zdtdChatAssistant.state().enabled), false);
});

test('最后一条是自己发言时不自动消耗 AI 请求', async (t) => {
  const page = await mountChat(t, { lastMine: true });
  await page.waitForTimeout(1300);
  const state = await page.evaluate(() => window.__zdtdChatAssistant.state());
  assert.equal(state.messages.length, 2);
  assert.equal(state.last.role, 'me');
  assert.equal((await aiCalls(page)).length, 0);
  assert.equal(await page.evaluate(() => !!document.getElementById('zdtd-chat-assistant-host')), true);
});

test('在设置里关闭开关会即时卸载，再打开会重新挂载', async (t) => {
  const page = await mountChat(t);
  await waitReplies(page);
  assert.equal(await page.evaluate(() => !!document.getElementById('zdtd-chat-assistant-host')), true);

  await page.evaluate(() => {
    window.__store.profiles[0].settings.aiReplyEnabled = false;
    window.__fireStorageChange();
  });
  await page.waitForFunction(() => !document.getElementById('zdtd-chat-assistant-host'));

  await page.evaluate(() => {
    window.__store.profiles[0].settings.aiReplyEnabled = true;
    window.__fireStorageChange();
  });
  await page.waitForFunction(() => {
    const host = document.getElementById('zdtd-chat-assistant-host');
    return !!host && !!host.shadowRoot?.querySelector('.zdq-fab');
  });
});
