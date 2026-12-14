// BOSS 聊天页助手（仅在 /web/geek/chat* 运行）：配合自动/半自动 AI 招呼语填入与发送
(function () {
  if (window.__zdtdChatHelper) return;
  window.__zdtdChatHelper = true;

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  function showToast(msg, tone) {
    const palette = {
      ok: { bg: '#0f172a', border: '#0d9488', dot: '#14b8a6' },
      warn: { bg: '#78350f', border: '#f59e0b', dot: '#fbbf24' },
      err: { bg: '#7f1d1d', border: '#ef4444', dot: '#f87171' }
    };
    const c = palette[tone] || palette.ok;
    const el = document.createElement('div');
    const dot = document.createElement('span');
    Object.assign(dot.style, {
      width: '8px', height: '8px', borderRadius: '50%', background: c.dot, flexShrink: '0'
    });
    const txt = document.createElement('span');
    txt.textContent = msg;
    el.append(dot, txt);
    Object.assign(el.style, {
      position: 'fixed', top: '20px', right: '24px', zIndex: '2147483640',
      display: 'inline-flex', alignItems: 'center', gap: '8px',
      padding: '10px 16px', borderRadius: '10px', color: '#f8fafc',
      background: c.bg, border: `1px solid ${c.border}`,
      boxShadow: '0 12px 30px rgba(15,23,42,.28)',
      font: '500 13px/1.45 -apple-system, BlinkMacSystemFont, "Inter", "PingFang SC", "Microsoft YaHei", sans-serif',
      transition: 'opacity .25s ease, transform .25s ease',
      opacity: '0', transform: 'translateY(-6px)'
    });
    document.body.appendChild(el);
    requestAnimationFrame(() => {
      el.style.opacity = '1';
      el.style.transform = 'translateY(0)';
    });
    setTimeout(() => {
      el.style.opacity = '0';
      el.style.transform = 'translateY(-6px)';
      setTimeout(() => el.remove(), 260);
    }, 4500);
  }

  function findChatInput() {
    return document.querySelector('#chat-input, .chat-input[contenteditable="true"], .message-controls [contenteditable="true"], textarea.chat-input');
  }

  function isButtonClickable(b) {
    if (!b) return false;
    if (b.disabled || b.classList.contains('disabled') || b.getAttribute('aria-disabled') === 'true') return false;
    const st = getComputedStyle(b);
    if (st.display === 'none' || st.visibility === 'hidden' || st.pointerEvents === 'none') return false;
    const r = b.getBoundingClientRect();
    return r.width > 0 && r.height > 0;
  }

  function findSendButton() {
    const candidates = document.querySelectorAll('.btn-send, button[class*="send"], .chat-op button');
    for (const b of candidates) {
      if (/发送|Send/i.test(b.textContent || '') && isButtonClickable(b)) return b;
    }
    const fallback = document.querySelector('.btn-send:not(.disabled)');
    return isButtonClickable(fallback) ? fallback : null;
  }

  function setInputValue(el, text) {
    el.focus();
    if (el.tagName === 'TEXTAREA' || el.tagName === 'INPUT') {
      el.value = text;
    } else {
      el.textContent = text;
      try {
        const range = document.createRange();
        range.selectNodeContents(el);
        range.collapse(false);
        const sel = window.getSelection();
        if (sel) {
          sel.removeAllRanges();
          sel.addRange(range);
        }
      } catch (e) { /* ignore */ }
    }
    try {
      el.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: text }));
    } catch (e) {
      el.dispatchEvent(new Event('input', { bubbles: true }));
    }
    el.dispatchEvent(new Event('change', { bubbles: true }));
  }

  function requestGreeting(bossId) {
    return new Promise((resolve) => {
      try {
        chrome.runtime.sendMessage({ type: 'zdtd-get-greeting', payload: { bossId } }, (res) => {
          if (chrome.runtime.lastError || !res || !res.ok) resolve(null);
          else resolve(res.greeting || null);
        });
      } catch (e) {
        resolve(null);
      }
    });
  }

  async function run() {
    try {
      if (!chrome.runtime || !chrome.runtime.id) return;
      const bossId = new URLSearchParams(location.search).get('id') || '';
      const g = await requestGreeting(bossId);
      if (!g || !g.text) return;

      let input = null;
      for (let i = 0; i < 30; i++) {
        input = findChatInput();
        if (input) break;
        await sleep(300);
      }
      if (!input) {
        showToast('未找到聊天输入框，请手动粘贴招呼语', 'err');
        return;
      }

      setInputValue(input, g.text);
      if (g.autoSend) {
        await sleep(700);
        const btn = findSendButton();
        if (btn) {
          btn.click();
          showToast(`已自动发送 AI 招呼语（${g.jobName || ''}）`, 'ok');
          if (g.autoCloseTab) {
            await sleep(1400);
            try { chrome.runtime.sendMessage({ type: 'zdtd-close-sender-tab' }); } catch (_) { /* ignore */ }
          }
        } else {
          showToast('AI 招呼语已填入，未检测到发送按钮，请手动发送', 'warn');
        }
      } else {
        showToast(`AI 招呼语已填入（${g.jobName || ''}），确认无误后按回车发送`, 'ok');
      }
    } catch (e) { /* ignore invalidated context */ }
  }

  run().catch(() => {});
})();
