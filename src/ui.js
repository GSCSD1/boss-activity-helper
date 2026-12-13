// 现代横向卡片式工作台 UI 模块（零侧边栏 / 零 Emoji / 矢量图标与真实品牌头像素材）
(function (global) {
  const {
    ACTIVE_LEVELS, CITIES, DEGREES, SCALES, EXPERIENCES, OUTSOURCE_COMPANIES,
    AI_PRESETS, DEFAULT_GREETING_PROMPT, DEFAULT_MATCH_PROMPT, DEFAULT_PROFILE_SETTINGS,
    icon, extAlive, storageSet
  } = global.ZD;
  const { validatePatterns } = global.ZDFilters;

  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => (
    { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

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

  function createPanelUI(callbacks) {
    let activeTab = 'dashboard';
    let logFilter = 'all';

    const logoSrc = assetUrl('assets/icon-48.png');
    const emptySrc = assetUrl('assets/empty-jobs.png');
    const extVersion = (extAlive() && chrome.runtime.getManifest && chrome.runtime.getManifest().version) || '0.2.1';
    let latestUpdateVer = '';

    // 底部居中横向悬浮控制栏（收起状态或向下浏览页面时自动出现，绝不做侧边栏）
    const pill = document.createElement('div');
    pill.id = 'zdtd-pill';
    pill.setAttribute('role', 'group');
    pill.title = '点击回到工作台';
    pill.innerHTML = `
      <span class="zd-pill-brand">
        <img class="zd-pill-img" src="${esc(logoSrc)}" alt="" />
        <span class="zd-pill-txt">Boss 活跃度助手</span>
      </span>
      <span class="zd-pill-sep"></span>
      <span class="zd-pill-meta">
        <span class="zd-live-dot"></span>
        <span>通过 <strong class="zd-pill-cnt">0</strong></span>
        <span class="zd-pill-dot">·</span>
        <span>今日 <strong class="zd-pill-applied">0/50</strong></span>
      </span>
      <button type="button" class="zd-pill-run">${icon('play', 12)}<span>开始筛选</span></button>
      <span class="zd-pill-expand">${icon('maximize', 13)}<span class="zd-pill-exp-txt">展开工作台</span></span>
    `;
    const pillImg = pill.querySelector('.zd-pill-img');
    if (pillImg) pillImg.addEventListener('error', () => { pillImg.style.display = 'none'; });
    document.body.appendChild(pill);

    // 主横向卡片工作台
    const panel = document.createElement('div');
    panel.id = 'zdtd-panel';

    const cityOpts = CITIES.map(([n, c]) => `<option value="${c}">${n}</option>`).join('');
    const activeOpts = ACTIVE_LEVELS.map((l) =>
      `<option value="${l.rank}">${l.label}${l.rank ? ' 及以上' : '（仅在线）'}</option>`
    ).join('');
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
              <span class="zd-title">Boss 活跃度工作台</span>
              <span class="zd-ver">v${esc(extVersion)}</span>
              <button type="button" class="zd-check-update" title="检查 GitHub 最新版本">${icon('reset', 11)}<span class="zd-check-update-txt">检查更新</span></button>
            </div>
          </div>

          <div class="zd-tabs" role="tablist">
            <button type="button" class="zd-tab active" data-tab="dashboard">${icon('dashboard', 14)}<span>概览</span></button>
            <button type="button" class="zd-tab" data-tab="filters">${icon('sliders', 14)}<span>筛选规则</span></button>
            <button type="button" class="zd-tab" data-tab="ai">${icon('sparkles', 14)}<span>投递与 AI</span></button>
            <button type="button" class="zd-tab" data-tab="logs">${icon('terminal', 14)}<span>数据日志</span></button>
          </div>

          <div class="zd-head-right">
            <div class="zd-profile-bar">
              <span class="zd-prof-lbl">${icon('layers', 13)}<span>方案</span></span>
              <select class="zd-profile-sel" title="切换筛选配置方案"></select>
              <button type="button" class="zd-prof-btn zd-prof-add" title="新建方案">${icon('plus', 13)}</button>
              <button type="button" class="zd-prof-btn zd-prof-ren" title="重命名当前方案">${icon('edit', 13)}</button>
              <button type="button" class="zd-prof-btn zd-prof-del" title="删除当前方案">${icon('trash', 13)}</button>
            </div>
            <button type="button" class="zd-icon-btn zd-min" title="收起到底部控制栏">${icon('minimize', 15)}</button>
          </div>
        </div>
      </div>

      <div class="zd-body">
        <!-- TAB 1: 横向概览工作台 -->
        <div class="zd-pane active" data-pane="dashboard">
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

          <!-- 横向指令条卡片 -->
          <div class="zd-cmd-card">
            <div class="zd-cmd-search">
              <span class="zd-inp-ico">${icon('search', 15)}</span>
              <input class="zd-kw" placeholder="输入目标岗位，如：前端开发 / 产品经理" />
              <select class="zd-city" title="选择城市">${cityOpts}</select>
              <button type="button" class="zd-btn zd-ghost zd-search">搜索职位</button>
            </div>

            <div class="zd-cmd-divider"></div>

            <div class="zd-cmd-active">
              <span class="zd-qa-lbl">${icon('activity', 14)}<span>活跃度</span></span>
              <select class="zd-active-quick">${activeOpts}</select>
            </div>

            <div class="zd-mode-seg">
              <label class="zd-seg-opt"><input type="radio" name="zd_work_mode" value="filter" /><span>${icon('filter', 13)}仅筛选</span></label>
              <label class="zd-seg-opt"><input type="radio" name="zd_work_mode" value="apply" /><span>${icon('send', 13)}筛选并投递</span></label>
            </div>

            <div class="zd-cmd-actions">
              <button type="button" class="zd-btn zd-primary zd-start">${icon('play', 13)}<span>开始筛选</span></button>
              <button type="button" class="zd-btn zd-export" title="导出已通过职位 CSV">${icon('download', 14)}<span>导出</span></button>
            </div>
          </div>

          <div class="zd-apply-warn" style="display:none">
            ${icon('alert', 14)}<span>自动投递已开启：将向符合所有条件的岗位自动打招呼（受每日上限与随机间隔约束）。</span>
          </div>

          <!-- 横向 4 卡片指标行 + 进度条 -->
          <div class="zd-dash-metrics">
            <div class="zd-cards4">
              <div class="zd-stat-card">
                <div class="zd-stat-top"><span class="zd-stat-lbl">已采集职位</span><span class="zd-stat-ico">${icon('briefcase', 14)}</span></div>
                <div class="zd-stat-num zd-st-total">0</div>
              </div>
              <div class="zd-stat-card ok">
                <div class="zd-stat-top"><span class="zd-stat-lbl">通过筛选</span><span class="zd-stat-ico">${icon('check', 14)}</span></div>
                <div class="zd-stat-num zd-st-pass">0</div>
              </div>
              <div class="zd-stat-card muted">
                <div class="zd-stat-top"><span class="zd-stat-lbl">规则筛除</span><span class="zd-stat-ico">${icon('shield', 14)}</span></div>
                <div class="zd-stat-num zd-st-fail">0</div>
              </div>
              <div class="zd-stat-card accent">
                <div class="zd-stat-top"><span class="zd-stat-lbl">今日投递</span><span class="zd-stat-ico">${icon('send', 14)}</span></div>
                <div class="zd-stat-val-row">
                  <div class="zd-stat-num zd-st-applied">0/50</div>
                  <button type="button" class="zd-mini-reset zd-reset-daily" title="手动清零今日投递计数（保留已投岗位去重）">${icon('reset', 11)}<span>清零</span></button>
                </div>
              </div>
            </div>

            <div class="zd-progress-wrap">
              <div class="zd-progress-head">
                <span class="zd-status">就绪：设定条件后点击「开始筛选」，将逐一核验 HR 活跃度</span>
                <div class="zd-progress-right">
                  <span class="zd-res-badge">符合 <strong class="zd-res-cnt">0 个</strong></span>
                  <button type="button" class="zd-mini-reset zd-toggle-results" title="展开或收起插件结果卡片（默认直接复用下方 BOSS 原生列表）">展开卡片</button>
                </div>
              </div>
              <div class="zd-progress-bar"><div class="zd-progress-fill"></div></div>
            </div>
          </div>

          <!-- 可折叠横向多列职位卡片网格（默认收起，直接浏览下方 BOSS 原生列表与详情） -->
          <div class="zd-results-wrap is-collapsed">
            <div class="zd-results"></div>
          </div>
        </div>

        <!-- TAB 2: 筛选规则（横向 Bento 卡片网格） -->
        <div class="zd-pane" data-pane="filters">
          <div class="zd-rules-bar">
            <div class="zd-rules-bar-left">
              <span class="zd-rules-bar-title">${icon('sliders', 13)}<span>规则配置管理</span></span>
              <span class="zd-rules-msg">导出不含 AI 密钥与简历，可安全分享或跨设备导入</span>
            </div>
            <div class="zd-rules-bar-actions">
              <input type="file" class="zd-rules-file" accept=".json,application/json" style="display:none" />
              <button type="button" class="zd-btn zd-ghost zd-rules-import">${icon('upload', 13)}<span>导入规则</span></button>
              <button type="button" class="zd-btn zd-ghost zd-rules-export">${icon('download', 13)}<span>导出规则</span></button>
              <button type="button" class="zd-btn zd-ghost zd-rules-reset">${icon('reset', 13)}<span>恢复默认</span></button>
            </div>
          </div>

          <div class="zd-bento-grid3">
            <div class="zd-group zd-group-hl">
              <div class="zd-group-hd">
                <span class="zd-group-ico">${icon('activity', 15)}</span>
                <div>
                  <div class="zd-group-title">HR 活跃度阈值</div>
                  <div class="zd-group-sub">网页版缺失的核心过滤能力</div>
                </div>
              </div>
              <div class="zd-fld">
                <span>最低活跃度要求</span>
                <select class="zd-active">${activeOpts}</select>
              </div>
              <div class="zd-tier-bar" title="点击快速切换活跃度档位">
                <button type="button" class="zd-tier t0" data-rank="0">仅在线</button>
                <button type="button" class="zd-tier t1" data-rank="1">刚刚</button>
                <button type="button" class="zd-tier t2" data-rank="2">今日内</button>
                <button type="button" class="zd-tier t3" data-rank="3">3日内</button>
                <button type="button" class="zd-tier t4" data-rank="4">本周内</button>
              </div>
              <div class="zd-switch-list" style="margin-top:12px;padding-top:10px;border-top:1px dashed var(--zd-border)">
                <label class="zd-switch-row">
                  <span>保留无法获取活跃度的职位</span>
                  <span class="zd-switch"><input type="checkbox" class="zd-unknown" /><span class="zd-slider"></span></span>
                </label>
              </div>
              <div class="zd-hint" style="margin-top:8px">选「仅在线」且未开 JD/AI 筛选时，直接按列表在线状态筛除（0 详情请求），最省风控额度。</div>
            </div>

            <div class="zd-group">
              <div class="zd-group-hd">
                <span class="zd-group-ico">${icon('search', 15)}</span>
                <div>
                  <div class="zd-group-title">关键词与匹配模式</div>
                  <div class="zd-group-sub">多词用逗号、分号或换行隔开</div>
                </div>
              </div>
              <div class="zd-match-seg">
                <label class="zd-seg-opt"><input type="radio" name="zd_match_mode" value="fuzzy" /><span>模糊包含</span></label>
                <label class="zd-seg-opt"><input type="radio" name="zd_match_mode" value="exact" /><span>精确匹配</span></label>
                <label class="zd-seg-opt"><input type="radio" name="zd_match_mode" value="regex" /><span>正则表达式</span></label>
              </div>
              <div class="zd-hint zd-match-hint">模糊包含：职位/公司/JD 包含任意关键词即命中</div>
              <div class="zd-regex-err" style="display:none"></div>
              <label class="zd-fld" style="margin-top:8px"><span>职位名包含（白名单）</span>
                <input class="zd-inc" placeholder="如：前端,React,Vue" /></label>
              <label class="zd-fld"><span>职位名排除（黑名单）</span>
                <input class="zd-exc" placeholder="如：实习,销售,兼职,驻场" /></label>
              <label class="zd-fld"><span>公司名排除（黑名单）</span>
                <input class="zd-exc-com" placeholder="如：某某科技,某某人力" /></label>
            </div>

            <div class="zd-group">
              <div class="zd-group-hd">
                <span class="zd-group-ico">${icon('shield', 15)}</span>
                <div>
                  <div class="zd-group-title">JD 正文与外包拦截</div>
                  <div class="zd-group-sub">拉取职位详情后深度核验</div>
                </div>
              </div>
              <label class="zd-fld"><span>JD 正文包含（白名单）</span>
                <input class="zd-jd-inc" placeholder="如：TypeScript,Vue3" /></label>
              <label class="zd-fld"><span>JD 正文排除（黑名单）</span>
                <input class="zd-jd-exc" placeholder="如：大小周,出差,接受加班" /></label>
              <div class="zd-switch-list">
                <label class="zd-switch-row">
                  <span>排除猎头 / 代招岗位</span>
                  <span class="zd-switch"><input type="checkbox" class="zd-hunter" /><span class="zd-slider"></span></span>
                </label>
                <label class="zd-switch-row">
                  <span>启用内置外包库（${OUTSOURCE_COMPANIES.length} 家）</span>
                  <span class="zd-switch"><input type="checkbox" class="zd-outsource" /><span class="zd-slider"></span></span>
                </label>
                <label class="zd-switch-row">
                  <span>扫描 JD 外包 / 驻场 / 派遣词</span>
                  <span class="zd-switch"><input type="checkbox" class="zd-jd-outsource" /><span class="zd-slider"></span></span>
                </label>
                <label class="zd-switch-row">
                  <span>排除已沟通过 / 已投递职位</span>
                  <span class="zd-switch"><input type="checkbox" class="zd-contacted" /><span class="zd-slider"></span></span>
                </label>
                <label class="zd-switch-row">
                  <span>同公司去重（每家仅留 1 个）</span>
                  <span class="zd-switch"><input type="checkbox" class="zd-dedupe" /><span class="zd-slider"></span></span>
                </label>
              </div>
              <details class="zd-mini-details">
                <summary>查看内置 IT 外包公司库</summary>
                <div class="zd-outsource-list">${OUTSOURCE_COMPANIES.map(esc).join('、')}</div>
              </details>
            </div>

            <div class="zd-group zd-span2">
              <div class="zd-group-hd">
                <span class="zd-group-ico">${icon('briefcase', 15)}</span>
                <div>
                  <div class="zd-group-title">薪资、学历、规模与经验要求</div>
                  <div class="zd-group-sub">多选标签留空表示不限制</div>
                </div>
              </div>
              <div class="zd-bento-grid2">
                <div>
                  <div class="zd-row">
                    <label class="zd-inline-lbl">薪资上限 ≥</label><input class="zd-sal-min" type="number" min="0" style="width:64px" /> <span class="zd-unit">K</span>
                    <label class="zd-inline-lbl" style="margin-left:10px">下限 ≤</label><input class="zd-sal-max" type="number" min="0" style="width:64px" /> <span class="zd-unit">K</span>
                  </div>
                  <div class="zd-sub-lbl">学历要求</div>
                  <div class="zd-chips">${chipGroupHtml('zd-deg', DEGREES)}</div>
                </div>
                <div>
                  <div class="zd-sub-lbl" style="margin-top:0">公司规模</div>
                  <div class="zd-chips">${chipGroupHtml('zd-scale', SCALES)}</div>
                  <div class="zd-sub-lbl">工作经验</div>
                  <div class="zd-chips">${chipGroupHtml('zd-exp', EXPERIENCES)}</div>
                </div>
              </div>
            </div>

            <div class="zd-group">
              <div class="zd-group-hd">
                <span class="zd-group-ico">${icon('sliders', 15)}</span>
                <div>
                  <div class="zd-group-title">抓取节奏与显示</div>
                  <div class="zd-group-sub">控制请求频率以降低风控概率</div>
                </div>
              </div>
              <div class="zd-row">
                <label class="zd-inline-lbl">本轮最多检查</label><input class="zd-max" type="number" min="1" style="width:62px" /><span class="zd-unit">个</span>
              </div>
              <div class="zd-row">
                <label class="zd-inline-lbl">请求间隔</label>
                <input class="zd-dmin" type="number" min="300" style="width:64px" /><span class="zd-unit">~</span><input class="zd-dmax" type="number" min="300" style="width:64px" /><span class="zd-unit">ms</span>
              </div>
              <div class="zd-row">
                <label class="zd-inline-lbl">每</label><input class="zd-batch-size" type="number" min="0" style="width:52px" /><span class="zd-unit">次冷却</span>
                <input class="zd-batch-sec" type="number" min="0" style="width:52px" /><span class="zd-unit">秒 (0=关闭)</span>
              </div>
              <div class="zd-switch-list">
                <label class="zd-switch-row">
                  <span>隐藏原页面不符合卡片</span>
                  <span class="zd-switch"><input type="checkbox" class="zd-hide" /><span class="zd-slider"></span></span>
                </label>
                <label class="zd-switch-row">
                  <span>自动滚动 / 翻页加载更多</span>
                  <span class="zd-switch"><input type="checkbox" class="zd-more" /><span class="zd-slider"></span></span>
                </label>
                <label class="zd-switch-row" title="接口均失败时才抓取详情页 HTML（易触发风控，默认关闭）">
                  <span>允许详情 HTML 兜底（易风控）</span>
                  <span class="zd-switch"><input type="checkbox" class="zd-html-fb" /><span class="zd-slider"></span></span>
                </label>
              </div>
            </div>
          </div>
        </div>

        <!-- TAB 3: 投递 & AI（横向双栏卡片布局） -->
        <div class="zd-pane" data-pane="ai">
          <div class="zd-bento-grid2">
            <div class="zd-col-stack">
              <div class="zd-group">
                <div class="zd-group-hd">
                  <span class="zd-group-ico">${icon('send', 15)}</span>
                  <div>
                    <div class="zd-group-title">自动打招呼与投递策略</div>
                    <div class="zd-group-sub">通过全部筛选后自动建立沟通</div>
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
                  <label class="zd-inline-lbl">每日上限</label><input class="zd-daily-limit" type="number" min="1" max="300" style="width:60px" /><span class="zd-unit">个</span>
                  <label class="zd-inline-lbl" style="margin-left:8px">投递间隔</label>
                  <input class="zd-amin" type="number" min="1000" style="width:66px" /><span class="zd-unit">~</span><input class="zd-amax" type="number" min="1000" style="width:66px" /><span class="zd-unit">ms</span>
                </div>
                <div class="zd-apply-counter-bar">
                  <span class="zd-ac-info"><span class="zd-acc-badge" style="display:none"></span>今日已投 <strong class="zd-ai-today-cnt">0</strong> 个 · 历史去重 <strong class="zd-applied-total">0</strong> 个</span>
                  <div class="zd-ac-btns">
                    <button type="button" class="zd-mini-reset zd-reset-daily-2" title="仅将今日投递数归零">清零计数</button>
                    <button type="button" class="zd-mini-reset zd-clear-applied-2" title="清零今日计数并清空已投岗位去重记录">清空记录</button>
                  </div>
                </div>
                <div class="zd-hint" style="margin:-2px 0 8px">多账号已自动按当前登录 BOSS 账号隔离计数与去重；如需多号同时并行投，建议使用 Chrome 多配置文件（右上角头像 → 添加）或 Chrome + Edge 并开，再用规则导出/导入一键同步配置。</div>
                <label class="zd-fld"><span>兜底招呼语（AI 关闭或调用失败时使用）</span>
                  <textarea class="zd-fallback-greet" rows="2" placeholder="输入通用开场白..."></textarea>
                </label>
              </div>

              <div class="zd-group">
                <div class="zd-group-hd">
                  <span class="zd-group-ico">${icon('cpu', 15)}</span>
                  <div>
                    <div class="zd-group-title">大模型接口配置</div>
                    <div class="zd-group-sub">OpenAI 兼容格式，API Key 仅保存在本机</div>
                  </div>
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
                <span class="zd-group-ico">${icon('sparkles', 15)}</span>
                <div>
                  <div class="zd-group-title">AI 匹配度评估与个性化招呼语</div>
                  <div class="zd-group-sub">结合个人履历与职位 JD 实时打分并撰写话术</div>
                </div>
              </div>
              <div class="zd-switch-list" style="margin-bottom:8px">
                <div class="zd-switch-row" style="cursor:default">
                  <label class="zd-switch-row" style="flex:1">
                    <span>启用 AI 匹配度筛选</span>
                    <span class="zd-switch"><input type="checkbox" class="zd-ai-match" /><span class="zd-slider"></span></span>
                  </label>
                  <div class="zd-row" style="margin:0;gap:5px">
                    <label class="zd-inline-lbl">最低分</label>
                    <input class="zd-ai-score" type="number" min="0" max="100" style="width:54px;height:28px" />
                  </div>
                </div>
                <label class="zd-switch-row">
                  <span>启用 AI 个性化招呼语生成</span>
                  <span class="zd-switch"><input type="checkbox" class="zd-ai-greet" /><span class="zd-slider"></span></span>
                </label>
              </div>
              <label class="zd-fld" style="flex:1;display:flex;flex-direction:column">
                <span>个人简历 / 核心亮点</span>
                <textarea class="zd-resume" rows="6" style="flex:1;min-height:110px" placeholder="例如：5 年前端架构与中台研发经验，主导 Vue3 + TypeScript 重构，首屏渲染耗时降低 45%..."></textarea>
              </label>
              <details class="zd-mini-details">
                <summary>自定义 Prompt 模板（变量: {{resume}} {{jobName}} {{company}} {{salary}} {{jd}}）</summary>
                <label class="zd-fld"><span>AI 招呼语 Prompt</span>
                  <textarea class="zd-p-greet" rows="3"></textarea>
                </label>
                <label class="zd-fld"><span>AI 匹配度评分 Prompt</span>
                  <textarea class="zd-p-match" rows="3"></textarea>
                </label>
                <button type="button" class="zd-btn zd-p-reset">恢复默认提示词</button>
              </details>
            </div>
          </div>
        </div>

        <!-- TAB 4: 数据统计与日志（横向左统计 + 右日志） -->
        <div class="zd-pane" data-pane="logs">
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
                <div class="zd-log-filters">
                  <button type="button" class="zd-lf active" data-lf="all">全部</button>
                  <button type="button" class="zd-lf" data-lf="pass">通过</button>
                  <button type="button" class="zd-lf" data-lf="fail">筛除</button>
                  <button type="button" class="zd-lf" data-lf="apply">投递</button>
                  <button type="button" class="zd-lf" data-lf="ai">AI</button>
                  <button type="button" class="zd-lf" data-lf="warn">警告</button>
                </div>
              </div>
              <div class="zd-logs"></div>
            </div>
          </div>
        </div>
      </div>

      <!-- AI 招呼语预览模态浮层 -->
      <div class="zd-drawer" style="display:none">
        <div class="zd-drawer-card">
          <div class="zd-drawer-hd">
            <span class="zd-drawer-title-wrap">${icon('sparkles', 15)}<span class="zd-drawer-title">AI 招呼语</span></span>
            <button type="button" class="zd-icon-btn zd-drawer-close" title="关闭">${icon('close', 14)}</button>
          </div>
          <textarea class="zd-drawer-text" rows="5"></textarea>
          <div class="zd-row zd-btns" style="margin-top:10px;margin-bottom:0">
            <button type="button" class="zd-btn zd-drawer-regen">重新生成</button>
            <button type="button" class="zd-btn zd-drawer-copy">复制内容</button>
            <button type="button" class="zd-btn zd-primary zd-drawer-chat">${icon('send', 13)}<span>带入聊天窗口</span></button>
          </div>
        </div>
      </div>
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
      // 优先插在 BOSS 主职位区域正上方（确保位于 BOSS 顶部搜索栏 + 筛选条整体容器之外，不拆散原页顶栏）
      const beforeSelectors = ['.page-jobs-main', '.search-job-result', '.job-list-container', '.rec-job-list', '.job-list-box'];
      for (const sel of beforeSelectors) {
        const anchor = document.querySelector(sel);
        if (anchor && anchor.parentNode && anchor !== slot && !slot.contains(anchor)) {
          if (anchor.previousElementSibling !== slot) anchor.parentNode.insertBefore(slot, anchor);
          return;
        }
      }
      const afterSelectors = ['.search-condition-wrapper', '.condition-wrap', '.filter-box'];
      for (const sel of afterSelectors) {
        const anchor = document.querySelector(sel);
        if (anchor && anchor.parentNode && anchor !== slot && !slot.contains(anchor)) {
          if (anchor.nextElementSibling !== slot) anchor.insertAdjacentElement('afterend', slot);
          return;
        }
      }
      if (!slot.parentNode) document.body.prepend(slot);
    }
    mountPanelInFlow();

    const $ = (s) => panel.querySelector(s);
    const $$ = (s) => [...panel.querySelectorAll(s)];

    // -------------------------------------------------------- 折叠 / 顶部吸顶跟随 / 结果卡片展开切换
    let isCollapsed = false;
    let isStuck = false;
    let stickyRaf = 0;

    function measureBossStickyTop() {
      let maxBottom = 0;
      const sels = 'body > *, #wrap > *, #wrap > * > *, #main > *, #main > * > *, header, #header, [class*="header"], [class*="search"], [class*="condition"], [class*="filter"], [class*="fixed"], [class*="sticky"]';
      const nodes = document.querySelectorAll(sels);
      const minW = Math.max(360, window.innerWidth * 0.45);
      for (const el of nodes) {
        if (!el || el === slot || el === panel || el === pill) continue;
        if (el.closest && el.closest('#zdtd-slot, #zdtd-panel, #zdtd-pill')) continue;
        if (el.contains && (el.contains(slot) || el.contains(panel))) continue;
        const st = getComputedStyle(el);
        if (st.position !== 'fixed' && st.position !== 'sticky') continue;
        if (st.display === 'none' || st.visibility === 'hidden' || st.opacity === '0') continue;
        const r = el.getBoundingClientRect();
        if (r.width >= minW && r.height >= 24 && r.height <= 220 && r.top >= -20 && r.top <= 160 && r.bottom > 10 && r.bottom <= 240) {
          if (r.bottom > maxBottom) maxBottom = r.bottom;
        }
      }
      return Math.round(maxBottom) + 6;
    }

    function syncStickyNow() {
      stickyRaf = 0;
      if (isCollapsed || !slot.isConnected) {
        if (isStuck) {
          isStuck = false;
          panel.classList.remove('zd-stuck');
          panel.style.removeProperty('--zd-sticky-top');
          slot.style.minHeight = '';
        }
        pill.classList.toggle('zd-show', isCollapsed);
        return;
      }
      const topOffset = measureBossStickyTop();
      const slotTop = slot.getBoundingClientRect().top;
      const shouldStick = slotTop <= topOffset;
      if (shouldStick) {
        if (!isStuck) {
          slot.style.minHeight = `${panel.offsetHeight}px`;
          if (resultsExpanded) setResultsExpanded(false);
          isStuck = true;
          panel.classList.add('zd-stuck');
        }
        panel.style.setProperty('--zd-sticky-top', `${topOffset}px`);
      } else if (isStuck) {
        isStuck = false;
        panel.classList.remove('zd-stuck');
        panel.style.removeProperty('--zd-sticky-top');
        slot.style.minHeight = '';
      }
      pill.classList.remove('zd-show');
    }

    function scheduleStickySync() {
      if (!stickyRaf) stickyRaf = requestAnimationFrame(syncStickyNow);
    }

    function setCollapsed(v, persist) {
      isCollapsed = !!v;
      panel.classList.toggle('zd-collapsed', isCollapsed);
      const expTxt = pill.querySelector('.zd-pill-exp-txt');
      if (expTxt) expTxt.textContent = '展开工作台';
      syncStickyNow();
      if (persist) storageSet({ zdtd_ui_collapsed: isCollapsed });
    }
    $('.zd-min').onclick = () => setCollapsed(true, true);
    pill.querySelector('.zd-pill-run').onclick = (e) => {
      e.stopPropagation();
      callbacks.onStartStop && callbacks.onStartStop();
    };
    pill.onclick = () => setCollapsed(false, true);
    window.addEventListener('scroll', scheduleStickySync, { passive: true });
    document.addEventListener('scroll', scheduleStickySync, { passive: true, capture: true });
    window.addEventListener('resize', scheduleStickySync, { passive: true });

    let resultsExpanded = false;
    function setResultsExpanded(exp) {
      resultsExpanded = !!exp;
      const wrap = $('.zd-results-wrap');
      const btn = $('.zd-toggle-results');
      if (wrap) wrap.classList.toggle('is-collapsed', !resultsExpanded);
      if (btn) btn.textContent = resultsExpanded ? '收起卡片' : '展开卡片';
    }
    $('.zd-toggle-results').onclick = () => setResultsExpanded(!resultsExpanded);

    // -------------------------------------------------------- Tab 切换
    function switchTab(name) {
      activeTab = name;
      $$('.zd-tab').forEach((b) => b.classList.toggle('active', b.dataset.tab === name));
      $$('.zd-pane').forEach((p) => p.classList.toggle('active', p.dataset.pane === name));
    }
    $$('.zd-tab').forEach((b) => { b.onclick = () => switchTab(b.dataset.tab); });

    $$('.zd-lf').forEach((b) => {
      b.onclick = () => {
        logFilter = b.dataset.lf;
        $$('.zd-lf').forEach((x) => x.classList.toggle('active', x === b));
        callbacks.onLogFilterChange && callbacks.onLogFilterChange();
      };
    });

    // -------------------------------------------------------- 辅助控件
    function ensureCityOption(code) {
      const sel = $('.zd-city');
      if (!code || !sel) return;
      if (![...sel.options].some((o) => o.value === code)) {
        const opt = document.createElement('option');
        opt.value = code;
        opt.textContent = `当前城市(${code})`;
        sel.appendChild(opt);
      }
      sel.value = code;
    }

    function updateMatchHint(mode) {
      const hints = {
        fuzzy: '模糊包含：职位/公司/JD 包含任意关键词即命中',
        exact: '精确匹配：职位名/公司名完全匹配；JD 正文按独立词边界匹配',
        regex: '正则表达式：每项为一条正则（默认忽略大小写，如 ^(高级)?前端 ）'
      };
      $('.zd-match-hint').textContent = hints[mode] || hints.fuzzy;
      checkRegexErrors(mode);
    }

    function checkRegexErrors(mode) {
      const box = $('.zd-regex-err');
      if (mode !== 'regex') { box.style.display = 'none'; return; }
      const errs = [
        ...validatePatterns($('.zd-inc').value, 'regex'),
        ...validatePatterns($('.zd-exc').value, 'regex'),
        ...validatePatterns($('.zd-exc-com').value, 'regex'),
        ...validatePatterns($('.zd-jd-inc').value, 'regex'),
        ...validatePatterns($('.zd-jd-exc').value, 'regex')
      ];
      if (errs.length) {
        box.style.display = 'block';
        box.textContent = '正则语法错误：' + errs.slice(0, 3).join('；');
      } else {
        box.style.display = 'none';
      }
    }

    function updateModeUI(workMode) {
      $('.zd-apply-warn').style.display = workMode === 'apply' ? 'flex' : 'none';
      callbacks.onModeVisualChange && callbacks.onModeVisualChange(workMode);
    }

    $('.zd-check-update').onclick = () => {
      callbacks.onCheckUpdate && callbacks.onCheckUpdate();
    };
    $('.zd-upd-dismiss').onclick = () => {
      $('.zd-update-bar').style.display = 'none';
      if (latestUpdateVer && callbacks.onIgnoreUpdate) callbacks.onIgnoreUpdate(latestUpdateVer);
    };
    $('.zd-rules-export').onclick = () => {
      callbacks.onExportRules && callbacks.onExportRules();
    };
    $('.zd-rules-import').onclick = () => {
      const inp = $('.zd-rules-file');
      if (inp) inp.click();
    };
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
    $('.zd-rules-reset').onclick = () => {
      callbacks.onResetRules && callbacks.onResetRules();
    };

    $('.zd-active-quick').addEventListener('change', () => {
      $('.zd-active').value = $('.zd-active-quick').value;
    });
    $('.zd-active').addEventListener('change', () => {
      $('.zd-active-quick').value = $('.zd-active').value;
    });
    $$('.zd-tier[data-rank]').forEach((btn) => {
      btn.onclick = () => {
        $('.zd-active').value = btn.dataset.rank;
        $('.zd-active-quick').value = btn.dataset.rank;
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
    };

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
      $('.zd-prof-del').disabled = profiles.length <= 1;
    }

    function applySettings(s, urlSync) {
      const sp = new URLSearchParams(location.search);
      $('.zd-kw').value = (urlSync && sp.get('query')) || s.keyword || '';
      ensureCityOption((urlSync && sp.get('city')) || s.city || '101010100');
      $('.zd-active').value = String(s.maxActiveRank);
      $('.zd-active-quick').value = String(s.maxActiveRank);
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
      $('.zd-ai-score').value = s.aiMatchMinScore ?? 70;
      $('.zd-ai-greet').checked = !!s.aiGreetingEnabled;
      $('.zd-resume').value = s.resumeText || '';
      $('.zd-p-greet').value = s.aiGreetingPrompt || DEFAULT_GREETING_PROMPT;
      $('.zd-p-match').value = s.aiMatchPrompt || DEFAULT_MATCH_PROMPT;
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
        aiMatchPrompt: $('.zd-p-match').value || DEFAULT_MATCH_PROMPT
      };
      updateMatchHint(next.matchMode);
      updateModeUI(next.workMode);
      return next;
    }

    panel.addEventListener('change', (e) => {
      if (e.target.classList.contains('zd-profile-sel')) {
        callbacks.onProfileSwitch(e.target.value);
        return;
      }
      if (e.target.closest('.zd-drawer')) return;
      callbacks.onSettingsChange(e.target);
    });

    // -------------------------------------------------------- 按钮事件
    $('.zd-prof-add').onclick = () => callbacks.onProfileAdd();
    $('.zd-prof-ren').onclick = () => callbacks.onProfileRename();
    $('.zd-prof-del').onclick = () => callbacks.onProfileDelete();
    $('.zd-search').onclick = () => callbacks.onSearch();
    $('.zd-kw').addEventListener('keydown', (e) => { if (e.key === 'Enter') callbacks.onSearch(); });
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
      if (!btn) return;
      e.preventDefault();
      e.stopPropagation();
      const id = btn.dataset.id;
      if (btn.dataset.act === 'greet') callbacks.onJobGreeting(id);
      if (btn.dataset.act === 'apply') callbacks.onJobApply(id);
      if (btn.dataset.act === 'block') callbacks.onJobBlock && callbacks.onJobBlock(id);
    });

    let drawerJobId = null;
    const drawer = $('.zd-drawer');
    $('.zd-drawer-close').onclick = () => { drawer.style.display = 'none'; drawerJobId = null; };
    $('.zd-drawer-regen').onclick = () => { if (drawerJobId) callbacks.onJobGreeting(drawerJobId, true); };
    $('.zd-drawer-copy').onclick = async () => {
      const txt = $('.zd-drawer-text').value;
      try { await navigator.clipboard.writeText(txt); $('.zd-drawer-copy').textContent = '已复制'; }
      catch (e) { $('.zd-drawer-text').select(); document.execCommand('copy'); $('.zd-drawer-copy').textContent = '已复制'; }
      setTimeout(() => { $('.zd-drawer-copy').textContent = '复制内容'; }, 1500);
    };
    $('.zd-drawer-chat').onclick = () => {
      if (drawerJobId) callbacks.onSendDrawerGreeting(drawerJobId, $('.zd-drawer-text').value);
    };

    // -------------------------------------------------------- 视图更新 API
    function renderStats({ total, pass, fail, appliedToday, dailyLimit, appliedTotal, checked, maxJobs }) {
      $('.zd-st-total').textContent = String(total);
      $('.zd-st-pass').textContent = String(pass);
      $('.zd-st-fail').textContent = String(fail);
      $('.zd-st-applied').textContent = `${appliedToday}/${dailyLimit}`;
      if ($('.zd-ai-today-cnt')) $('.zd-ai-today-cnt').textContent = String(appliedToday);
      if ($('.zd-applied-total')) $('.zd-applied-total').textContent = String(appliedTotal ?? 0);
      pill.querySelector('.zd-pill-cnt').textContent = String(pass);
      const pa = pill.querySelector('.zd-pill-applied');
      if (pa) pa.textContent = `${appliedToday}/${dailyLimit}`;
      const pct = maxJobs > 0 ? Math.min(100, Math.round((checked / maxJobs) * 100)) : 0;
      $('.zd-progress-fill').style.width = pct + '%';
    }

    function setStatus(text, warn) {
      const el = $('.zd-status');
      el.textContent = text;
      el.classList.toggle('zd-warn', !!warn);
    }

    function setAiTestMsg(text, ok) {
      const el = $('.zd-ai-test-msg');
      el.textContent = text;
      el.className = 'zd-ai-test-msg ' + (ok === true ? 'ok' : ok === false ? 'err' : '');
    }

    function renderRunButton(running, workMode) {
      const b = $('.zd-start');
      const pb = pill.querySelector('.zd-pill-run');
      if (running) {
        b.innerHTML = `${icon('stop', 13)}<span>停止</span>`;
        b.classList.add('zd-danger');
        if (pb) {
          pb.innerHTML = `${icon('stop', 12)}<span>停止</span>`;
          pb.classList.add('is-running');
        }
      } else {
        const lbl = workMode === 'apply' ? '开始筛选并投递' : '开始筛选';
        b.innerHTML = `${icon('play', 13)}<span>${lbl}</span>`;
        b.classList.remove('zd-danger');
        if (pb) {
          pb.innerHTML = `${icon('play', 12)}<span>${workMode === 'apply' ? '筛选投递' : '开始筛选'}</span>`;
          pb.classList.remove('is-running');
        }
      }
      pill.classList.toggle('zd-running', !!running);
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

    function jobCardSig(j) {
      return `${j.activeText || ''}|${j.activeRank ?? ''}|${j.aiScore ?? ''}|${j.aiReason || ''}|${j.applied ? 1 : 0}|${j.salary || ''}|${j.name || ''}`;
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
      const tags = [j.city, j.exp, j.degree, j.scale].filter(Boolean)
        .slice(0, 3)
        .map((t) => `<span class="zd-meta-tag">${esc(t)}</span>`).join('');
      const el = document.createElement('div');
      el.className = 'zd-item';
      el.dataset.jobId = j.id;
      el.innerHTML = `
        <div class="zd-item-hd">
          ${logoHtml(j)}
          <div class="zd-item-title-col">
            <div class="zd-item-title-row">
              <a class="zd-name" href="${esc(jobUrlFn(j))}" target="_blank" rel="noopener" title="${esc(j.name)}">${esc(j.name)}</a>
              <span class="zd-sal2">${esc(j.salary)}</span>
            </div>
            <div class="zd-co-name">${esc(j.company)}</div>
          </div>
        </div>

        <div class="zd-meta-row">${tags}</div>

        <div class="zd-hr-strip">
          <div class="zd-hr-left">
            ${hrAvatarHtml(j)}
            <span class="zd-hr-name">${esc(j.bossName || '招聘负责人')}${j.bossTitle ? ' · ' + esc(j.bossTitle) : ''}</span>
          </div>
          <div class="zd-hr-badges">${jobCardBadgesHtml(j)}</div>
        </div>

        <div class="zd-ai-reason" style="${j.aiReason ? '' : 'display:none'}">${icon('sparkles', 12)}<span class="zd-ai-reason-txt">${esc(j.aiReason || '')}</span></div>

        <div class="zd-item-ops">
          <a class="zd-mini-link" href="${esc(jobUrlFn(j))}" target="_blank" rel="noopener">${icon('external', 12)}<span>详情</span></a>
          <button type="button" class="zd-mini-btn" data-act="greet" data-id="${esc(j.id)}">${icon('sparkles', 12)}<span>招呼语</span></button>
          <button type="button" class="zd-mini-btn zd-mini-block" data-act="block" data-id="${esc(j.id)}" title="拉黑该公司（加入公司名黑名单，后续不再展示）">${icon('ban', 12)}<span>拉黑</span></button>
          <button type="button" class="zd-mini-btn zd-mini-apply" data-act="apply" data-id="${esc(j.id)}"${j.applied ? ' disabled' : ''}>${icon('send', 12)}<span class="zd-apply-lbl">${j.applied ? '已打招呼' : '打招呼'}</span></button>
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
      const applyBtn = el.querySelector('.zd-mini-apply');
      if (applyBtn) {
        applyBtn.disabled = !!j.applied;
        const lbl = applyBtn.querySelector('.zd-apply-lbl');
        if (lbl) lbl.textContent = j.applied ? '已打招呼' : '打招呼';
      }
    }

    function renderResults(passedList, jobUrlFn) {
      $('.zd-res-cnt').textContent = `${passedList.length} 个`;
      const box = $('.zd-results');
      if (!passedList.length) {
        renderedCards.clear();
        if (!box.querySelector('.zd-empty-card')) {
          box.innerHTML = `
            <div class="zd-empty-card">
              <img class="zd-empty-img" src="${esc(emptySrc)}" alt="" />
              <div class="zd-empty-info">
                <div class="zd-empty-title">暂无符合条件的职位</div>
                <div class="zd-empty-desc">输入目标岗位并点击「开始筛选」，插件将自动核验每位 HR 的在线与近期活跃度，同时过滤外包与不符合 JD 要求的职位。</div>
              </div>
            </div>`;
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
        let entry = renderedCards.get(j.id);
        if (!entry) {
          const el = buildJobCard(j, jobUrlFn);
          entry = { el, sig };
          renderedCards.set(j.id, entry);
        } else if (entry.sig !== sig) {
          patchJobCard(entry.el, j);
          entry.sig = sig;
        }
        if (grid.children[i] !== entry.el) {
          grid.insertBefore(entry.el, grid.children[i] || null);
        }
      }
    }

    function renderBreakdown(counts) {
      const box = $('.zd-breakdown');
      const entries = Object.entries(counts || {}).sort((a, b) => b[1] - a[1]);
      const total = entries.reduce((s, [, n]) => s + n, 0);
      if (!total) {
        box.innerHTML = '<div class="zd-empty-txt">暂无筛除统计</div>';
        return;
      }
      box.innerHTML = entries.map(([cat, n]) => {
        const pct = Math.round((n / total) * 100);
        return `
          <div class="zd-bar-row">
            <span class="zd-bar-lbl" title="${esc(cat)}">${esc(cat)}</span>
            <div class="zd-bar-track"><div class="zd-bar-fill" style="width:${pct}%"></div></div>
            <span class="zd-bar-val">${n} (${pct}%)</span>
          </div>`;
      }).join('');
    }

    function renderLogs(logs) {
      const box = $('.zd-logs');
      const list = logFilter === 'all' ? logs : logs.filter((l) => l.level === logFilter);
      if (!list.length) {
        box.innerHTML = '<div class="zd-empty-txt">暂无相关日志</div>';
        return;
      }
      box.innerHTML = list.slice(0, 150).map((l) => `
        <div class="zd-log-row lv-${esc(l.level)}">
          <span class="zd-log-t">${esc(l.time)}</span>
          <span class="zd-log-tag">${esc(l.tag)}</span>
          <span class="zd-log-msg">${esc(l.msg)}</span>
        </div>`).join('');
    }

    function openGreetingDrawer(job, text, loading) {
      drawerJobId = job.id;
      drawer.style.display = 'flex';
      $('.zd-drawer-title').textContent = `AI 招呼语 · ${job.name || ''} (${job.company || ''})`;
      $('.zd-drawer-text').value = loading ? '正在结合简历与 JD 生成个性化招呼语…' : (text || '');
      $('.zd-drawer-text').disabled = !!loading;
      $('.zd-drawer-regen').disabled = !!loading;
      $('.zd-drawer-chat').disabled = !!loading;
    }

    function setAccountLabel(name) {
      const el = $('.zd-acc-badge');
      if (!el) return;
      if (name) {
        el.textContent = `账号 ${name} · `;
        el.style.display = 'inline';
      } else {
        el.textContent = '';
        el.style.display = 'none';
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
        if (txt) txt.textContent = '检查更新';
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
        if (txt) txt.textContent = '检查更新';
        verBtn.title = `当前已是最新 v${info.currentVersion || extVersion}，点击重新检查`;
        bar.style.display = 'none';
      }
    }

    return {
      panel, pill, $,
      ensureMounted: mountPanelInFlow,
      setCollapsed, setResultsExpanded, switchTab, ensureCityOption,
      renderProfiles, applySettings, readSettings,
      renderStats, setStatus, setAiTestMsg, setRulesMsg, setAccountLabel, renderRunButton, renderUpdateInfo, setUpdateChecking,
      renderResults, renderBreakdown, renderLogs, openGreetingDrawer,
      destroy() {
        window.removeEventListener('scroll', scheduleStickySync);
        document.removeEventListener('scroll', scheduleStickySync, true);
        window.removeEventListener('resize', scheduleStickySync);
        slot.remove();
        pill.remove();
      }
    };
  }

  global.ZDUI = { createPanelUI };
})(typeof window !== 'undefined' ? window : self);
