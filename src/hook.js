// 运行在页面主世界（MAIN world）：
// 1) 拦截 BOSS 职位列表与详情接口，转发结构化数据给内容脚本
// 2) 记录页面自身请求携带的会话头（zp_token / token 等），并在 MAIN world 代发同源 /wapi/zpgeek/ 请求
(function () {
  if (window.__zdtdHooked) return;
  window.__zdtdHooked = true;

  const LIST_RE = /\/wapi\/zpgeek\/(search\/joblist|pc\/recommend\/job\/list|search\/joblist\/v2)/;
  const DETAIL_RE = /\/wapi\/zpgeek\/job\/(detail|card)\.json/;
  const SAFE_HEADER_RE = /^(zp_token|token|zp-product-id|platform|x-requested-with)$/i;
  const FETCH_TIMEOUT_MS = 14000;

  const buffer = [];
  const capturedHeaders = {};
  const XO = XMLHttpRequest.prototype.open;
  const XS = XMLHttpRequest.prototype.send;
  const XH = XMLHttpRequest.prototype.setRequestHeader;
  const origFetch = window.fetch;

  function post(msg) {
    try {
      window.postMessage(msg, window.location.origin);
    } catch (e) { /* ignore */ }
  }

  function recordHeader(k, v) {
    if (!k || !v) return;
    if (SAFE_HEADER_RE.test(String(k))) {
      capturedHeaders[String(k)] = String(v);
    }
  }

  function recordHeadersObject(hdrs) {
    if (!hdrs) return;
    try {
      if (hdrs instanceof Headers) {
        hdrs.forEach((v, k) => recordHeader(k, v));
      } else if (Array.isArray(hdrs)) {
        hdrs.forEach(([k, v]) => recordHeader(k, v));
      } else if (typeof hdrs === 'object') {
        Object.entries(hdrs).forEach(([k, v]) => recordHeader(k, v));
      }
    } catch (e) { /* ignore */ }
  }

  function emit(url, text) {
    try {
      const urlStr = String(url || '');
      const data = JSON.parse(text);
      if (LIST_RE.test(urlStr)) {
        const list = data && data.zpData && (data.zpData.jobList || data.zpData.list);
        if (Array.isArray(list)) {
          const msg = {
            source: 'zdtd-hook',
            type: 'joblist',
            url: urlStr,
            hasMore: data.zpData.hasMore,
            list
          };
          buffer.push(msg);
          if (buffer.length > 50) buffer.shift();
          post(msg);
        }
      } else if (DETAIL_RE.test(urlStr) && data && data.code === 0 && data.zpData) {
        const zp = data.zpData;
        const ji = zp.jobInfo || {};
        const jc = zp.jobCard || {};
        const b = zp.bossInfo || jc || {};
        const id = ji.encryptId || jc.encryptJobId;
        const activeText = (b.bossOnline || b.online) ? '在线' : (b.activeTimeDesc || '');
        const jd = ji.postDescription || jc.postDescription || '';
        const contacted = !!(ji.contact || (zp.relationInfo && zp.relationInfo.contact) || jc.contact);
        if (id && (activeText || jd || contacted)) {
          post({ source: 'zdtd-hook', type: 'activity', id, activeText, jd, contacted });
        }
      }
    } catch (e) { /* ignore */ }
  }

  window.addEventListener('message', async (e) => {
    if (e.source !== window || !e.data || e.data.source !== 'zdtd-content') return;
    if (e.data.type === 'replay') {
      buffer.forEach(post);
      return;
    }
    if (e.data.type === 'fetch' && e.data.reqId && typeof e.data.url === 'string') {
      const { reqId, url, method, body, contentType, timeoutMs } = e.data;
      // 安全边界：仅允许相对路径下的 /wapi/zpgeek/ 或 /job_detail/ 同源接口
      if (!/^\/(?:wapi\/zpgeek\/|job_detail\/)/.test(url)) {
        post({ source: 'zdtd-hook', type: 'fetch-res', reqId, error: 'Blocked URL' });
        return;
      }
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), Math.max(3000, Number(timeoutMs) || FETCH_TIMEOUT_MS));
      try {
        const headers = {
          'X-Requested-With': 'XMLHttpRequest',
          Accept: 'application/json, text/plain, */*',
          ...capturedHeaders
        };
        if (contentType) headers['Content-Type'] = contentType;
        const init = {
          method: method === 'POST' ? 'POST' : 'GET',
          credentials: 'include',
          headers,
          signal: controller.signal
        };
        if (init.method === 'POST' && body != null) init.body = String(body);
        const res = await (origFetch || fetch)(url, init);
        const text = await res.text();
        post({ source: 'zdtd-hook', type: 'fetch-res', reqId, status: res.status, url: res.url, text });
      } catch (err) {
        const msg = err && err.name === 'AbortError' ? 'Request timeout' : ((err && err.message) || 'fetch failed');
        post({ source: 'zdtd-hook', type: 'fetch-res', reqId, error: msg });
      } finally {
        clearTimeout(timer);
      }
    }
  });

  // XHR hook
  XMLHttpRequest.prototype.open = function (method, url) {
    this.__zdUrl = String(url || '');
    return XO.apply(this, arguments);
  };
  XMLHttpRequest.prototype.setRequestHeader = function (name, value) {
    if (this.__zdUrl && this.__zdUrl.includes('/wapi/')) {
      recordHeader(name, value);
    }
    return XH.apply(this, arguments);
  };
  XMLHttpRequest.prototype.send = function () {
    const url = this.__zdUrl;
    if (url && (LIST_RE.test(url) || DETAIL_RE.test(url))) {
      this.addEventListener('load', () => {
        try {
          const txt = this.responseType === '' || this.responseType === 'text'
            ? this.responseText
            : JSON.stringify(this.response);
          emit(url, txt);
        } catch (e) { /* ignore */ }
      }, { once: true });
    }
    return XS.apply(this, arguments);
  };

  // fetch hook
  if (origFetch) {
    window.fetch = function (input, init) {
      const url = typeof input === 'string' ? input : (input && input.url) || '';
      if (url.includes('/wapi/')) {
        if (input && typeof input === 'object' && input.headers) recordHeadersObject(input.headers);
        if (init && init.headers) recordHeadersObject(init.headers);
      }
      const p = origFetch.apply(this, arguments);
      if (LIST_RE.test(url) || DETAIL_RE.test(url)) {
        p.then((res) => res.clone().text().then((t) => emit(url, t))).catch(() => {});
      }
      return p;
    };
  }
})();
