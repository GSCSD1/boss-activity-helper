// BOSS 聊天页助手（仅在 /web/geek/chat* 运行）：配合自动/半自动 AI 招呼语填入与发送
(function () {
  if (window.__zdtdChatHelper) return;
  window.__zdtdChatHelper = true;

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  function showToast(msg, bg) {
    const el = document.createElement('div');
    el.textContent = msg;
    Object.assign(el.style, {
      position: 'fixed', top: '18px', right: '24px', zIndex: '2147483640',
      padding: '10px 16px', borderRadius: '8px', color: '#fff',
      background: bg || '#00a6a7', boxShadow: '0 6px 20px rgba(0,0,0,.2)',
      font: '13px/1.4 -apple-system, "PingFang SC", "Microsoft YaHei", sans-serif'
    });
    document.body.appendChild(el);
    setTimeout(() => el.remove(), 4500);
  }

  function findChatInput() {
    return document.querySelector('#chat-input, .chat-input[contenteditable="true"], .message-controls [contenteditable="true"], textarea.chat-input');
  }

  function findSendButton() {
    const candidates = document.querySelectorAll('.btn-send, button[class*="send"], .chat-op button');
    for (const b of candidates) {
      if (/发送|Send/i.test(b.textContent || '') && !b.disabled) return b;
    }
    return document.querySelector('.btn-send:not(.disabled)');
  }

  function setInputValue(el, text) {
    el.focus();
    if (el.tagName === 'TEXTAREA' || el.tagName === 'INPUT') {
      el.value = text;
    } else {
      el.textContent = text;
    }
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
  }

  async function run() {
    let r;
    try {
      if (!chrome.runtime || !chrome.runtime.id) return;
      r = await chrome.storage.local.get('zdtd_pending_greeting');
      const g = r.zdtd_pending_greeting;
      if (!g || !g.text || Date.now() - g.ts > 2 * 60 * 1000) return;
      await chrome.storage.local.remove('zdtd_pending_greeting');

      let input = null;
      for (let i = 0; i < 30; i++) {
        input = findChatInput();
        if (input) break;
        await sleep(300);
      }
      if (!input) {
        showToast('未找到聊天输入框，请手动粘贴招呼语', '#dc2626');
        return;
      }

      setInputValue(input, g.text);
      if (g.autoSend) {
        await sleep(700);
        const btn = findSendButton();
        if (btn) {
          btn.click();
          showToast(`已自动发送 AI 招呼语（${g.jobName || ''}）`, '#0d9488');
          if (g.autoCloseTab) {
            await sleep(1400);
            try { chrome.runtime.sendMessage({ type: 'zdtd-close-sender-tab' }); } catch (_) {}
          }
        } else {
          showToast('AI 招呼语已填入，未检测到发送按钮，请手动发送', '#d97706');
        }
      } else {
        showToast(`AI 招呼语已填入（${g.jobName || ''}），确认无误后按回车发送`, '#0d9488');
      }
    } catch (e) { /* ignore invalidated context */ }
  }

  run().catch(() => {});
})();
