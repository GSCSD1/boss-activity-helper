// BOSS 职位页工作台、折叠控制条和结果视图。
(function (global) {
  const {
    ACTIVE_THEME, ACTIVE_LEVELS, CITIES, getCityName, parseBossCityGroups, parseBossCityGroupMap, buildCityOptionsHtml, mountCityDialog,
    DEGREES, SCALES, EXPERIENCES, OUTSOURCE_COMPANIES,
    AI_PRESETS, DEFAULT_GREETING_PROMPT, DEFAULT_MATCH_PROMPT, DEFAULT_REPLY_PROMPT,
    REPLY_STYLES, DEFAULT_PROFILE_SETTINGS,
    splitWords, escapeHtml, getExtVersion, icon, extAlive, storageGet, storageSet
  } = global.ZD;
  const { validatePatterns } = global.ZDFilters;

  const esc = escapeHtml;

  function assetUrl(rel) {
    try {
      if (extAlive() && chrome.runtime.getURL) {
        return chrome.runtime.getURL(rel);
      }
    } catch (e) { /* ignore */ }
    return rel;
  }

  function avatarColor(name) {
    const palette = ['#0d9488', '#2563eb', '#4f46e5', '#0284c7', '#059669', '#7c3aed', '#d97706'];
    let h = 0;
    const s = String(name || 'B');
    for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0;
    return palette[h % palette.length];
  }

  function monogramText(name, fallback) {
    const clean = String(name || '').trim().replace(/^[\s(（]+/, '');
    return clean ? clean.slice(0, 1).toUpperCase() : (fallback || '企');
  }

  function logoHtml(job) {
    const letter = esc(monogramText(job.company, '企'));
    const bg = avatarColor(job.company);
    if (job.brandLogo) {
      return `<div class="zd-co-logo" style="--zd-av-bg:${bg}"><img src="${esc(job.brandLogo)}" alt="" loading="lazy" /><span class="zd-av-fb">${letter}</span></div>`;
    }
    return `<div class="zd-co-logo zd-no-img" style="--zd-av-bg:${bg}"><span class="zd-av-fb">${letter}</span></div>`;
  }

  function hrAvatarHtml(job) {
    const letter = esc(monogramText(job.bossName || job.company, 'H'));
    const bg = avatarColor(job.bossName || job.company);
    if (job.bossAvatar) {
      return `<div class="zd-hr-av" style="--zd-av-bg:${bg}"><img src="${esc(job.bossAvatar)}" alt="" loading="lazy" /><span class="zd-av-fb">${letter}</span></div>`;
    }
    return `<div class="zd-hr-av zd-no-img" style="--zd-av-bg:${bg}"><span class="zd-av-fb">${letter}</span></div>`;
  }

  function chipGroupHtml(cls, items) {
    return items.map((v) =>
      `<label class="zd-chip"><input type="checkbox" class="${cls}" value="${esc(v)}" /><span>${esc(v)}</span></label>`
    ).join('');
  }

  const keywordFields = ['.zd-inc', '.zd-exc', '.zd-exc-com', '.zd-jd-inc', '.zd-jd-exc'];
  function keywordField(cls, label, placeholder) {
    return `<div class="zd-word-field">
      <label class="zd-fld" for="zdtd-${cls}">
        <span class="zd-fld-hd"><span>${label}</span><span class="zd-fld-meta" data-meta-for=".${cls}"></span></span>
      </label>
      <textarea rows="1" class="${cls}" id="zdtd-${cls}" placeholder="${placeholder}" spellcheck="false"></textarea>
      <button class="zd-word-clear" type="button" aria-label="清空${label}" title="清空${label}">${icon('close', 13)}</button>
      <div class="zd-word-preview" data-preview-for=".${cls}" aria-hidden="true"></div>
    </div>`;
  }

  function breakdownTone(cat) {
    const c = String(cat || '');
    if (/活跃度/.test(c)) return 'tone-active';
    if (/外包|猎头|代招/.test(c)) return 'tone-warn';
    if (/AI/.test(c)) return 'tone-ai';
    if (/黑名单|排除/.test(c)) return 'tone-danger';
    return 'tone-neutral';
  }

  function createPanelUI(callbacks) {
    let activeTab = 'dashboard';
    let logFilter = 'all';

    const logoSrc = assetUrl('assets/icon-48.png');
    const emptySrc = assetUrl('assets/empty-jobs.png');
    const extVersion = getExtVersion();
    let latestUpdateVer = '';

    // -------------------------------------------------------- 非阻塞式全局 Toast 容器（支持一键撤销）
    let toastHost = document.getElementById('zdtd-toast-host');
    if (toastHost) toastHost.remove();
    const themeName = ACTIVE_THEME || 'monochrome';
    toastHost = document.createElement('div');
    toastHost.id = 'zdtd-toast-host';
    toastHost.dataset.theme = themeName;
    toastHost.setAttribute('aria-live', 'polite');
    document.body.appendChild(toastHost);

    function showToast(message, { tone = 'info', duration, actionLabel = '', onAction = null } = {}) {
      if (!toastHost || !message) return;
      const ttl = duration != null ? duration : (actionLabel ? 5000 : 2600);
      // 最多同时保留 2 条，避免堆积遮挡界面
      while (toastHost.children.length >= 2) toastHost.firstElementChild.remove();
      const item = document.createElement('div');
      item.className = `zd-toast zd-toast-${tone}`;
      item.innerHTML = `
        <span class="zd-toast-dot"></span>
        <span class="zd-toast-msg">${esc(message)}</span>
        ${actionLabel ? `<button type="button" class="zd-toast-act">${icon('undo', 12)}<span>${esc(actionLabel)}</span></button>` : ''}
        <button type="button" class="zd-toast-x" aria-label="关闭">${icon('close', 12)}</button>
      `;
      let timer = null;
      const dismiss = () => {
        clearTimeout(timer);
        item.classList.remove('is-in');
        setTimeout(() => item.remove(), 220);
      };
      const startTimer = () => {
        clearTimeout(timer);
        timer = setTimeout(dismiss, ttl);
      };
      item.addEventListener('mouseenter', () => clearTimeout(timer));
      item.addEventListener('mouseleave', startTimer);
      item.querySelector('.zd-toast-x').onclick = dismiss;
      const actBtn = item.querySelector('.zd-toast-act');
      if (actBtn && onAction) {
        actBtn.onclick = () => {
          dismiss();
          try { onAction(); } catch (e) { /* ignore */ }
        };
      }
      toastHost.appendChild(item);
      requestAnimationFrame(() => item.classList.add('is-in'));
      startTimer();
    }

    // -------------------------------------------------------- 底部居中横向悬浮控制栏
    const pill = document.createElement('div');
    pill.id = 'zdtd-pill';
    pill.dataset.theme = themeName;
    pill.setAttribute('role', 'group');
    pill.title = '点击展开工作台';
    pill.innerHTML = `
      <span class="zd-pill-brand">
        <img class="zd-pill-img" src="${esc(logoSrc)}" alt="" />
        <span class="zd-pill-txt">活跃度助手</span>
      </span>
      <span class="zd-pill-sep"></span>
      <span class="zd-pill-meta">
        <span class="zd-live-dot"></span>
        <span>通过 <strong class="zd-pill-cnt">0</strong></span>
        <span class="zd-pill-dot">·</span>
        <span>今日 <strong class="zd-pill-applied">0/50</strong></span>
      </span>
      <button type="button" class="zd-pill-run">${icon('play', 12)}<span>开始筛选</span></button>
      <button type="button" class="zd-pill-expand">${icon('maximize', 13)}<span class="zd-pill-exp-txt">展开工作台</span></button>
    `;
    const pillImg = pill.querySelector('.zd-pill-img');
    if (pillImg) pillImg.addEventListener('error', () => { pillImg.style.display = 'none'; });
    document.body.appendChild(pill);

    // -------------------------------------------------------- 工作台
    const panel = document.createElement('div');
    panel.id = 'zdtd-panel';
    panel.dataset.theme = themeName;
    panel.setAttribute('role', 'region');
    panel.setAttribute('aria-label', '活跃度助手');

    const cityOpts = CITIES.map(([n, c]) => `<option value="${c}">${n}</option>`).join('');
    const activeOpts = ACTIVE_LEVELS.map((l) =>
      `<option value="${l.rank}">${l.rank === 0 ? '仅在线' : l.rank === 10 ? '含半年前活跃' : l.label + '及以上'}</option>`
    ).join('');
    const tierLabels = ['在线', '', '今日', '', '本周', '', '本月', '', '3月内', '', '更早'];
    const aiPresetOpts = Object.entries(AI_PRESETS).map(([k, v]) =>
      `<option value="${k}">${esc(v.label)}</option>`
    ).join('');

    panel.innerHTML = `
      <div class="zd-head">
        <div class="zd-head-top">
          <div class="zd-brand">
            <div class="zd-brand-badge">
              <img class="zd-brand-img" src="${esc(logoSrc)}" alt="" />
              <span class="zd-brand-fallback">${icon('activity', 16)}</span>
            </div>
            <div class="zd-brand-text">
              <span class="zd-title">活跃度助手</span>
              <span class="zd-edition-tag" title="防风控拟人节律版">防风控版</span>
              <button type="button" class="zd-check-update" title="点击检查更新" aria-label="检查更新">
                <span class="zd-check-update-txt">v${esc(extVersion)}</span>
              </button>
            </div>
          </div>

          <div class="zd-tabs" role="tablist" aria-label="工作台导航">
            <span class="zd-tab-ink" aria-hidden="true"></span>
            <button type="button" class="zd-tab active" role="tab" aria-selected="true" data-tab="dashboard">${icon('dashboard', 16)}<span>工作台</span></button>
            <button type="button" class="zd-tab" role="tab" aria-selected="false" data-tab="filters">${icon('sliders', 16)}<span>筛选规则</span></button>
            <button type="button" class="zd-tab" role="tab" aria-selected="false" data-tab="ai">${icon('sparkles', 16)}<span>投递与 AI</span><i class="zd-tab-dot zd-ai-dot" style="display:none" title="AI 能力已启用"></i></button>
            <button type="button" class="zd-tab" role="tab" aria-selected="false" data-tab="logs">${icon('terminal', 16)}<span>运行日志</span></button>
          </div>

          <div class="zd-head-right">
            <span class="zd-head-acc" style="display:none">${icon('user', 14)}<span class="zd-head-acc-name"></span></span>
            <div class="zd-profile-bar">
              <span class="zd-prof-lbl">${icon('layers', 15)}</span>
              <select class="zd-profile-sel" title="切换筛选配置方案" aria-label="切换筛选配置方案"></select>
              <button type="button" class="zd-prof-btn zd-prof-add" title="新建方案">${icon('plus', 16)}</button>
              <button type="button" class="zd-prof-btn zd-prof-ren" title="重命名当前方案">${icon('edit', 16)}</button>
              <button type="button" class="zd-prof-btn zd-prof-del" title="删除当前方案">${icon('trash', 16)}</button>
            </div>
            <button type="button" class="zd-icon-btn zd-safety-btn" title="防风控与安全投递指南" aria-label="防风控与安全投递指南">${icon('shield', 15)}<i class="zd-safety-dot" aria-hidden="true"></i></button>
            <button type="button" class="zd-icon-btn zd-min" title="收起到底部控制栏">${icon('minimize', 15)}</button>
          </div>
        </div>
      </div>

      <div class="zd-body">
        <!-- TAB 1: 横向概览工作台 -->
        <div class="zd-pane active" role="tabpanel" data-pane="dashboard">
          <!-- GitHub 版本更新提示条 -->
          <div class="zd-update-bar" style="display:none">
            <div class="zd-upd-left">
              <span class="zd-upd-badge">发现新版本</span>
              <span class="zd-upd-text"></span>
            </div>
            <div class="zd-upd-actions">
              <a class="zd-upd-btn primary zd-upd-zip" target="_blank" rel="noopener">下载新版 ZIP</a>
              <a class="zd-upd-btn zd-upd-repo" target="_blank" rel="noopener">查看更新</a>
              <button type="button" class="zd-upd-dismiss" title="忽略此版本提醒">忽略</button>
            </div>
          </div>

          <div class="zd-cmd-card">
            <div class="zd-cmd-search">
              <span class="zd-location" title="选择工作城市">${icon('pin', 16)}</span>
              <button type="button" class="zd-city-btn" title="选择工作城市" aria-label="选择工作城市" aria-haspopup="dialog"><span class="zd-city-lbl">北京</span>${icon('chevronDown', 13)}</button>
              <select class="zd-city" title="选择城市" aria-label="工作城市" hidden>${cityOpts}</select>
              <input class="zd-kw" aria-label="目标职位" autocomplete="off" placeholder="输入职位名称，如前端开发" />
              <button type="button" class="zd-kw-clear" aria-label="清空职位名称" title="清空职位名称 (Esc)">${icon('close', 14)}</button>
              <button type="button" class="zd-btn zd-search" title="搜索新职位并按当前模式运行 (Enter)">${icon('search', 16)}<span>搜索并筛选</span></button>
            </div>

            <label class="zd-cmd-active">
              <span class="zd-qa-lbl">${icon('activity', 16)}HR 活跃度</span>
              <select class="zd-active-quick" aria-label="HR 活跃度快速选择">${activeOpts}</select>
            </label>

            <div class="zd-mode-seg" role="radiogroup" aria-label="运行模式">
              <label class="zd-seg-opt"><input type="radio" name="zd_work_mode" value="filter" /><span>${icon('filter', 14)}仅筛选</span></label>
              <label class="zd-seg-opt zd-seg-apply"><input type="radio" name="zd_work_mode" value="apply" /><span>${icon('send', 14)}筛选并投递</span></label>
            </div>
            <button type="button" class="zd-btn zd-primary zd-start" title="在当前职位列表运行">${icon('play', 16)}<span>开始筛选</span></button>
          </div>

          <div class="zd-apply-warn" style="display:none" role="status">
            ${icon('alert', 15)}<span>自动投递已开启。运行后将向符合条件的招聘方打招呼，受每日上限和投递间隔限制。</span>
          </div>

          <div class="zd-dash-metrics">
            <div class="zd-cards4">
              <div class="zd-stat-card">
                <div class="zd-stat-top">${icon('briefcase', 15)}采集职位</div>
                <strong class="zd-stat-num zd-st-total">0</strong>
              </div>
              <div class="zd-stat-card ok">
                <div class="zd-stat-top">${icon('checkCircle', 15)}筛选通过</div>
                <div class="zd-stat-val-row">
                  <strong class="zd-stat-num zd-st-pass">0</strong>
                  <span class="zd-pass-rate" title="通过率" style="display:none"></span>
                </div>
              </div>
              <div class="zd-stat-card muted">
                <div class="zd-stat-top">${icon('shield', 15)}已筛除</div>
                <strong class="zd-stat-num zd-st-fail">0</strong>
              </div>
              <div class="zd-stat-card accent">
                <div class="zd-stat-top"> ${icon('send', 15)}今日投递
                  <button type="button" class="zd-reset-daily" aria-label="清零今日投递计数" title="清零今日投递计数，保留已投职位记录">${icon('reset', 13)}</button>
                </div>
                <strong class="zd-stat-num zd-st-applied">0/50</strong>
              </div>
            </div>
            <div class="zd-progress-wrap">
              <div class="zd-progress-head">
                <span class="zd-status" aria-live="polite">准备就绪，点击「开始筛选」检查当前页职位</span>
                <span class="zd-percent">0%</span>
              </div>
              <div class="zd-progress-bar" role="progressbar" aria-label="筛选进度" aria-valuenow="0"><div class="zd-progress-fill"></div></div>
              <div class="zd-rule-pills" aria-label="生效规则" title="点击修改筛选条件"></div>
            </div>
            <div class="zd-progress-right">
              <button type="button" class="zd-btn zd-toggle-results" aria-expanded="false" aria-controls="zdtd-results">
                <span>职位结果</span><strong class="zd-res-cnt">0</strong>${icon('chevronDown', 14)}
              </button>
              <button type="button" class="zd-btn zd-export" title="导出通过筛选的职位 CSV" aria-label="导出通过筛选的职位 CSV">${icon('download', 16)}</button>
            </div>
          </div>

          <!-- 可折叠横向多列职位卡片网格（默认收起，直接浏览下方 BOSS 原生列表与详情） -->
          <div id="zdtd-results" class="zd-results-wrap is-collapsed">
            <div class="zd-res-toolbar" style="display:none">
              <div class="zd-res-search-box">
                <span class="zd-res-search-ico">${icon('search', 13)}</span>
                <input class="zd-res-search" autocomplete="off" aria-label="搜索已通过职位" placeholder="搜索职位、公司、城市或技能" />
                <button type="button" class="zd-res-search-clr" title="清空搜索" style="display:none">${icon('close', 11)}</button>
              </div>
              <div class="zd-res-tools-right">
                <label class="zd-res-toggle-chip">
                  <input type="checkbox" class="zd-res-unapplied" />
                  <span>仅看未投递</span>
                </label>
                <div class="zd-res-sort-wrap">
                  ${icon('sort', 13)}
                  <select class="zd-res-sort" aria-label="排序方式">
                    <option value="active">活跃度优先</option>
                    <option value="salary">薪资上限优先</option>
                    <option value="ai">AI 评分优先</option>
                  </select>
                </div>
                <div class="zd-view-seg" role="group" aria-label="职位展示模式">
                  <button type="button" class="zd-view-btn active" data-view="deck" title="横向折叠叠牌（单排省高度，悬停弹性展开）">叠牌</button>
                  <button type="button" class="zd-view-btn" data-view="list" title="纵向单行折叠列表">列表</button>
                </div>
              </div>
            </div>
            <div class="zd-results"></div>
          </div>
        </div>

        <!-- TAB 2: 筛选规则（横向 Bento 卡片网格） -->
        <div class="zd-pane" role="tabpanel" data-pane="filters">
          <div class="zd-rules-bar">
            <div class="zd-rules-bar-left">
              <span class="zd-rules-bar-title">${icon('checkCircle', 15)}<span>规则自动保存</span></span>
              <span class="zd-rules-msg">导出规则时不会包含密钥或简历</span>
            </div>
            <div class="zd-rules-bar-actions">
              <input type="file" class="zd-rules-file" accept=".json,application/json" style="display:none" />
              <button type="button" class="zd-btn zd-ghost zd-rules-import">${icon('upload', 13)}<span>导入规则</span></button>
              <button type="button" class="zd-btn zd-ghost zd-rules-export">${icon('download', 13)}<span>导出规则</span></button>
              <button type="button" class="zd-btn zd-ghost zd-rules-reset">${icon('reset', 13)}<span>恢复默认</span></button>
            </div>
          </div>

          <div class="zd-bento-grid3">
            <div class="zd-col-stack">
              <div class="zd-group zd-group-hl">
                <div class="zd-group-hd">
                  <span class="zd-group-ico">${icon('activity', 15)}</span>
                  <div>
                    <div class="zd-group-title">HR 活跃度</div>
                    <div class="zd-group-sub">按招聘方最近活跃时间筛选</div>
                  </div>
                </div>
                <div class="zd-fld">
                  <select class="zd-active" aria-label="最低活跃度要求">${activeOpts}</select>
                </div>
                <div class="zd-tier-bar" role="group" aria-label="快速选择活跃度范围">
                  ${ACTIVE_LEVELS.map(({ rank, label }) => `
                    <button type="button" class="zd-tier" data-rank="${rank}" aria-label="${label}" title="${label}">
                      <span class="zd-tier-stop">${icon('check', 12)}</span>
                      <span>${tierLabels[rank]}</span>
                    </button>`).join('')}
                </div>
                <div class="zd-tier-caption"></div>
                <div class="zd-switch-list">
                  <label class="zd-switch-row">
                    <span>保留无法获取活跃度的职位</span>
                    <span class="zd-switch"><input type="checkbox" class="zd-unknown" /><span class="zd-slider"></span></span>
                  </label>
                </div>
              </div>
              <div class="zd-group">
                <div class="zd-group-hd">
                  <span class="zd-group-ico">${icon('shield', 15)}</span>
                  <div>
                    <div class="zd-group-title">排除与去重</div>
                    <div class="zd-group-sub">减少重复职位和无效沟通</div>
                  </div>
                </div>
                <div class="zd-switch-list">
                  <label class="zd-switch-row">
                    <span>排除猎头 / 代招岗位</span>
                    <span class="zd-switch"><input type="checkbox" class="zd-hunter" /><span class="zd-slider"></span></span>
                  </label>
                  <label class="zd-switch-row">
                    <span>排除外包公司（${OUTSOURCE_COMPANIES.length} 家）</span>
                    <span class="zd-switch"><input type="checkbox" class="zd-outsource" /><span class="zd-slider"></span></span>
                  </label>
                  <label class="zd-switch-row">
                    <span>扫描职位描述中的外包、驻场和派遣词</span>
                    <span class="zd-switch"><input type="checkbox" class="zd-jd-outsource" /><span class="zd-slider"></span></span>
                  </label>
                  <label class="zd-switch-row">
                    <span>排除已沟通过 / 已投递职位</span>
                    <span class="zd-switch"><input type="checkbox" class="zd-contacted" /><span class="zd-slider"></span></span>
                  </label>
                  <label class="zd-switch-row">
                    <span>同一公司只保留 1 个职位</span>
                    <span class="zd-switch"><input type="checkbox" class="zd-dedupe" /><span class="zd-slider"></span></span>
                  </label>
                </div>
                <details class="zd-mini-details">
                  <summary>查看内置 IT 外包公司库</summary>
                  <div class="zd-outsource-list">${OUTSOURCE_COMPANIES.map(esc).join('、')}</div>
                </details>
              </div>
            </div>

            <div class="zd-group">
              <div class="zd-group-hd">
                <span class="zd-group-ico">${icon('search', 15)}</span>
                <div>
                  <div class="zd-group-title">关键词与匹配模式</div>
                  <div class="zd-group-sub">多个词可用逗号、分号或换行分隔</div>
                </div>
              </div>
              <div class="zd-match-seg" role="radiogroup" aria-label="匹配方式">
                <label class="zd-seg-opt"><input type="radio" name="zd_match_mode" value="fuzzy" /><span>模糊包含</span></label>
                <label class="zd-seg-opt"><input type="radio" name="zd_match_mode" value="exact" /><span>精确匹配</span></label>
                <label class="zd-seg-opt"><input type="radio" name="zd_match_mode" value="regex" /><span>正则表达式</span></label>
              </div>
              <div class="zd-hint zd-match-hint">包含任意一个关键词即可匹配</div>
              <div class="zd-regex-err" role="alert" style="display:none"></div>
              ${keywordField('zd-inc', '职位名包含', '前端，React，Vue')}
              ${keywordField('zd-exc', '职位名排除', '实习，销售，兼职')}
              ${keywordField('zd-exc-com', '公司名排除', '公司名称或关键词')}
              ${keywordField('zd-jd-inc', '职位描述包含', 'TypeScript，Vue3')}
              ${keywordField('zd-jd-exc', '职位描述排除', '大小周，出差，驻场')}
            </div>

            <div class="zd-group zd-requirements">
              <div class="zd-group-hd">
                <span class="zd-group-ico">${icon('briefcase', 15)}</span>
                <div>
                  <div class="zd-group-title">职位要求</div>
                  <div class="zd-group-sub">各项可多选，留空表示不限</div>
                </div>
              </div>
              <div class="zd-salary-fields">
                <label class="zd-fld"><span>薪资下限至少 (K)</span>
                  <input class="zd-sal-min" type="number" min="0" max="999" placeholder="不限" />
                </label>
                <label class="zd-fld"><span>薪资上限至多 (K)</span>
                  <input class="zd-sal-max" type="number" min="0" max="999" placeholder="不限" />
                </label>
              </div>
              <div class="zd-sal-warn" style="display:none"></div>
              <div class="zd-sub-lbl-row">
                <span class="zd-sub-lbl">学历要求 <em class="zd-chip-cnt" data-cnt="zd-deg">不限</em></span>
                <button type="button" class="zd-link-clr" data-clr-chips="zd-deg" style="display:none">清空</button>
              </div>
              <div class="zd-chips">${chipGroupHtml('zd-deg', DEGREES)}</div>
              <div class="zd-sub-lbl-row">
                <span class="zd-sub-lbl" style="margin:0">公司规模 <em class="zd-chip-cnt" data-cnt="zd-scale">不限</em></span>
                <button type="button" class="zd-link-clr" data-clr-chips="zd-scale" style="display:none">清空</button>
              </div>
              <div class="zd-chips">${chipGroupHtml('zd-scale', SCALES)}</div>
              <div class="zd-sub-lbl-row">
                <span class="zd-sub-lbl">工作经验 <em class="zd-chip-cnt" data-cnt="zd-exp">不限</em></span>
                <button type="button" class="zd-link-clr" data-clr-chips="zd-exp" style="display:none">清空</button>
              </div>
              <div class="zd-chips">${chipGroupHtml('zd-exp', EXPERIENCES)}</div>
            </div>

            <div class="zd-group zd-rhythm">
              <div class="zd-group-hd">
                <span class="zd-group-ico">${icon('zap', 15)}</span>
                <div>
                  <div class="zd-group-title">运行设置</div>
                  <div class="zd-group-sub">使用预设或自定义检查频率</div>
                </div>
              </div>
              <div class="zd-preset-row">
                <button type="button" class="zd-preset-pill" data-speed-preset="safeApply" title="防封安全投递：每轮 40 个，查详情 3.5~6.5s，投递 7~15s，每日上限 60">防封安全投递</button>
                <button type="button" class="zd-preset-pill" data-speed-preset="safe" title="间隔 3~5.5s，每 10 次冷却 20s">保守稳健</button>
                <button type="button" class="zd-preset-pill" data-speed-preset="balanced" title="间隔 2.2~4.2s，每 15 次冷却 15s">均衡推荐</button>
                <button type="button" class="zd-preset-pill" data-speed-preset="online" title="将活跃度改为仅在线，零详情请求直筛">仅在线直筛</button>
              </div>
              <div class="zd-run-fields">
                <label class="zd-fld"><span>每轮最多检查</span><input class="zd-max" type="number" min="1" max="2000" /></label>
                <div class="zd-fld">
                  <span>请求间隔 (ms)</span>
                  <div class="zd-range-inputs">
                    <input class="zd-dmin" type="number" min="300" max="60000" aria-label="最小请求间隔" />
                    <span>至</span><input class="zd-dmax" type="number" min="300" max="120000" aria-label="最大请求间隔" />
                  </div>
                </div>
                <div class="zd-fld">
                  <span>分段休息（填 0 关闭）</span>
                  <div class="zd-range-inputs">
                    <span>每</span><input class="zd-batch-size" type="number" min="0" max="500" aria-label="每批请求次数" />
                    <span>次停</span><input class="zd-batch-sec" type="number" min="0" max="600" aria-label="每批休息秒数" /><span>秒</span>
                  </div>
                </div>
              </div>
              <div class="zd-switch-list">
                <label class="zd-switch-row">
                  <span>隐藏不符合条件的职位</span>
                  <span class="zd-switch"><input type="checkbox" class="zd-hide" /><span class="zd-slider"></span></span>
                </label>
                <label class="zd-switch-row">
                  <span>自动加载更多职位</span>
                  <span class="zd-switch"><input type="checkbox" class="zd-more" /><span class="zd-slider"></span></span>
                </label>
                <label class="zd-switch-row" title="接口均失败时才抓取详情页 HTML（易触发风控，默认关闭）">
                  <span>允许备用详情请求（可能触发验证）</span>
                  <span class="zd-switch"><input type="checkbox" class="zd-html-fb" /><span class="zd-slider"></span></span>
                </label>
              </div>
            </div>
          </div>
        </div>

        <!-- TAB 3: 投递 & AI（横向双栏卡片布局，直奔配置） -->
        <div class="zd-pane" role="tabpanel" data-pane="ai">
          <div class="zd-bento-grid2">
            <div class="zd-col-stack">
              <div class="zd-group">
                <div class="zd-group-hd">
                  <span class="zd-group-ico">${icon('send', 15)}</span>
                  <div>
                    <div class="zd-group-title">投递方式</div>
                    <div class="zd-group-sub">仅在「筛选并投递」模式下自动打招呼</div>
                  </div>
                </div>
                <label class="zd-fld"><span>招呼语发送方式</span>
                  <select class="zd-greet-mode">
                    <option value="default">仅点立即沟通（使用 BOSS 默认招呼，不切页）</option>
                    <option value="fill">打开聊天页自动填入招呼语（人工确认发送）</option>
                    <option value="auto_send">后台打开聊天页自动发送自定义/AI 招呼语</option>
                  </select>
                </label>
                <div class="zd-row">
                  <label class="zd-inline-lbl">每日上限</label><input class="zd-daily-limit" aria-label="每日投递上限" type="number" min="1" max="500" style="width:62px" /><span class="zd-unit">个</span>
                  <label class="zd-inline-lbl" style="margin-left:8px">投递间隔</label>
                  <input class="zd-amin" aria-label="最小投递间隔" type="number" min="1000" style="width:68px" /><span class="zd-unit">~</span><input class="zd-amax" aria-label="最大投递间隔" type="number" min="1000" style="width:68px" /><span class="zd-unit">ms</span>
                </div>
                <div class="zd-apply-counter-bar">
                  <span class="zd-ac-info"><span class="zd-acc-badge" style="display:none"></span>今日已投 <strong class="zd-ai-today-cnt">0</strong> 个 · 历史去重 <strong class="zd-applied-total">0</strong> 个</span>
                  <div class="zd-ac-btns">
                    <button type="button" class="zd-mini-reset zd-reset-daily-2" title="仅将今日投递数归零">清零计数</button>
                    <button type="button" class="zd-mini-reset zd-clear-applied-2" title="清零今日计数并清空已投岗位去重记录">清空记录</button>
                  </div>
                </div>
                <div class="zd-hint" style="margin:-2px 0 8px">今日投递数和已投记录按当前 BOSS 账号分别保存。</div>
                <label class="zd-fld">
                  <span class="zd-fld-hd"><span>备用招呼语（AI 未启用或生成失败时使用）</span><span class="zd-char-cnt zd-fb-cnt">0 字</span></span>
                  <textarea class="zd-fallback-greet" rows="2" placeholder="输入通用开场白..."></textarea>
                </label>
              </div>

              <div class="zd-group">
                <div class="zd-group-hd zd-group-hd-split">
                  <div class="zd-group-hd-l">
                    <span class="zd-group-ico">${icon('cpu', 15)}</span>
                    <div>
                      <div class="zd-group-title">模型连接</div>
                      <div class="zd-group-sub">OpenAI 兼容格式，API Key 仅保存在本机</div>
                    </div>
                  </div>
                  <span class="zd-ai-state-pill">未配置密钥</span>
                </div>
                <div class="zd-bento-grid2" style="gap:8px">
                  <label class="zd-fld"><span>服务预设</span>
                    <select class="zd-ai-preset">${aiPresetOpts}</select>
                  </label>
                  <label class="zd-fld"><span>模型名称</span>
                    <input class="zd-ai-model" placeholder="deepseek-chat" />
                  </label>
                </div>
                <label class="zd-fld"><span>API Base URL</span>
                  <input class="zd-ai-url" placeholder="https://api.deepseek.com/v1" />
                </label>
                <label class="zd-fld"><span>API Key</span>
                  <div class="zd-row" style="margin:0">
                    <input class="zd-ai-key" type="password" placeholder="sk-..." style="flex:1" />
                    <button type="button" class="zd-btn zd-key-toggle">显示</button>
                    <button type="button" class="zd-btn zd-primary zd-ai-test">测试连接</button>
                  </div>
                </label>
                <div class="zd-ai-test-msg"></div>
              </div>
            </div>

            <div class="zd-group" style="display:flex;flex-direction:column">
              <div class="zd-group-hd">
                <span class="zd-group-ico zd-ico-ai">${icon('sparkles', 15)}</span>
                <div>
                  <div class="zd-group-title">AI 匹配与招呼语</div>
                  <div class="zd-group-sub">结合简历和职位描述评估匹配度、生成开场白</div>
                </div>
              </div>
              <div class="zd-switch-list zd-ai-switches">
                <label class="zd-switch-row">
                  <span>启用 AI 匹配度筛选（低于阈值自动筛除）</span>
                  <span class="zd-switch"><input type="checkbox" class="zd-ai-match" /><span class="zd-slider"></span></span>
                </label>
                <div class="zd-score-row">
                  <span class="zd-inline-lbl">最低匹配分阈值</span>
                  <input type="range" class="zd-ai-score-range" aria-label="最低匹配分滑块" min="0" max="100" step="5" value="70" />
                  <div class="zd-score-num-wrap">
                    <input class="zd-ai-score" aria-label="最低匹配分" type="number" min="0" max="100" />
                    <span class="zd-unit">分</span>
                  </div>
                </div>
                <label class="zd-switch-row">
                  <span>启用 AI 个性化招呼语生成</span>
                  <span class="zd-switch"><input type="checkbox" class="zd-ai-greet" /><span class="zd-slider"></span></span>
                </label>
              </div>
              <label class="zd-fld" style="flex:1;display:flex;flex-direction:column;margin-top:8px">
                <span class="zd-fld-hd"><span>个人简历 / 核心亮点</span><span class="zd-char-cnt zd-resume-cnt">0 字 · 建议 150~600 字</span></span>
                <textarea class="zd-resume" rows="8" style="flex:1;min-height:110px" placeholder="例如：5 年前端架构与中台研发经验，主导 Vue3 + TypeScript 重构，首屏渲染耗时降低 45%..."></textarea>
              </label>
              <details class="zd-mini-details">
                <summary>编辑 AI 提示词模板</summary>
                <div class="zd-hint">可用变量 {{resume}} {{jobName}} {{company}} {{salary}} {{jd}}</div>
                <label class="zd-fld"><span>招呼语提示词</span>
                  <textarea class="zd-p-greet" rows="3"></textarea>
                </label>
                <label class="zd-fld"><span>评分提示词</span>
                  <textarea class="zd-p-match" rows="3"></textarea>
                </label>
                <button type="button" class="zd-btn zd-p-reset">恢复默认提示词</button>
              </details>
            </div>
          </div>

          <div class="zd-group zd-reply-group">
            <div class="zd-group-hd zd-group-hd-split">
              <div class="zd-group-hd-l">
                <span class="zd-group-ico zd-ico-ai">${icon('message', 15)}</span>
                <div>
                  <div class="zd-group-title">聊天回复助手<em class="zd-new-badge">NEW</em></div>
                  <div class="zd-group-sub">在 BOSS 聊天页读取当前会话，生成可直接发送的回复建议</div>
                </div>
              </div>
              <span class="zd-reply-state">未开启</span>
            </div>
            <div class="zd-reply-body">
              <div>
                <label class="zd-switch-row zd-reply-toggle">
                  <span>在聊天页显示 AI 回复建议<small>只读取当前会话，生成后由你确认发送，绝不自动发出</small></span>
                  <span class="zd-switch"><input type="checkbox" class="zd-ai-reply" /><span class="zd-slider"></span></span>
                </label>
                <div class="zd-reply-styles" role="radiogroup" aria-label="AI 回复风格">
                  ${REPLY_STYLES.map((s, i) => `<label class="zd-reply-style">
                    <input type="radio" name="zd_reply_style" value="${s.value}"${i === 0 ? ' checked' : ''} />
                    <span><b>${s.label}</b><i>${s.hint}</i></span>
                  </label>`).join('')}
                </div>
              </div>
              <div>
                <label class="zd-fld">
                  <span class="zd-fld-hd"><span>补充要求（可选）</span><span class="zd-char-cnt zd-reply-extra-cnt">0 字</span></span>
                  <textarea class="zd-ai-reply-extra" rows="2" placeholder="例如：强调可远程协作，先别主动聊薪资"></textarea>
                </label>
                <details class="zd-mini-details zd-reply-prompt">
                  <summary>编辑回复提示词模板</summary>
                  <div class="zd-hint">可用变量 {{resume}} {{jobName}} {{company}} {{chat}} {{style}} {{extra}}</div>
                  <label class="zd-fld"><textarea class="zd-ai-reply-prompt" rows="5"></textarea></label>
                  <button type="button" class="zd-btn zd-reply-reset">${icon('reset', 12)}<span>恢复默认</span></button>
                </details>
              </div>
            </div>
          </div>
        </div>

        <!-- TAB 4: 数据统计与日志（横向左统计 + 右日志） -->
        <div class="zd-pane" role="tabpanel" data-pane="logs">
          <div class="zd-logs-layout">
            <div class="zd-group" style="display:flex;flex-direction:column;justify-content:space-between">
              <div>
                <div class="zd-group-hd">
                  <span class="zd-group-ico">${icon('sliders', 15)}</span>
                  <div>
                    <div class="zd-group-title">筛除原因分布</div>
                    <div class="zd-group-sub">实时统计各规则拦截占比</div>
                  </div>
                </div>
                <div class="zd-breakdown"><div class="zd-empty-txt">开始筛选后自动统计筛除原因</div></div>
              </div>
              <div class="zd-row zd-btns" style="margin-top:12px;margin-bottom:0">
                <button type="button" class="zd-btn zd-clear-logs">清空日志</button>
                <button type="button" class="zd-btn zd-clear-cache">清活跃度缓存</button>
                <button type="button" class="zd-btn zd-clear-applied">清投递记录</button>
              </div>
            </div>

            <div class="zd-group" style="display:flex;flex-direction:column">
              <div class="zd-log-top">
                <div class="zd-group-title" style="margin:0">实时运行日志</div>
                <div class="zd-log-top-right">
                  <div class="zd-log-filters">
                    <button type="button" class="zd-lf active" data-lf="all">全部 <span class="zd-lf-n"></span></button>
                    <button type="button" class="zd-lf" data-lf="pass">通过 <span class="zd-lf-n"></span></button>
                    <button type="button" class="zd-lf" data-lf="fail">筛除 <span class="zd-lf-n"></span></button>
                    <button type="button" class="zd-lf" data-lf="apply">投递 <span class="zd-lf-n"></span></button>
                    <button type="button" class="zd-lf" data-lf="ai">AI <span class="zd-lf-n"></span></button>
                    <button type="button" class="zd-lf" data-lf="warn">警告 <span class="zd-lf-n"></span></button>
                  </div>
                  <button type="button" class="zd-mini-reset zd-copy-logs" title="复制当前日志到剪贴板">${icon('copy', 11)}<span>复制</span></button>
                </div>
              </div>
              <div class="zd-logs"></div>
            </div>
          </div>
        </div>
      </div>

      <dialog class="zd-profile-dialog" aria-labelledby="zdtd-profile-title">
        <form class="zd-profile-form">
          <div class="zd-group-hd">
            <span class="zd-group-ico">${icon('layers', 17)}</span>
            <div class="zd-group-title" id="zdtd-profile-title"></div>
          </div>
          <div class="zd-prof-note"></div>
          <input class="zd-prof-name" aria-label="方案名称" placeholder="例如 杭州 · 前端开发" autocomplete="off" />
          <div class="zd-prof-actions">
            <button class="zd-btn zd-prof-cancel" type="button">取消</button>
            <button class="zd-btn zd-primary zd-prof-submit" type="submit">创建方案</button>
          </div>
        </form>
      </dialog>

      <dialog class="zd-drawer" aria-label="AI 招呼语预览">
        <div class="zd-drawer-card">
          <div class="zd-drawer-hd">
            <span class="zd-drawer-title-wrap">${icon('sparkles', 15)}<span class="zd-drawer-title">AI 招呼语</span></span>
            <button type="button" class="zd-icon-btn zd-drawer-close" title="关闭 (Esc)">${icon('close', 14)}</button>
          </div>
          <textarea class="zd-drawer-text" aria-label="编辑招呼语" rows="5"></textarea>
          <div class="zd-drawer-meta">
            <span class="zd-drawer-cnt">0 字 · 建议 60~120 字</span>
            <span class="zd-drawer-tip">按 Esc 或点击空白处可关闭</span>
          </div>
          <div class="zd-row zd-btns" style="margin-top:10px;margin-bottom:0">
            <button type="button" class="zd-btn zd-drawer-regen">${icon('reset', 13)}<span>重新生成</span></button>
            <button type="button" class="zd-btn zd-drawer-copy">${icon('copy', 13)}<span>复制内容</span></button>
            <button type="button" class="zd-btn zd-primary zd-drawer-chat">${icon('send', 13)}<span>带入聊天窗口</span></button>
          </div>
        </div>
      </dialog>

      <dialog class="zd-city-dialog" aria-label="请选择城市"></dialog>

      <dialog class="zd-safety-dialog" aria-labelledby="zdtd-safety-title">
        <div class="zd-safety-card">
          <div class="zd-drawer-hd">
            <span class="zd-drawer-title-wrap">${icon('shield', 16)}<span class="zd-drawer-title" id="zdtd-safety-title">防风控与安全投递指南</span></span>
            <button type="button" class="zd-icon-btn zd-safety-close" title="关闭 (Esc)">${icon('close', 14)}</button>
          </div>
          <div class="zd-safety-banner" data-level="ok">
            <strong class="zd-safety-status">当前状态良好 · 拟人节律与分段冷却已生效</strong>
            <p class="zd-safety-detail">自动投递已内置非均匀拟人延迟、查后阅读停顿、每 8 次深冷却 45~85 秒及单日高负荷自动降速。</p>
            <div class="zd-safety-lock-ops" style="display:none">
              <button type="button" class="zd-btn zd-safety-unlock">已手动解除验证，解锁运行</button>
            </div>
          </div>
          <ul class="zd-safety-rules">
            <li><b>一号一环境</b><span>切勿在同一浏览器和同一 IP 下频繁退出切换多个 BOSS 账号，多账号请使用不同 Chrome 个人资料隔离。</span></li>
            <li><b>分时段控制单日量</b><span>建议分早 / 中 / 晚 3 批投递，每批 20~30 个，单号单日控制在 60~80 次以内；切勿多号同日拉满 150 次。</span></li>
            <li><b>优先「仅在线直筛」</b><span>无需筛选 JD 关键词时，切到「仅在线」可实现 0 详情接口请求直接筛选投递，大幅降低风控概率。</span></li>
            <li><b>遇风控立刻停手</b><span>出现滑块验证或「访问受限」时请立即停止并等待解封时间结束，期间切勿反复刷新页面，否则可能触发续封。</span></li>
          </ul>
          <div class="zd-safety-foot">
            <label class="zd-safety-mute"><input type="checkbox" class="zd-safety-mute-cb" /><span>今日不再自动弹出</span></label>
            <div class="zd-safety-foot-btns">
              <button type="button" class="zd-btn zd-primary zd-safety-apply-preset">${icon('shield', 13)}<span>一键应用防封安全投递预设</span></button>
              <button type="button" class="zd-btn zd-safety-ok">我知道了</button>
            </div>
          </div>
        </div>
      </dialog>
    `;

    // 品牌图片失败回退到矢量图标
    const brandImg = panel.querySelector('.zd-brand-img');
    if (brandImg) {
      brandImg.addEventListener('error', () => {
        brandImg.style.display = 'none';
        panel.querySelector('.zd-brand-badge').classList.add('zd-no-img');
      });
    }

    const slot = document.createElement('div');
    slot.id = 'zdtd-slot';
    slot.appendChild(panel);

    function mountPanelInFlow() {
      // 紧贴页面最顶部布局（BOSS 顶部导航与搜索栏在展开态下自动隐藏，下方直接衔接原生职位列表）
      const beforeSelectors = ['.page-jobs-main', '.search-job-result', '.job-list-container', '.rec-job-list', '.job-list-box'];
      for (const sel of beforeSelectors) {
        const anchor = document.querySelector(sel);
        if (anchor && anchor.parentNode && anchor !== slot && !slot.contains(anchor)) {
          if (anchor.previousElementSibling !== slot) anchor.parentNode.insertBefore(slot, anchor);
          return;
        }
      }
      if (!slot.parentNode) document.body.prepend(slot);
    }
    mountPanelInFlow();

    function syncTopMode() {
      document.body?.classList.toggle('zdtd-top-mode', !isCollapsed);
    }

    const $ = (s) => panel.querySelector(s);
    const $$ = (s) => [...panel.querySelectorAll(s)];

    // 紧凑工作台吸顶时沿用原尺寸。长表单和展开的结果随页面滚动，只吸附导航。
    let isCollapsed = false;
    syncTopMode();
    let resultsExpanded = false;
    let isStuck = false;
    let stickyRaf = 0;
    let headerNodes = [];
    let headerDirty = true;
    let topOffset = 0;
    const headerSelector = [
      'header', '#header', '.job-search-wrapper', '.job-search-box', '.search-job-box',
      '.search-condition-wrapper', '.condition-wrap', '.filter-box',
      'body > div', '#wrap > div', '#main > div'
    ].join(', ');

    function measureHeaderBottom() {
      // 插件展开时直接填充页面最顶部（y=0），下方只保留 BOSS 原生职位列表
      return 0;
    }

    function releasePanel() {
      if (!isStuck) return;
      isStuck = false;
      panel.classList.remove('zd-stuck', 'zd-stuck-flush');
      slot.style.height = '';
      panel.style.left = panel.style.width = panel.style.top = panel.style.maxHeight = '';
    }

    function syncStickyNow() {
      stickyRaf = 0;
      if (!slot.isConnected || isCollapsed) return;
      const rect = slot.getBoundingClientRect();
      const offset = measureHeaderBottom();
      // 整个工作台直接吸附置顶定住（含所有页签与展开结果），退出吸顶留 10px 滞回防抖，绝不闪烁或跳动原生列表
      const pin = rect.top <= offset + (isStuck ? 10 : 0);
      if (topOffset !== offset) {
        topOffset = offset;
        slot.style.setProperty('--zd-sticky-top', offset + 'px');
      }
      if (pin) {
        const top = Math.max(rect.top, offset) + 'px';
        const maxH = Math.max(220, innerHeight - offset - 12) + 'px';
        if (!isStuck) {
          slot.style.height = panel.getBoundingClientRect().height + 'px';
          isStuck = true;
          panel.classList.add('zd-stuck');
        }
        panel.classList.add('zd-stuck-flush');
        if (panel.style.left !== rect.left + 'px') panel.style.left = rect.left + 'px';
        if (panel.style.width !== rect.width + 'px') panel.style.width = rect.width + 'px';
        if (panel.style.top !== top) panel.style.top = top;
        if (panel.style.maxHeight !== maxH) panel.style.maxHeight = maxH;
      } else {
        releasePanel();
      }
      pill.classList.toggle('zd-show', false);
    }

    function scheduleStickySync(e) {
      if (e?.type === 'scroll' && e.target !== document && !e.target.contains?.(slot)) return;
      if (!stickyRaf) stickyRaf = requestAnimationFrame(syncStickyNow);
    }

    function revealPanel() {
      const top = slot.getBoundingClientRect().top;
      if (top < topOffset - 1 || top > innerHeight - 80) {
        slot.scrollIntoView({ block: 'start', behavior: 'instant' });
      }
      scheduleStickySync();
    }

    function setCollapsed(v, persist) {
      isCollapsed = !!v;
      syncTopMode();
      if (isCollapsed) releasePanel();
      panel.classList.toggle('zd-collapsed', isCollapsed);
      slot.hidden = isCollapsed;
      pill.classList.toggle('zd-show', isCollapsed);
      if (!isCollapsed) {
        scheduleStickySync();
        requestAnimationFrame(paintTabInk);
      }
      if (persist) storageSet({ zdtd_ui_collapsed: isCollapsed });
    }
    $('.zd-min').onclick = () => setCollapsed(true, true);
    pill.querySelector('.zd-pill-run').onclick = (e) => {
      e.stopPropagation();
      callbacks.onStartStop && callbacks.onStartStop();
    };
    pill.onclick = () => {
      setCollapsed(false, true);
      revealPanel();
      $('.zd-tab.active').focus({ preventScroll: true });
    };
    const sizeObserver = new ResizeObserver(scheduleStickySync);
    sizeObserver.observe(panel);
    sizeObserver.observe(slot);
    const headerObserver = new MutationObserver(() => {
      headerDirty = true;
      scheduleStickySync();
    });
    headerObserver.observe(document.body, { childList: true });
    document.addEventListener('scroll', scheduleStickySync, { passive: true, capture: true });
    window.addEventListener('resize', scheduleStickySync, { passive: true });

    function setResultsExpanded(exp) {
      resultsExpanded = !!exp;
      $('.zd-results-wrap').classList.toggle('is-collapsed', !resultsExpanded);
      $('.zd-toggle-results').setAttribute('aria-expanded', String(resultsExpanded));
      scheduleStickySync();
    }
    $('.zd-toggle-results').onclick = () => setResultsExpanded(!resultsExpanded);

    // 横向叠牌（默认） / 纵向列表切换 + 滚轮横向丝滑滚动
    let cardViewMode = 'deck';
    $$('.zd-view-btn').forEach((btn) => {
      btn.onclick = () => {
        cardViewMode = btn.dataset.view === 'list' ? 'list' : 'deck';
        $$('.zd-view-btn').forEach((x) => x.classList.toggle('active', x === btn));
        const grid = $('.zd-results > .zd-job-grid');
        if (grid) grid.classList.toggle('is-list', cardViewMode === 'list');
      };
    });
    const resultsBox = $('.zd-results');
    if (resultsBox) {
      resultsBox.addEventListener('wheel', (e) => {
        if (cardViewMode !== 'deck' || e.ctrlKey) return;
        if (resultsBox.scrollWidth <= resultsBox.clientWidth + 2) return;
        if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) {
          const atLeft = resultsBox.scrollLeft <= 0 && e.deltaY < 0;
          const atRight = resultsBox.scrollLeft + resultsBox.clientWidth >= resultsBox.scrollWidth - 1 && e.deltaY > 0;
          if (!atLeft && !atRight) {
            e.preventDefault();
            resultsBox.scrollLeft += e.deltaY;
          }
        }
      }, { passive: false });
    }

    // -------------------------------------------------------- Tab 切换与日志过滤
    const tabs = $$('.zd-tab');
    const tabInk = $('.zd-tab-ink');
    function paintTabInk() {
      const active = tabs.find((b) => b.classList.contains('active'));
      if (!tabInk || !active || !active.offsetWidth) return;
      tabInk.style.width = active.offsetWidth + 'px';
      tabInk.style.transform = `translateX(${active.offsetLeft}px)`;
    }
    function switchTab(name) {
      if (name !== activeTab) releasePanel();
      activeTab = name;
      tabs.forEach((b) => {
        const on = b.dataset.tab === name;
        b.classList.toggle('active', on);
        b.setAttribute('aria-selected', String(on));
        b.tabIndex = on ? 0 : -1;
      });
      $$('.zd-pane').forEach((p) => p.classList.toggle('active', p.dataset.pane === name));
      paintTabInk();
      revealPanel();
    }
    tabs.forEach((b, index) => {
      const name = b.dataset.tab;
      const pane = $(`.zd-pane[data-pane="${name}"]`);
      b.id = 'zdtd-tab-' + name;
      pane.id = 'zdtd-pane-' + name;
      b.tabIndex = name === activeTab ? 0 : -1;
      b.setAttribute('aria-controls', pane.id);
      pane.setAttribute('aria-labelledby', b.id);
      b.onclick = () => switchTab(name);
      b.onkeydown = (e) => {
        const keys = { ArrowLeft: index - 1, ArrowRight: index + 1, Home: 0, End: tabs.length - 1 };
        if (!Object.hasOwn(keys, e.key)) return;
        e.preventDefault();
        const tab = tabs[(keys[e.key] + tabs.length) % tabs.length];
        switchTab(tab.dataset.tab);
        tab.focus({ preventScroll: true });
      };
    });

    paintTabInk();
    requestAnimationFrame(paintTabInk);
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(paintTabInk).catch(() => {});
    const tabObserver = new ResizeObserver(paintTabInk);
    tabObserver.observe($('.zd-tabs'));
    window.addEventListener('resize', paintTabInk, { passive: true });

    $$('.zd-lf').forEach((b) => {
      b.onclick = () => {
        logFilter = b.dataset.lf;
        previousLogs = [];
        $$('.zd-lf').forEach((x) => x.classList.toggle('active', x === b));
        callbacks.onLogFilterChange && callbacks.onLogFilterChange();
      };
    });
    $('.zd-copy-logs').onclick = () => callbacks.onCopyLogs && callbacks.onCopyLogs(logFilter);

    // -------------------------------------------------------- 辅助控件与微交互状态同步
    let extraCitiesCache = [];
    function syncCityBtnLabel(code) {
      const lbl = $('.zd-city-lbl');
      const btn = $('.zd-city-btn');
      if (!lbl || !btn) return;
      const name = getCityName(code, extraCitiesCache);
      lbl.textContent = name;
      btn.title = `工作城市：${name}（点击切换）`;
    }

    function ensureCityOption(code) {
      const sel = $('.zd-city');
      if (!code || !sel) return;
      if (![...sel.options].some((o) => o.value === code)) {
        const opt = document.createElement('option');
        opt.value = code;
        opt.textContent = getCityName(code, extraCitiesCache);
        sel.appendChild(opt);
      }
      sel.value = code;
      syncCityBtnLabel(code);
    }

    const cityPicker = mountCityDialog($('.zd-city-dialog'), {
      getSelectedCode: () => $('.zd-city').value,
      getTrigger: () => $('.zd-city-btn'),
      onSelect: (code) => {
        ensureCityOption(code);
        $('.zd-city').dispatchEvent(new Event('change', { bubbles: true }));
      }
    });
    $('.zd-city-btn').onclick = () => cityPicker && cityPicker.open();
    $('.zd-location').onclick = () => cityPicker && cityPicker.open();
    $('.zd-city').addEventListener('change', () => syncCityBtnLabel($('.zd-city').value));

    function applyExtraCities(extra, byLetter) {
      const sel = $('.zd-city');
      if (Array.isArray(extra) && extra.length) {
        extraCitiesCache = extra;
        if (sel) {
          const cur = sel.value;
          sel.innerHTML = buildCityOptionsHtml(extra);
          if (cur) ensureCityOption(cur);
        }
      }
      if (byLetter && cityPicker) cityPicker.setExtraByLetter(byLetter);
    }

    (async function hydrateAllBossCities() {
      try {
        const raw = await storageGet(['zdtd_cities_cache']);
        const cached = raw && raw.zdtd_cities_cache;
        if (cached && Array.isArray(cached.extra) && Date.now() - Number(cached.ts || 0) < 7 * 86400 * 1000) {
          applyExtraCities(cached.extra, cached.byLetter);
          return;
        }
        if (!/(?:^|\.)zhipin\.com$/i.test(location.hostname || '')) return;
        const resp = await fetch('/wapi/zpCommon/data/cityGroup.json', { credentials: 'include' });
        if (!resp || !resp.ok) return;
        const data = await resp.json();
        const parsed = parseBossCityGroupMap(data);
        applyExtraCities(parsed.extra, parsed.byLetter);
        storageSet({ zdtd_cities_cache: { extra: parsed.extra, byLetter: parsed.byLetter, ts: Date.now() } }).catch(() => {});
      } catch (e) { /* ignore offline */ }
    })();

    function syncActiveTierVisual(rank) {
      const r = String(rank);
      const level = ACTIVE_LEVELS[Number(rank)];
      $('.zd-tier-caption').textContent = !level || level.rank === 0 ? '仅保留当前在线的招聘方' :
        `保留从在线到${level.label}的招聘方，共 ${level.rank + 1} 档`;
      $$('.zd-tier[data-rank]').forEach((btn) => {
        btn.classList.toggle('in-range', Number(btn.dataset.rank) <= Number(rank));
        btn.classList.toggle('is-active', btn.dataset.rank === r);
        btn.setAttribute('aria-pressed', String(btn.dataset.rank === r));
      });
    }

    function updateWordCount(sel) {
      const words = splitWords($(sel).value);
      const badge = $(`.zd-fld-meta[data-meta-for="${sel}"]`);
      badge.textContent = words.length ? `${words.length} 项` : '';
      badge.classList.toggle('has-val', words.length > 0);
      // 词条即时预览：把已解析的多个词变成小胶囊，替代“看不出来填了几个词”的旧体验。
      const preview = $(`.zd-word-preview[data-preview-for="${sel}"]`);
      if (preview) {
        const shown = words.slice(0, 8);
        const more = words.length - shown.length;
        preview.innerHTML = shown.map((word) => {
          const text = word.length > 18 ? word.slice(0, 18) + '…' : word;
          return `<span class="zd-word-chip">${esc(text)}</span>`;
        }).join('') + (more > 0 ? `<span class="zd-word-chip is-more">+${more}</span>` : '');
      }
    }

    function refreshFieldMeta() {
      keywordFields.forEach(updateWordCount);
      // 多选标签计数 & 清空按钮
      ['zd-deg', 'zd-scale', 'zd-exp'].forEach((cls) => {
        const n = $$('.' + cls).filter((el) => el.checked).length;
        const cntEl = panel.querySelector(`.zd-chip-cnt[data-cnt="${cls}"]`);
        const clrBtn = panel.querySelector(`.zd-link-clr[data-clr-chips="${cls}"]`);
        if (cntEl) cntEl.textContent = n ? `已选 ${n} 项` : '不限';
        if (clrBtn) clrBtn.style.display = n ? 'inline' : 'none';
      });
      // 薪资区间合理性校验
      const salMin = Number($('.zd-sal-min').value) || 0;
      const salMax = Number($('.zd-sal-max').value) || 0;
      const salWarn = $('.zd-sal-warn');
      if (salWarn) {
        if (salMin > 0 && salMax > 0 && salMin > salMax) {
          salWarn.style.display = 'block';
          salWarn.textContent = `提示：薪资上限要求 (${salMin}K) 高于下限限制 (${salMax}K)，可能排除了部分正常区间岗位。`;
        } else {
          salWarn.style.display = 'none';
        }
      }
      // 字数统计 & AI 配置状态灯
      const fbLen = ($('.zd-fallback-greet').value || '').trim().length;
      if ($('.zd-fb-cnt')) $('.zd-fb-cnt').textContent = `${fbLen} 字`;
      const resLen = ($('.zd-resume').value || '').trim().length;
      if ($('.zd-resume-cnt')) {
        $('.zd-resume-cnt').textContent = resLen
          ? `${resLen} 字${resLen < 60 ? ' · 建议补充核心技能与项目亮点' : ' · 内容充实'}`
          : '0 字 · 建议 150~600 字';
      }
      const aiScoreRow = $('.zd-score-row');
      if (aiScoreRow) aiScoreRow.classList.toggle('is-dim', !$('.zd-ai-match').checked);
      const replyOn = !!$('.zd-ai-reply')?.checked;
      const replyState = $('.zd-reply-state');
      if (replyState) {
        replyState.textContent = replyOn ? '已开启' : '未开启';
        replyState.classList.toggle('is-on', replyOn);
      }
      if ($('.zd-reply-extra-cnt')) {
        const extraLen = ($('.zd-ai-reply-extra').value || '').trim().length;
        $('.zd-reply-extra-cnt').textContent = `${extraLen} 字`;
      }
      const aiDot = $('.zd-ai-dot');
      if (aiDot) aiDot.style.display = ($('.zd-ai-match').checked || $('.zd-ai-greet').checked || replyOn) ? 'inline-block' : 'none';
      updateAiStatePill();
    }

    let aiConnectedOk = false;
    function updateAiStatePill() {
      const pillEl = $('.zd-ai-state-pill');
      if (!pillEl) return;
      const url = ($('.zd-ai-url').value || '').trim();
      const key = ($('.zd-ai-key').value || '').trim();
      const model = ($('.zd-ai-model').value || '').trim();
      const isLocal = /^https?:\/\/(127\.0\.0\.1|localhost)/i.test(url);
      pillEl.className = 'zd-ai-state-pill';
      if (aiConnectedOk) {
        pillEl.classList.add('ok');
        pillEl.textContent = '接口已连通';
      } else if (!url || !model) {
        pillEl.classList.add('idle');
        pillEl.textContent = '待配置';
      } else if (isLocal) {
        pillEl.classList.add('ready');
        pillEl.textContent = '本地模型就绪';
      } else if (!key) {
        pillEl.classList.add('warn');
        pillEl.textContent = '待填 API Key';
      } else {
        pillEl.classList.add('ready');
        pillEl.textContent = '配置就绪';
      }
    }

    function updateMatchHint(mode) {
      const hints = {
        fuzzy: '包含任意一个关键词即可匹配',
        exact: '职位和公司名称须完全相同，描述按整词匹配',
        regex: '每项一条正则，默认忽略大小写。如 ^(高级)?前端'
      };
      $('.zd-match-hint').textContent = hints[mode] || hints.fuzzy;
      checkRegexErrors(mode);
    }

    function checkRegexErrors(mode) {
      const box = $('.zd-regex-err');
      const errors = [];
      for (const sel of keywordFields) {
        const input = $(sel);
        const [error] = validatePatterns(input.value, mode);
        input.setAttribute('aria-invalid', String(!!error));
        if (error) errors.push(input.labels[0].querySelector('span span').textContent + ' · ' + error);
      }
      box.style.display = errors.length ? 'block' : 'none';
      box.textContent = errors.length ? '正则语法错误 ' + errors.join('；') : '';
    }

    function updateModeUI(workMode) {
      const apply = workMode === 'apply';
      $('.zd-apply-warn').style.display = apply ? 'flex' : 'none';
      $('.zd-search span').textContent = apply ? '搜索并投递' : '搜索并筛选';
      panel.classList.toggle('is-apply-mode', apply);
      callbacks.onModeVisualChange && callbacks.onModeVisualChange(workMode);
    }

    function clearInput(input) {
      if (!input.value) return;
      input.value = '';
      input.focus({ preventScroll: true });
      input.dispatchEvent(new Event('input', { bubbles: true }));
      input.dispatchEvent(new Event('change', { bubbles: true }));
    }

    function editingWithIME(e) {
      return e.isComposing || e.keyCode === 229;
    }

    // 结果栏工具交互
    const resSearch = $('.zd-res-search');
    const resSearchClr = $('.zd-res-search-clr');
    let lastQuery = '';
    function filterResults() {
      const query = resSearch.value;
      resSearchClr.style.display = query ? 'inline-flex' : 'none';
      if (lastQuery === query) return;
      lastQuery = query;
      callbacks.onResultViewChange?.({ query });
    }
    resSearch.addEventListener('input', (e) => { if (!e.isComposing) filterResults(); });
    resSearch.addEventListener('compositionend', filterResults);
    resSearch.addEventListener('keydown', (e) => {
      if (!editingWithIME(e) && e.key === 'Escape') clearInput(resSearch);
    });
    resSearchClr.onclick = () => clearInput(resSearch);
    $('.zd-res-sort').addEventListener('change', (e) => {
      callbacks.onResultViewChange && callbacks.onResultViewChange({ sortBy: e.target.value });
    });
    $('.zd-res-unapplied').addEventListener('change', (e) => {
      callbacks.onResultViewChange && callbacks.onResultViewChange({ onlyUnapplied: e.target.checked });
    });

    // 清空多选芯片组
    $$('.zd-link-clr[data-clr-chips]').forEach((btn) => {
      btn.onclick = () => {
        const cls = btn.dataset.clrChips;
        $$('.' + cls).forEach((el) => { el.checked = false; });
        refreshFieldMeta();
        callbacks.onSettingsChange(btn);
      };
    });

    // 防风控一键预设
    $$('.zd-preset-pill[data-speed-preset]').forEach((btn) => {
      btn.onclick = () => callbacks.onApplySpeedPreset && callbacks.onApplySpeedPreset(btn.dataset.speedPreset);
    });

    // AI 分数滑块与数字框双向同步
    const scoreRange = $('.zd-ai-score-range');
    const scoreInput = $('.zd-ai-score');
    scoreRange.addEventListener('input', () => {
      scoreInput.value = scoreRange.value;
    });
    scoreRange.addEventListener('change', () => {
      scoreInput.value = scoreRange.value;
      callbacks.onSettingsChange(scoreInput);
    });
    scoreInput.addEventListener('input', () => {
      const v = Math.max(0, Math.min(100, Number(scoreInput.value) || 0));
      scoreRange.value = String(v);
    });

    // 输入实时反馈（正则校验、字数统计、AI 状态）
    keywordFields.forEach((sel) => {
      const input = $(sel);
      input.addEventListener('input', (e) => {
        if (e.isComposing) return;
        updateWordCount(sel);
        const mode = $('input[name="zd_match_mode"]:checked')?.value;
        if (mode === 'regex') checkRegexErrors(mode);
      });
      input.nextElementSibling.onclick = () => clearInput(input);
    });
    ['.zd-sal-min', '.zd-sal-max', '.zd-fallback-greet', '.zd-resume', '.zd-ai-reply-extra'].forEach((sel) => {
      $(sel).addEventListener('input', refreshFieldMeta);
    });
    $('.zd-ai-reply').addEventListener('change', refreshFieldMeta);
    ['.zd-ai-url', '.zd-ai-key', '.zd-ai-model'].forEach((sel) => {
      $(sel).addEventListener('input', () => {
        aiConnectedOk = false;
        updateAiStatePill();
      });
    });

    $('.zd-check-update').onclick = () => callbacks.onCheckUpdate && callbacks.onCheckUpdate();
    $('.zd-upd-dismiss').onclick = () => {
      $('.zd-update-bar').style.display = 'none';
      if (latestUpdateVer && callbacks.onIgnoreUpdate) callbacks.onIgnoreUpdate(latestUpdateVer);
    };
    $('.zd-rules-export').onclick = () => callbacks.onExportRules && callbacks.onExportRules();
    $('.zd-rules-import').onclick = () => { const inp = $('.zd-rules-file'); if (inp) inp.click(); };
    $('.zd-rules-file').addEventListener('change', async (e) => {
      const file = e.target.files && e.target.files[0];
      e.target.value = '';
      if (!file || !callbacks.onImportRules) return;
      try {
        const text = await file.text();
        await callbacks.onImportRules(text, file.name);
      } catch (err) {
        setRulesMsg('读取文件失败：' + (err.message || err), false);
      }
    });
    $('.zd-rules-reset').onclick = () => callbacks.onResetRules && callbacks.onResetRules();

    $('.zd-active-quick').addEventListener('change', () => {
      $('.zd-active').value = $('.zd-active-quick').value;
      syncActiveTierVisual($('.zd-active').value);
    });
    $('.zd-active').addEventListener('change', () => {
      $('.zd-active-quick').value = $('.zd-active').value;
      syncActiveTierVisual($('.zd-active').value);
    });
    $$('.zd-tier[data-rank]').forEach((btn) => {
      btn.onclick = () => {
        $('.zd-active').value = btn.dataset.rank;
        $('.zd-active-quick').value = btn.dataset.rank;
        syncActiveTierVisual(btn.dataset.rank);
        callbacks.onSettingsChange(btn);
      };
    });

    $('.zd-ai-preset').addEventListener('change', () => {
      const key = $('.zd-ai-preset').value;
      const p = AI_PRESETS[key];
      if (p && key !== 'custom') {
        $('.zd-ai-url').value = p.baseUrl;
        $('.zd-ai-model').value = p.model;
      }
      aiConnectedOk = false;
      updateAiStatePill();
    });
    $('.zd-key-toggle').onclick = () => {
      const inp = $('.zd-ai-key');
      const show = inp.type === 'password';
      inp.type = show ? 'text' : 'password';
      $('.zd-key-toggle').textContent = show ? '隐藏' : '显示';
    };
    $('.zd-p-reset').onclick = () => {
      $('.zd-p-greet').value = DEFAULT_GREETING_PROMPT;
      $('.zd-p-match').value = DEFAULT_MATCH_PROMPT;
      callbacks.onSettingsChange();
      showToast('已恢复默认 AI 提示词模板', { tone: 'info' });
    };
    $('.zd-reply-reset').onclick = () => {
      $('.zd-ai-reply-prompt').value = DEFAULT_REPLY_PROMPT;
      callbacks.onSettingsChange();
      showToast('已恢复默认回复提示词', { tone: 'info' });
    };

    // 点击规则摘要胶囊，直接跳转到对应配置页
    $('.zd-rule-pills').addEventListener('click', (e) => {
      const pillBtn = e.target.closest('.zd-rpill');
      if (!pillBtn) return;
      switchTab(pillBtn.dataset.tone === 'ai' ? 'ai' : 'filters');
      if (!pillBtn.dataset.target) {
        $('.zd-tab.active').focus({ preventScroll: true });
        return;
      }
      const field = $('.zd-' + pillBtn.dataset.target);
      if (field) {
        field.focus({ preventScroll: true });
        field.scrollIntoView({ block: 'nearest', behavior: 'instant' });
      }
    });

    // -------------------------------------------------------- 读写表单
    function setCheckedValues(cls, arr) {
      const set = new Set(arr || []);
      $$('.' + cls).forEach((el) => { el.checked = set.has(el.value); });
    }
    function getCheckedValues(cls) {
      return $$('.' + cls).filter((el) => el.checked).map((el) => el.value);
    }

    function renderProfiles(profiles, activeId) {
      const sel = $('.zd-profile-sel');
      sel.innerHTML = profiles.map((p) =>
        `<option value="${esc(p.id)}"${p.id === activeId ? ' selected' : ''}>${esc(p.name)}</option>`
      ).join('');
      sel.title = sel.selectedOptions[0]?.text || '切换筛选方案';
      $('.zd-prof-del').disabled = profiles.length <= 1;
    }

    function applySettings(s, urlSync) {
      const sp = new URLSearchParams(location.search);
      $('.zd-kw').value = (urlSync && sp.get('query')) || s.keyword || '';
      ensureCityOption((urlSync && sp.get('city')) || s.city || '101010100');
      $('.zd-active').value = String(s.maxActiveRank);
      $('.zd-active-quick').value = String(s.maxActiveRank);
      syncActiveTierVisual(s.maxActiveRank);
      $('.zd-unknown').checked = !!s.keepUnknown;

      const wm = s.workMode === 'apply' ? 'apply' : 'filter';
      const wmRadio = panel.querySelector(`input[name="zd_work_mode"][value="${wm}"]`);
      if (wmRadio) wmRadio.checked = true;
      updateModeUI(wm);

      const mm = ['fuzzy', 'exact', 'regex'].includes(s.matchMode) ? s.matchMode : 'fuzzy';
      const mmRadio = panel.querySelector(`input[name="zd_match_mode"][value="${mm}"]`);
      if (mmRadio) mmRadio.checked = true;

      $('.zd-inc').value = s.includeWords || '';
      $('.zd-exc').value = s.excludeWords || '';
      $('.zd-exc-com').value = s.excludeCompanies || '';
      $('.zd-jd-inc').value = s.jdIncludeWords || '';
      $('.zd-jd-exc').value = s.jdExcludeWords || '';
      updateMatchHint(mm);

      $('.zd-hunter').checked = !!s.excludeHunter;
      $('.zd-outsource').checked = !!s.useOutsourceList;
      $('.zd-jd-outsource').checked = !!s.scanJdOutsource;
      $('.zd-contacted').checked = !!s.excludeContacted;
      $('.zd-dedupe').checked = !!s.dedupeCompany;

      $('.zd-sal-min').value = s.minSalaryK || '';
      $('.zd-sal-max').value = s.maxSalaryK || '';
      setCheckedValues('zd-deg', s.degrees);
      setCheckedValues('zd-scale', s.scales);
      setCheckedValues('zd-exp', s.experiences);

      $('.zd-max').value = s.maxJobs;
      $('.zd-dmin').value = s.delayMin;
      $('.zd-dmax').value = s.delayMax;
      $('.zd-batch-size').value = s.batchSize ?? 15;
      $('.zd-batch-sec').value = s.batchCooldownSec ?? 15;
      $('.zd-hide').checked = !!s.hideUnmatched;
      $('.zd-more').checked = !!s.autoLoadMore;
      $('.zd-html-fb').checked = !!s.allowHtmlFallback;

      $('.zd-greet-mode').value = s.greetingMode || 'default';
      $('.zd-daily-limit').value = s.dailyApplyLimit;
      $('.zd-amin').value = s.applyDelayMin;
      $('.zd-amax').value = s.applyDelayMax;
      $('.zd-fallback-greet').value = s.fallbackGreeting || '';

      $('.zd-ai-preset').value = s.aiPreset || 'deepseek';
      $('.zd-ai-url').value = s.aiBaseUrl || '';
      $('.zd-ai-key').value = s.aiApiKey || '';
      $('.zd-ai-model').value = s.aiModel || '';
      $('.zd-ai-match').checked = !!s.aiMatchEnabled;
      const scoreVal = s.aiMatchMinScore ?? 70;
      $('.zd-ai-score').value = scoreVal;
      $('.zd-ai-score-range').value = String(scoreVal);
      $('.zd-ai-greet').checked = !!s.aiGreetingEnabled;
      $('.zd-resume').value = s.resumeText || '';
      $('.zd-p-greet').value = s.aiGreetingPrompt || DEFAULT_GREETING_PROMPT;
      $('.zd-p-match').value = s.aiMatchPrompt || DEFAULT_MATCH_PROMPT;
      $('.zd-ai-reply').checked = !!s.aiReplyEnabled;
      const replyStyle = REPLY_STYLES.some((x) => x.value === s.aiReplyStyle) ? s.aiReplyStyle : 'warm';
      const replyRadio = panel.querySelector(`input[name="zd_reply_style"][value="${replyStyle}"]`);
      if (replyRadio) replyRadio.checked = true;
      $('.zd-ai-reply-extra').value = s.aiReplyExtraPrompt || '';
      $('.zd-ai-reply-prompt').value = s.aiReplyPrompt || DEFAULT_REPLY_PROMPT;

      refreshFieldMeta();
    }

    function readSettings(base) {
      const num = (sel, def, min) => {
        const el = $(sel);
        const v = Number(el.value);
        if (!Number.isFinite(v) || el.value === '') return def;
        return min != null ? Math.max(min, v) : v;
      };
      const wmEl = panel.querySelector('input[name="zd_work_mode"]:checked');
      const mmEl = panel.querySelector('input[name="zd_match_mode"]:checked');
      const dmin = num('.zd-dmin', DEFAULT_PROFILE_SETTINGS.delayMin, 300);
      const dmax = Math.max(dmin, num('.zd-dmax', DEFAULT_PROFILE_SETTINGS.delayMax, 300));
      const amin = num('.zd-amin', DEFAULT_PROFILE_SETTINGS.applyDelayMin, 1000);
      const amax = Math.max(amin, num('.zd-amax', DEFAULT_PROFILE_SETTINGS.applyDelayMax, 1000));
      const next = {
        ...(base || DEFAULT_PROFILE_SETTINGS),
        keyword: $('.zd-kw').value.trim(),
        city: $('.zd-city').value || '101010100',
        maxActiveRank: Number($('.zd-active').value),
        keepUnknown: $('.zd-unknown').checked,
        workMode: wmEl ? wmEl.value : 'filter',
        matchMode: mmEl ? mmEl.value : 'fuzzy',
        includeWords: $('.zd-inc').value,
        excludeWords: $('.zd-exc').value,
        excludeCompanies: $('.zd-exc-com').value,
        jdIncludeWords: $('.zd-jd-inc').value,
        jdExcludeWords: $('.zd-jd-exc').value,
        excludeHunter: $('.zd-hunter').checked,
        useOutsourceList: $('.zd-outsource').checked,
        scanJdOutsource: $('.zd-jd-outsource').checked,
        excludeContacted: $('.zd-contacted').checked,
        dedupeCompany: $('.zd-dedupe').checked,
        minSalaryK: num('.zd-sal-min', 0, 0),
        maxSalaryK: num('.zd-sal-max', 0, 0),
        degrees: getCheckedValues('zd-deg'),
        scales: getCheckedValues('zd-scale'),
        experiences: getCheckedValues('zd-exp'),
        maxJobs: num('.zd-max', DEFAULT_PROFILE_SETTINGS.maxJobs, 1),
        delayMin: dmin,
        delayMax: dmax,
        batchSize: num('.zd-batch-size', DEFAULT_PROFILE_SETTINGS.batchSize, 0),
        batchCooldownSec: num('.zd-batch-sec', DEFAULT_PROFILE_SETTINGS.batchCooldownSec, 0),
        hideUnmatched: $('.zd-hide').checked,
        autoLoadMore: $('.zd-more').checked,
        allowHtmlFallback: $('.zd-html-fb').checked,
        greetingMode: $('.zd-greet-mode').value,
        dailyApplyLimit: num('.zd-daily-limit', DEFAULT_PROFILE_SETTINGS.dailyApplyLimit, 1),
        applyDelayMin: amin,
        applyDelayMax: amax,
        fallbackGreeting: $('.zd-fallback-greet').value,
        aiPreset: $('.zd-ai-preset').value,
        aiBaseUrl: $('.zd-ai-url').value.trim(),
        aiApiKey: $('.zd-ai-key').value.trim(),
        aiModel: $('.zd-ai-model').value.trim(),
        aiMatchEnabled: $('.zd-ai-match').checked,
        aiMatchMinScore: Math.min(100, num('.zd-ai-score', 70, 0)),
        aiGreetingEnabled: $('.zd-ai-greet').checked,
        resumeText: $('.zd-resume').value,
        aiGreetingPrompt: $('.zd-p-greet').value || DEFAULT_GREETING_PROMPT,
        aiMatchPrompt: $('.zd-p-match').value || DEFAULT_MATCH_PROMPT,
        aiReplyEnabled: $('.zd-ai-reply').checked,
        aiReplyStyle: panel.querySelector('input[name="zd_reply_style"]:checked')?.value || 'warm',
        aiReplyExtraPrompt: $('.zd-ai-reply-extra').value,
        aiReplyPrompt: $('.zd-ai-reply-prompt').value || DEFAULT_REPLY_PROMPT
      };
      updateMatchHint(next.matchMode);
      updateModeUI(next.workMode);
      syncActiveTierVisual(next.maxActiveRank);
      refreshFieldMeta();
      return next;
    }

    panel.addEventListener('change', (e) => {
      if (e.target.classList.contains('zd-profile-sel')) {
        callbacks.onProfileSwitch(e.target.value);
        return;
      }
      if (e.target.closest('dialog, .zd-res-toolbar')) return;
      if (e.target.matches('.zd-ai-score-range, .zd-rules-file')) return;
      if (e.target.type === 'number') {
        const el = e.target;
        if (el.value !== '') {
          const min = Number(el.min || 0);
          el.value = Math.max(min, Math.min(Number(el.max || Infinity), Math.round(el.valueAsNumber)));
        }
        // 把实际使用的间隔显示出来，不在输入过程中改动数值和光标。
        for (const [low, high] of [['.zd-dmin', '.zd-dmax'], ['.zd-amin', '.zd-amax']]) {
          if (el.matches(low + ',' + high) && $(high).valueAsNumber < $(low).valueAsNumber) {
            $(high).value = $(low).value;
          }
        }
      }
      callbacks.onSettingsChange(e.target);
    });

    // -------------------------------------------------------- 按钮事件
    const profileDialog = $('.zd-profile-dialog');
    const profileName = $('.zd-prof-name');
    const submitProfile = $('.zd-prof-submit');
    const profileActions = {
      add: ['新建方案', '创建方案', callbacks.onProfileAdd],
      ren: ['重命名方案', '保存名称', callbacks.onProfileRename],
      del: ['删除方案', '确认删除', callbacks.onProfileDelete]
    };
    Object.entries(profileActions).forEach(([key, [title, action, submit]]) => {
      $('.zd-prof-' + key).onclick = () => {
        const select = $('.zd-profile-sel');
        const originalId = select.value;
        const name = select.selectedOptions[0].text;
        const deleting = key === 'del';
        $('#zdtd-profile-title').textContent = title;
        $('.zd-prof-note').textContent = deleting
          ? `确定删除「${name}」和它的筛选设置吗？此操作无法撤销。`
          : key === 'add' ? `从「${name}」复制当前配置，新方案可独立修改。` : '请输入新的方案名称。';
        profileName.hidden = deleting;
        profileName.disabled = deleting;
        profileName.value = key === 'add' ? `方案 ${select.options.length + 1}` : name;
        submitProfile.textContent = action;
        submitProfile.disabled = false;
        submitProfile.classList.toggle('is-delete', deleting);
        profileDialog.showModal();
        if (deleting) $('.zd-prof-cancel').focus();
        else profileName.select();
        $('.zd-profile-form').onsubmit = (e) => {
          e.preventDefault();
          if (!deleting && !profileName.value.trim()) return;
          profileDialog.close();
          if (originalId !== select.value) {
            showToast('当前方案已切换，请重新操作', { tone: 'warn' });
            return;
          }
          submit(profileName.value.trim());
        };
      };
    });
    profileName.oninput = () => { submitProfile.disabled = !profileName.value.trim(); };
    profileName.onkeydown = (e) => {
      if (e.key === 'Enter' && (editingWithIME(e) || e.repeat)) e.preventDefault();
    };
    $('.zd-prof-cancel').onclick = () => profileDialog.close();

    $('.zd-search').onclick = () => callbacks.onSearch();
    const keyword = $('.zd-kw');
    $('.zd-kw-clear').onclick = () => clearInput(keyword);
    keyword.addEventListener('keydown', (e) => {
      if (editingWithIME(e) || e.repeat) return;
      if (e.key === 'Escape') clearInput(keyword);
      if (e.key === 'Enter') {
        e.preventDefault();
        $('.zd-search').click();
      }
    });
    $('.zd-start').onclick = () => callbacks.onStartStop();
    $('.zd-export').onclick = () => callbacks.onExport();
    $('.zd-ai-test').onclick = () => callbacks.onAiTest();
    $('.zd-clear-logs').onclick = () => callbacks.onClearLogs();
    $('.zd-clear-cache').onclick = () => callbacks.onClearCache();
    $('.zd-clear-applied').onclick = () => callbacks.onClearApplied();
    $('.zd-clear-applied-2').onclick = () => callbacks.onClearApplied();
    $('.zd-reset-daily').onclick = () => callbacks.onResetDaily && callbacks.onResetDaily();
    $('.zd-reset-daily-2').onclick = () => callbacks.onResetDaily && callbacks.onResetDaily();

    $('.zd-results').addEventListener('click', (e) => {
      const btn = e.target.closest('button[data-act]');
      if (!btn || btn.disabled) return;
      e.preventDefault();
      e.stopPropagation();
      const id = btn.dataset.id;
      if (btn.dataset.act === 'greet') callbacks.onJobGreeting(id);
      if (btn.dataset.act === 'apply') callbacks.onJobApply(id);
      if (btn.dataset.act === 'block') callbacks.onJobBlock && callbacks.onJobBlock(id);
    });

    // -------------------------------------------------------- AI 招呼语抽屉（Esc / 遮罩关闭 + 字数统计）
    let drawerJobId = null;
    const drawer = $('.zd-drawer');
    const drawerTa = $('.zd-drawer-text');
    const drawerCnt = $('.zd-drawer-cnt');

    function updateDrawerCharCount() {
      if (!drawerCnt || !drawerTa) return;
      if (drawerTa.disabled) {
        drawerCnt.textContent = '生成中…';
        return;
      }
      const n = (drawerTa.value || '').trim().length;
      drawerCnt.textContent = `${n} 字 · 建议 60~120 字`;
    }
    drawerTa.addEventListener('input', updateDrawerCharCount);

    drawer.addEventListener('close', () => { drawerJobId = null; });
    $('.zd-drawer-close').onclick = () => drawer.close();
    drawer.addEventListener('click', (e) => {
      if (e.target === drawer) drawer.close();
    });
    $('.zd-drawer-regen').onclick = () => { if (drawerJobId) callbacks.onJobGreeting(drawerJobId, true); };
    $('.zd-drawer-copy').onclick = async () => {
      const txt = drawerTa.value;
      const lbl = $('.zd-drawer-copy span');
      try { await navigator.clipboard.writeText(txt); }
      catch (e) { drawerTa.select(); document.execCommand('copy'); }
      if (lbl) lbl.textContent = '已复制';
      showToast('已复制招呼语到剪贴板', { tone: 'ok', duration: 2200 });
      setTimeout(() => { if (lbl) lbl.textContent = '复制内容'; }, 1500);
    };
    $('.zd-drawer-chat').onclick = () => {
      if (drawerJobId) callbacks.onSendDrawerGreeting(drawerJobId, drawerTa.value);
    };

    // -------------------------------------------------------- 视图更新 API
    function renderStats({ total, pass, fail, processed, appliedToday, dailyLimit, appliedTotal, checked, maxJobs, running, completed, rulePills }) {
      $('.zd-st-total').textContent = String(total);
      $('.zd-st-pass').textContent = String(pass);
      $('.zd-st-fail').textContent = String(fail);
      const daily = $('.zd-st-applied');
      if (daily.textContent !== `${appliedToday}/${dailyLimit}` || !daily.children.length) {
        const limit = document.createElement('span');
        limit.textContent = '/' + dailyLimit;
        daily.replaceChildren(String(appliedToday), limit);
      }
      if ($('.zd-ai-today-cnt')) $('.zd-ai-today-cnt').textContent = String(appliedToday);
      if ($('.zd-applied-total')) $('.zd-applied-total').textContent = String(appliedTotal ?? 0);
      pill.querySelector('.zd-pill-cnt').textContent = String(pass);
      const pa = pill.querySelector('.zd-pill-applied');
      if (pa) pa.textContent = `${appliedToday}/${dailyLimit}`;

      // 通过率微徽章
      const rateEl = $('.zd-pass-rate');
      const evalTotal = pass + fail;
      if (rateEl) {
        if (evalTotal > 0) {
          rateEl.textContent = `${Math.round((pass / evalTotal) * 100)}%`;
          rateEl.style.display = 'inline-block';
        } else {
          rateEl.style.display = 'none';
        }
      }

      // 进度按已经处理的职位计算
      let pct = 0;
      if (completed) {
        pct = 100;
      } else if (total > 0) {
        const denom = Math.max(1, Math.min(maxJobs || total, total));
        const cur = Math.max(processed || 0, checked || 0);
        pct = Math.min(100, Math.round((cur / denom) * 100));
      } else if (maxJobs > 0 && checked > 0) {
        pct = Math.min(100, Math.round((checked / maxJobs) * 100));
      }
      const fill = $('.zd-progress-fill');
      fill.style.width = pct + '%';
      $('.zd-percent').textContent = pct + '%';
      fill.parentElement.setAttribute('aria-valuenow', String(pct));

      // 生效规则紧凑摘要条
      const pillsBox = $('.zd-rule-pills');
      if (pillsBox && Array.isArray(rulePills)) {
        const shown = rulePills.slice(0, 4);
        const more = rulePills.length - shown.length;
        const html = shown.map((p) =>
          `<button type="button" class="zd-rpill tone-${esc(p.tone || 'neutral')}" data-tone="${esc(p.tone || 'neutral')}" data-target="${esc(p.target)}" title="修改规则 · ${esc(p.label)}">${esc(p.label)}</button>`
        ).join('') + (more > 0 ? `<button type="button" class="zd-rpill zd-more-rules" title="${esc(rulePills.slice(shown.length).map((p) => p.label).join('、'))}" aria-label="查看其他 ${more} 项规则">+${more}</button>` : '');
        if (pillsBox.dataset.sig !== html) {
          pillsBox.dataset.sig = html;
          pillsBox.innerHTML = html;
        }
      }
    }

    function setStatus(text, warn) {
      const el = $('.zd-status');
      el.textContent = text;
      el.title = text;
      el.classList.toggle('zd-warn', !!warn);
    }

    function setAiTestMsg(text, ok) {
      const el = $('.zd-ai-test-msg');
      el.textContent = text;
      el.className = 'zd-ai-test-msg ' + (ok === true ? 'ok' : ok === false ? 'err' : '');
      aiConnectedOk = ok === true;
      updateAiStatePill();
    }

    function setAiTestBusy(busy) {
      const btn = $('.zd-ai-test');
      if (!btn) return;
      btn.disabled = !!busy;
      btn.textContent = busy ? '测试中…' : '测试连接';
    }

    function renderRunButton(running, workMode) {
      const b = $('.zd-start');
      const pb = pill.querySelector('.zd-pill-run');
      b.title = running ? '停止当前任务' : '在当前职位列表运行';
      $('.zd-search').disabled = !!running;
      if (running) {
        b.innerHTML = `${icon('stop', 16)}<span>停止</span>`;
        b.classList.add('zd-danger');
        if (pb) {
          pb.innerHTML = `${icon('stop', 12)}<span>停止</span>`;
          pb.classList.add('is-running');
        }
      } else {
        const lbl = workMode === 'apply' ? '开始筛选并投递' : '开始筛选';
        b.innerHTML = `${icon('play', 16)}<span>${lbl}</span>`;
        b.classList.remove('zd-danger');
        if (pb) {
          pb.innerHTML = `${icon('play', 12)}<span>${workMode === 'apply' ? '筛选投递' : '开始筛选'}</span>`;
          pb.classList.remove('is-running');
        }
      }
      pill.classList.toggle('zd-running', !!running);
      panel.classList.toggle('zd-is-running', !!running);
    }

    function attachAvatarErrorHandlers(root) {
      root.querySelectorAll('.zd-co-logo img, .zd-hr-av img').forEach((img) => {
        img.addEventListener('error', () => {
          const box = img.parentElement;
          if (box) box.classList.add('zd-no-img');
          img.remove();
        });
      });
    }

    const renderedCards = new Map();
    const sending = new Set();

    function jobCardSig(j) {
      return `${j.activeText || ''}|${j.activeRank ?? ''}|${j.aiScore ?? ''}|${j.aiReason || ''}|${j.applied ? 1 : 0}|${(j.jd || '').length}`;
    }

    function jobInfoSig(j) {
      // 原生列表会先显示初始卡片，随后补全职位、公司和招聘人信息。
      return JSON.stringify([j.name, j.salary, j.company, j.brandLogo, j.bossName, j.bossTitle,
        j.bossAvatar, j.city, j.exp, j.degree, j.scale, j.lid, j.securityId]);
    }

    function jobCardBadgesHtml(j) {
      const rankCls = j.activeRank > 10 ? 'x' : j.activeRank;
      const aiBadge = j.aiScore != null
        ? `<span class="zd-ai-pill" title="${esc(j.aiReason || '')}">AI ${j.aiScore}分</span>` : '';
      const appliedBadge = j.applied
        ? `<span class="zd-applied-pill">已投递</span>` : '';
      return `<span class="zd-tag r${rankCls}"><i class="zd-dot"></i>${esc(j.activeText || '未知')}</span>${aiBadge}${appliedBadge}`;
    }

    function buildJobCard(j, jobUrlFn) {
      const kickerText = [j.degree, j.exp, j.scale].filter(Boolean).join(' · ') || (j.city || '招聘中');
      const chipTags = [j.exp, j.degree, j.scale].filter(Boolean)
        .map((t) => `<span class="zd-deck-tag">${esc(t)}</span>`).join('');
      const el = document.createElement('div');
      el.className = 'zd-item';
      el.dataset.jobId = j.id;
      el.innerHTML = `
        <div class="zd-deck-kicker" title="${esc(kickerText)}">${esc(kickerText)}</div>
        <a class="zd-name" href="${esc(jobUrlFn(j))}" target="_blank" rel="noopener" title="${esc(j.name)}">${esc(j.name)}</a>
        <div class="zd-sal2">${esc(j.salary)}</div>

        <div class="zd-deck-tags">
          <div class="zd-hr-badges">${jobCardBadgesHtml(j)}</div>
          ${chipTags}
        </div>

        <div class="zd-deck-mid">
          <div class="zd-deck-jd${j.jd ? '' : ' is-empty'}">${esc((j.jd || '').trim() || '暂无职位 JD 详情（点击「详情」查看完整描述）')}</div>
          <div class="zd-hr-left">
            ${hrAvatarHtml(j)}
            <span class="zd-hr-name" title="${esc(j.bossName || '招聘负责人')}${j.bossTitle ? ' · ' + esc(j.bossTitle) : ''}">${esc(j.bossName || '招聘负责人')}${j.bossTitle ? ' · ' + esc(j.bossTitle) : ''}</span>
          </div>
          <div class="zd-ai-reason" style="${j.aiReason ? '' : 'display:none'}">${icon('sparkles', 11)}<span class="zd-ai-reason-txt">${esc(j.aiReason || '')}</span></div>
        </div>

        <div class="zd-deck-foot">
          ${logoHtml(j)}
          <div class="zd-deck-co">
            <div class="zd-co-name" title="${esc(j.company)}">${esc(j.company)}</div>
            <div class="zd-deck-city" title="${esc(j.city || '')}">${esc(j.city || '城市不限')}</div>
          </div>
        </div>

        <div class="zd-item-ops">
          <a class="zd-mini-link" href="${esc(jobUrlFn(j))}" target="_blank" rel="noopener" title="查看详情">${icon('external', 11)}<span>详情</span></a>
          <button type="button" class="zd-mini-btn" data-act="greet" data-id="${esc(j.id)}" title="生成 AI 招呼语">${icon('sparkles', 11)}<span>招呼语</span></button>
          <button type="button" class="zd-mini-btn zd-mini-block" data-act="block" data-id="${esc(j.id)}" title="拉黑该公司（加入公司名黑名单，后续不再展示，可撤销）">${icon('ban', 11)}<span>拉黑</span></button>
          <button type="button" class="zd-mini-btn zd-mini-apply" data-act="apply" data-id="${esc(j.id)}"${j.applied ? ' disabled' : ''}>${icon('send', 11)}<span class="zd-apply-lbl">${j.applied ? '已聊' : '打招呼'}</span></button>
        </div>`;
      attachAvatarErrorHandlers(el);
      return el;
    }

    function patchJobCard(el, j) {
      const badges = el.querySelector('.zd-hr-badges');
      if (badges) badges.innerHTML = jobCardBadgesHtml(j);
      const reasonEl = el.querySelector('.zd-ai-reason');
      if (reasonEl) {
        reasonEl.style.display = j.aiReason ? '' : 'none';
        const rtxt = reasonEl.querySelector('.zd-ai-reason-txt');
        if (rtxt) rtxt.textContent = j.aiReason || '';
      }
      const jdEl = el.querySelector('.zd-deck-jd');
      if (jdEl) {
        const txt = (j.jd || '').trim();
        jdEl.classList.toggle('is-empty', !txt);
        jdEl.textContent = txt || '暂无职位 JD 详情（点击「详情」查看完整描述）';
      }
      const applyBtn = el.querySelector('.zd-mini-apply');
      if (applyBtn && !applyBtn.classList.contains('is-busy')) {
        applyBtn.disabled = !!j.applied;
        const lbl = applyBtn.querySelector('.zd-apply-lbl');
        if (lbl) lbl.textContent = j.applied ? '已打招呼' : '打招呼';
      }
    }

    function setCardApplying(jobId, busy) {
      if (busy) sending.add(jobId);
      else sending.delete(jobId);
      const entry = renderedCards.get(jobId);
      if (!entry) return;
      const btn = entry.el.querySelector('.zd-mini-apply');
      if (!btn) return;
      btn.classList.toggle('is-busy', !!busy);
      btn.disabled = busy || entry.applied;
      const lbl = btn.querySelector('.zd-apply-lbl');
      if (lbl) lbl.textContent = busy ? '发送中…' : entry.applied ? '已打招呼' : '打招呼';
    }

    function renderResults(passedList, jobUrlFn, meta = {}) {
      const totalPassed = meta.totalPassed != null ? meta.totalPassed : passedList.length;
      $('.zd-res-cnt').textContent = meta.filtered ? `${passedList.length}/${totalPassed}` : String(totalPassed);
      const toolbar = $('.zd-res-toolbar');
      if (toolbar) toolbar.style.display = totalPassed > 0 ? 'flex' : 'none';
      const box = $('.zd-results');
      if (!passedList.length) {
        renderedCards.clear();
        const isFilteredEmpty = totalPassed > 0 && meta.filtered;
        const emptyKind = isFilteredEmpty ? 'filtered' : 'none';
        const existing = box.querySelector('.zd-empty-card');
        if (!existing || existing.dataset.emptyKind !== emptyKind || (isFilteredEmpty && existing.dataset.total !== String(totalPassed))) {
          box.innerHTML = isFilteredEmpty
            ? `<div class="zd-empty-card zd-empty-compact" data-empty-kind="filtered" data-total="${totalPassed}">
                <div class="zd-empty-info">
                  <div class="zd-empty-title">当前条件下没有匹配职位</div>
                  <div class="zd-empty-desc">已有 ${totalPassed} 个职位通过筛选。</div>
                  <button type="button" class="zd-btn zd-reset-view">查看全部职位</button>
                </div>
              </div>`
            : `<div class="zd-empty-card" data-empty-kind="none">
                <img class="zd-empty-img" src="${esc(emptySrc)}" alt="" />
                <div class="zd-empty-info">
                  <div class="zd-empty-title">暂无符合条件的职位</div>
                  <div class="zd-empty-desc">点击「开始筛选」检查当前页职位。也可以输入新的职位名称，重新搜索并筛选。</div>
                </div>
              </div>`;
          const reset = box.querySelector('.zd-reset-view');
          if (reset) reset.onclick = () => {
            resSearch.value = lastQuery = '';
            resSearchClr.style.display = 'none';
            $('.zd-res-unapplied').checked = false;
            callbacks.onResultViewChange?.({ query: '', onlyUnapplied: false });
            resSearch.focus({ preventScroll: true });
          };
          const ei = box.querySelector('.zd-empty-img');
          if (ei) ei.addEventListener('error', () => { ei.style.display = 'none'; });
        }
        return;
      }

      let grid = box.querySelector(':scope > .zd-job-grid');
      if (!grid) {
        box.innerHTML = '';
        grid = document.createElement('div');
        grid.className = 'zd-job-grid';
        box.appendChild(grid);
        renderedCards.clear();
      }
      grid.classList.toggle('is-list', cardViewMode === 'list');
      const nextIds = new Set(passedList.map((j) => j.id));
      for (const [id, entry] of renderedCards.entries()) {
        if (!nextIds.has(id)) {
          entry.el.remove();
          renderedCards.delete(id);
        }
      }

      for (let i = 0; i < passedList.length; i++) {
        const j = passedList[i];
        const sig = jobCardSig(j);
        const info = jobInfoSig(j);
        let entry = renderedCards.get(j.id);
        if (!entry || entry.info !== info) {
          const el = buildJobCard(j, jobUrlFn);
          el.style.setProperty('--zd-stagger', `${Math.min(i * 32, 224)}ms`);
          if (entry) entry.el.replaceWith(el);
          entry = { el, sig, info, applied: !!j.applied };
          renderedCards.set(j.id, entry);
          if (sending.has(j.id)) setCardApplying(j.id, true);
        } else if (entry.sig !== sig) {
          patchJobCard(entry.el, j);
          entry.sig = sig;
          entry.applied = !!j.applied;
        }
        if (grid.children[i] !== entry.el) {
          grid.insertBefore(entry.el, grid.children[i] || null);
        }
      }
    }

    let lastBreakdown = '';
    function renderBreakdown(counts) {
      const box = $('.zd-breakdown');
      const entries = Object.entries(counts || {}).sort((a, b) => b[1] - a[1]);
      const signature = JSON.stringify(entries);
      if (signature === lastBreakdown) return;
      lastBreakdown = signature;
      const total = entries.reduce((s, [, n]) => s + n, 0);
      if (!total) {
        box.innerHTML = '<div class="zd-empty-txt">暂无筛除统计</div>';
        return;
      }
      box.innerHTML = entries.map(([cat, n]) => {
        const pct = Math.round((n / total) * 100);
        const tone = breakdownTone(cat);
        return `
          <div class="zd-bar-row ${tone}">
            <span class="zd-bar-lbl" title="${esc(cat)}">${esc(cat)}</span>
            <div class="zd-bar-track"><div class="zd-bar-fill" style="width:${pct}%"></div></div>
            <span class="zd-bar-val">${n} (${pct}%)</span>
          </div>`;
      }).join('');
    }

    let previousLogs = [];
    function renderLogs(logs) {
      // 更新每个过滤标签的计数角标
      const counts = { all: logs.length, pass: 0, fail: 0, apply: 0, ai: 0, warn: 0 };
      for (const l of logs) {
        if (Object.prototype.hasOwnProperty.call(counts, l.level)) counts[l.level]++;
      }
      $$('.zd-lf').forEach((btn) => {
        const n = counts[btn.dataset.lf] || 0;
        const badge = btn.querySelector('.zd-lf-n');
        if (badge) badge.textContent = n > 0 ? String(n) : '';
      });

      const box = $('.zd-logs');
      const list = (logFilter === 'all' ? logs : logs.filter((l) => l.level === logFilter)).slice(0, 150);
      const row = (l) => `
        <div class="zd-log-row lv-${esc(l.level)}">
          <span class="zd-log-t">${esc(l.time)}</span>
          <span class="zd-log-tag">${esc(l.tag)}</span>
          <span class="zd-log-msg">${esc(l.msg)}</span>
        </div>`;
      // 日志从头部追加。保留已有行并稳定锚定阅读位置，避免历史日志跳动。
      if (list.length && previousLogs.length && list[1] === previousLogs[0]) {
        const prevTop = box.scrollTop;
        const prevHeight = box.scrollHeight;
        box.insertAdjacentHTML('afterbegin', row(list[0]));
        const addedHeight = box.scrollHeight - prevHeight;
        if (prevTop > 0 && addedHeight > 0 && box.scrollTop === prevTop) {
          box.scrollTop = prevTop + addedHeight;
        }
        if (box.childElementCount > list.length) box.lastElementChild.remove();
      } else if (!list.length || list[0] !== previousLogs[0] || list.length !== previousLogs.length) {
        box.innerHTML = list.length ? list.map(row).join('') : '<div class="zd-empty-txt">暂无相关日志</div>';
        box.scrollTop = 0;
      }
      previousLogs = list;
    }

    function openGreetingDrawer(job, text, loading) {
      drawerJobId = job.id;
      if (!drawer.open) drawer.showModal();
      $('.zd-drawer-title').textContent = `AI 招呼语 · ${job.name || ''} (${job.company || ''})`;
      drawerTa.value = loading ? '正在结合简历与 JD 生成个性化招呼语…' : (text || '');
      drawerTa.disabled = !!loading;
      $('.zd-drawer-regen').disabled = !!loading;
      $('.zd-drawer-chat').disabled = !!loading;
      updateDrawerCharCount();
      $('.zd-drawer-copy').disabled = !!loading;
      if (!loading) drawerTa.focus({ preventScroll: true });
    }

    function isDrawerOpenFor(jobId) {
      return drawer.open && drawerJobId === jobId;
    }

    function setAccountLabel(name) {
      const el = $('.zd-acc-badge');
      if (el) {
        if (name) {
          el.textContent = `账号 ${name} · `;
          el.style.display = 'inline';
        } else {
          el.textContent = '';
          el.style.display = 'none';
        }
      }
      const hdr = $('.zd-head-acc');
      const hdrName = $('.zd-head-acc-name');
      if (hdr && hdrName) {
        if (name) {
          hdrName.textContent = name;
          hdr.style.display = 'inline-flex';
        } else {
          hdrName.textContent = '';
          hdr.style.display = 'none';
        }
      }
    }

    function setRulesMsg(msg, isOk) {
      const el = $('.zd-rules-msg');
      if (!el) return;
      el.textContent = msg || '';
      el.className = 'zd-rules-msg' + (isOk === true ? ' ok' : (isOk === false ? ' err' : ''));
    }

    function setUpdateChecking(checking) {
      const btn = $('.zd-check-update');
      const txt = $('.zd-check-update-txt');
      if (!btn || !txt) return;
      btn.disabled = !!checking;
      if (checking) txt.textContent = '检查中…';
    }

    function renderUpdateInfo(info) {
      const verBtn = $('.zd-check-update');
      const txt = $('.zd-check-update-txt');
      const bar = $('.zd-update-bar');
      if (verBtn) verBtn.disabled = false;
      if (!info || !info.ok) {
        if (verBtn) verBtn.classList.remove('has-update');
        if (txt) txt.textContent = `v${extVersion}`;
        return;
      }
      latestUpdateVer = info.remoteVersion || '';
      if (info.hasUpdate) {
        verBtn.classList.add('has-update');
        if (txt) txt.textContent = `发现 v${info.remoteVersion}`;
        verBtn.title = `发现新版本 v${info.remoteVersion}，点击重新检查`;
        if (!info.ignored) {
          const noteTip = info.notes ? ` · ${info.notes.split('\n')[0].slice(0, 48)}` : '（双击目录内 update.bat 一键更新后刷新插件）';
          $('.zd-upd-text').textContent = `v${info.remoteVersion} 已发布（当前 v${info.currentVersion}）${noteTip}`;
          $('.zd-upd-zip').href = info.zipUrl || 'https://github.com/GSCSD1/boss-activity-helper/archive/refs/heads/main.zip';
          $('.zd-upd-repo').href = info.releaseUrl || 'https://github.com/GSCSD1/boss-activity-helper';
          bar.style.display = 'flex';
        } else {
          bar.style.display = 'none';
        }
      } else {
        verBtn.classList.remove('has-update');
        if (txt) txt.textContent = `v${extVersion}`;
        verBtn.title = `当前已是最新 v${info.currentVersion || extVersion}，点击重新检查`;
        bar.style.display = 'none';
      }
    }

    // 防风控与安全投递弹窗
    const safetyDialog = $('.zd-safety-dialog');
    let safetyCountdownTimer = 0;
    let lastSafetyState = { level: 'ok', lockUntil: 0, reason: '', appliedToday: 0, dailyLimit: 50, applyDelayMin: 6000, applyDelayMax: 14000 };

    function formatLockLeft(lockUntil) {
      const leftSec = Math.max(0, Math.ceil((lockUntil - Date.now()) / 1000));
      if (!leftSec) return '';
      const h = Math.floor(leftSec / 3600);
      const m = Math.floor((leftSec % 3600) / 60);
      const s = leftSec % 60;
      const dt = new Date(lockUntil);
      const hm = `${String(dt.getHours()).padStart(2, '0')}:${String(dt.getMinutes()).padStart(2, '0')}`;
      return `${hm} 解封（剩余 ${h ? h + '小时' : ''}${m}分${s}秒）`;
    }

    function renderSafetyState(info) {
      if (info && typeof info === 'object') lastSafetyState = { ...lastSafetyState, ...info };
      const st = lastSafetyState;
      const locked = st.lockUntil > Date.now();
      const highLoad = !locked && (st.appliedToday >= 60 || (st.applyDelayMin > 0 && st.applyDelayMin < 5000));
      const level = locked ? 'danger' : (st.level === 'danger' ? 'danger' : (highLoad || st.level === 'warn' ? 'warn' : 'ok'));

      const btn = $('.zd-safety-btn');
      if (btn) {
        btn.dataset.level = level;
        btn.title = locked
          ? `风控冷却保护中（${formatLockLeft(st.lockUntil)}），点击查看`
          : level === 'warn'
            ? '当前投递负荷较高或间隔偏短，点击查看防风控建议'
            : '防风控与安全投递指南';
      }
      const banner = $('.zd-safety-banner');
      if (banner) banner.dataset.level = level;
      const statusEl = $('.zd-safety-status');
      const detailEl = $('.zd-safety-detail');
      const lockOps = $('.zd-safety-lock-ops');
      if (locked) {
        if (statusEl) statusEl.textContent = `风控冷却锁定中 · ${formatLockLeft(st.lockUntil)}`;
        if (detailEl) detailEl.textContent = st.reason || '检测到 BOSS 访问受限或安全验证，为防止继续请求导致延长封禁，已暂停自动运行。请勿频繁刷新页面。';
        if (lockOps) lockOps.style.display = 'flex';
      } else if (level === 'warn') {
        const warns = [];
        if (st.appliedToday >= 60) warns.push(`今日已投 ${st.appliedToday} 次（已自动启用高负荷降速）`);
        if (st.applyDelayMin > 0 && st.applyDelayMin < 5000) warns.push(`投递间隔 ${Math.round(st.applyDelayMin / 1000)}s 偏短`);
        if (statusEl) statusEl.textContent = `风控提示 · ${warns.join('，') || '建议保持低频分批投递'}`;
        if (detailEl) detailEl.textContent = '建议点击下方「一键应用防封安全投递预设」，或稍作休息分时段继续。';
        if (lockOps) lockOps.style.display = 'none';
      } else {
        if (statusEl) statusEl.textContent = `当前状态良好 · 今日已投 ${st.appliedToday}/${st.dailyLimit || 50} · 拟人节律生效中`;
        if (detailEl) detailEl.textContent = `当前投递间隔 ${(st.applyDelayMin / 1000).toFixed(1)}~${(st.applyDelayMax / 1000).toFixed(1)}s，内置查后随机停顿、每 5~11 次随机深冷却 45~90 秒及异常自动熔断。`;
        if (lockOps) lockOps.style.display = 'none';
      }
    }

    function openSafetyDialog(info) {
      if (info) renderSafetyState(info);
      if (safetyDialog && !safetyDialog.open) safetyDialog.showModal();
      clearInterval(safetyCountdownTimer);
      if (lastSafetyState.lockUntil > Date.now()) {
        safetyCountdownTimer = setInterval(() => {
          renderSafetyState();
          if (lastSafetyState.lockUntil <= Date.now()) {
            clearInterval(safetyCountdownTimer);
            safetyCountdownTimer = 0;
          }
        }, 1000);
      }
    }

    function closeSafetyDialog() {
      const muteCb = $('.zd-safety-mute-cb');
      if (muteCb && muteCb.checked && callbacks.onMuteSafetyToday) {
        callbacks.onMuteSafetyToday(true);
      }
      safetyDialog?.close();
    }
    if (safetyDialog) {
      safetyDialog.addEventListener('close', () => {
        clearInterval(safetyCountdownTimer);
        safetyCountdownTimer = 0;
      });
      safetyDialog.addEventListener('click', (e) => {
        if (e.target === safetyDialog) closeSafetyDialog();
      });
    }
    $('.zd-safety-btn')?.addEventListener('click', () => openSafetyDialog());
    $('.zd-safety-close')?.addEventListener('click', closeSafetyDialog);
    $('.zd-safety-ok')?.addEventListener('click', closeSafetyDialog);
    $('.zd-safety-apply-preset')?.addEventListener('click', () => {
      callbacks.onApplySpeedPreset && callbacks.onApplySpeedPreset('safeApply');
      closeSafetyDialog();
    });
    $('.zd-safety-unlock')?.addEventListener('click', () => {
      callbacks.onClearRiskLock && callbacks.onClearRiskLock();
      renderSafetyState({ level: 'ok', lockUntil: 0, reason: '' });
      closeSafetyDialog();
    });

    return {
      panel, pill, $,
      ensureMounted() {
        mountPanelInFlow();
        headerDirty = true;
        scheduleStickySync();
      },
      setCollapsed, setResultsExpanded, switchTab, ensureCityOption,
      renderProfiles, applySettings, readSettings, refreshFieldMeta,
      renderStats, setStatus, setAiTestMsg, setAiTestBusy, setRulesMsg, setAccountLabel,
      renderRunButton, renderUpdateInfo, setUpdateChecking,
      renderResults, setCardApplying, renderBreakdown, renderLogs,
      openGreetingDrawer, isDrawerOpenFor, openSafetyDialog, renderSafetyState, showToast,
      destroy() {
        cancelAnimationFrame(stickyRaf);
        clearInterval(safetyCountdownTimer);
        sizeObserver.disconnect();
        headerObserver.disconnect();
        tabObserver.disconnect();
        document.removeEventListener('scroll', scheduleStickySync, true);
        window.removeEventListener('resize', scheduleStickySync);
        window.removeEventListener('resize', paintTabInk);
        if (drawer.open) drawer.close();
        if (profileDialog.open) profileDialog.close();
        if (safetyDialog && safetyDialog.open) safetyDialog.close();
        slot.remove();
        pill.remove();
        toastHost.remove();
      }
    };
  }

  global.ZDUI = { createPanelUI };
})(typeof window !== 'undefined' ? window : self);
