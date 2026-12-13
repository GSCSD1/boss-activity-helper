// 公共常量、配置方案模型、AI 预设与基础解析函数（popup / content / sw / tests 共用）
(function (global) {
  const ACTIVE_LEVELS = [
    { rank: 0, label: '在线' },
    { rank: 1, label: '刚刚活跃' },
    { rank: 2, label: '今日活跃' },
    { rank: 3, label: '3日内活跃' },
    { rank: 4, label: '本周活跃' },
    { rank: 5, label: '2周内活跃' },
    { rank: 6, label: '本月活跃' },
    { rank: 7, label: '2月内活跃' },
    { rank: 8, label: '3月内活跃' },
    { rank: 9, label: '半年内活跃' },
    { rank: 10, label: '半年前活跃' }
  ];
  const UNKNOWN_RANK = 99;

  function parseActiveRank(text) {
    if (!text) return UNKNOWN_RANK;
    const t = String(text).replace(/\s/g, '');
    if (/在线/.test(t)) return 0;
    if (/刚刚/.test(t)) return 1;
    if (/今日|今天|分钟前|小时前/.test(t)) return 2;
    if (/(3|三)日内|昨日|昨天|前天/.test(t)) return 3;
    if (/本周|(7|七)日内|(1|一)周内/.test(t)) return 4;
    if (/(2|两|二)周内|14日内/.test(t)) return 5;
    if (/本月|30[日天]内|(1|一)(个)?月内/.test(t)) return 6;
    if (/(2|两|二)(个)?月内/.test(t)) return 7;
    if (/(3|三)(个)?月内/.test(t)) return 8;
    if (/半年前|半年以上|很久|(1|一)年/.test(t)) return 10;
    if (/(近)?半年(内)?/.test(t)) return 9;
    return UNKNOWN_RANK;
  }

  function rankLabel(rank) {
    const l = ACTIVE_LEVELS.find((x) => x.rank === rank);
    return l ? l.label : '未知';
  }

  const CITIES = [
    ['全国', '100010000'], ['北京', '101010100'], ['上海', '101020100'],
    ['广州', '101280100'], ['深圳', '101280600'], ['杭州', '101210100'],
    ['成都', '101270100'], ['武汉', '101200100'], ['南京', '101190100'],
    ['西安', '101110100'], ['苏州', '101190400'], ['天津', '101030100'],
    ['重庆', '101040100'], ['长沙', '101250100'], ['郑州', '101180100'],
    ['厦门', '101230200'], ['合肥', '101220100'], ['青岛', '101120200'],
    ['济南', '101120100'], ['东莞', '101281600'], ['佛山', '101280800'],
    ['宁波', '101210400'], ['无锡', '101190200'], ['福州', '101230100'],
    ['大连', '101070200'], ['沈阳', '101070100'], ['昆明', '101290100']
  ];

  const DEGREES = ['初中及以下', '中专/中技', '高中', '大专', '本科', '硕士', '博士', '学历不限'];
  const SCALES = ['0-20人', '20-99人', '100-499人', '500-999人', '1000-9999人', '10000人以上'];
  const EXPERIENCES = ['在校/应届', '1年以内', '1-3年', '3-5年', '5-10年', '10年以上', '经验不限'];

  // 常见 IT 外包与人力派遣公司内置名单（可按需关闭或在排除公司中追加）
  const OUTSOURCE_COMPANIES = [
    '中软国际', '软通动力', '博彦科技', '法本信息', '微创软件', '文思海辉', '海辉软件',
    '东软集团', '东软', '诚迈科技', '纬创软件', '柯莱特', '易思博', '佰钧成',
    '润和软件', '中科创达', '神州信息', '神州数码', '太极股份', '宇信科技', '科蓝软件',
    '新致软件', '汉得信息', '赛意信息', '亚信科技', '浪潮软件', '华道数据', '德科',
    '外企德科', 'FESCO', '任仕达', '万宝盛华', '科锐国际', '中智', '锐仕方达',
    '智联卓聘', '前程无忧', '上海微创', '北京外企', '易宝软件', '大展科技', '软通咨询',
    '南天信息', '长亮科技', '京北方', '天阳科技', '四方精创', '先进数通', '浩鲸科技',
    '思特奇', '九洲信息', '联迪信息', '信必优', '塔塔咨询', '埃森哲', '凯捷', '印孚瑟斯',
    '高知特', '电讯盈科', '金现代', '华钦科技', '瑞友科技', '亿达信息', '宏智科技'
  ];

  const AI_PRESETS = {
    deepseek: { label: 'DeepSeek 官方', baseUrl: 'https://api.deepseek.com/v1', model: 'deepseek-chat' },
    'deepseek-r1': { label: 'DeepSeek-R1 深度思考', baseUrl: 'https://api.deepseek.com/v1', model: 'deepseek-reasoner' },
    siliconflow: { label: '硅基流动 SiliconFlow', baseUrl: 'https://api.siliconflow.cn/v1', model: 'deepseek-ai/DeepSeek-V3' },
    bailian: { label: '阿里云百炼 DashScope', baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1', model: 'qwen-plus' },
    moonshot: { label: 'Kimi 月之暗面', baseUrl: 'https://api.moonshot.cn/v1', model: 'moonshot-v1-8k' },
    openai: { label: 'OpenAI', baseUrl: 'https://api.openai.com/v1', model: 'gpt-4o-mini' },
    ollama: { label: '本地 Ollama', baseUrl: 'http://127.0.0.1:11434/v1', model: 'qwen2.5:7b' },
    custom: { label: '自定义 OpenAI 兼容', baseUrl: '', model: '' }
  };

  const DEFAULT_GREETING_PROMPT =
    '你是一位资深求职顾问。请根据以下候选人简历与目标岗位 JD，写一段自然、真诚、有针对性的 BOSS 直聘首条打招呼语。\n' +
    '要求：\n1. 字数 60~120 字，口语化不油腻，避免模板腔。\n2. 精准呼应 JD 中 2~3 个核心技能或业务亮点。\n3. 结尾礼貌询问是否方便发简历进一步沟通。\n4. 只输出招呼语正文，不要解释或加引号。\n\n' +
    '【候选人简历】\n{{resume}}\n\n' +
    '【目标岗位】{{jobName}} | {{company}} | {{salary}}\n【职位描述】\n{{jd}}';

  const DEFAULT_MATCH_PROMPT =
    '你是招聘匹配评估助手。请对比候选人简历与岗位 JD，给出匹配度评分（0~100整数）和一句简短理由（不超过25字）。\n' +
    '严格只返回 JSON，不要 markdown 代码块，格式：{"score": 82, "reason": "核心技术栈匹配，年限符合"}\n\n' +
    '【候选人简历】\n{{resume}}\n\n' +
    '【岗位】{{jobName}} | {{company}} | {{salary}} | {{exp}} | {{degree}}\n【职位描述】\n{{jd}}';

  const DEFAULT_PROFILE_SETTINGS = {
    // 搜索与活跃度
    keyword: '',
    city: '101010100',
    maxActiveRank: 3,          // 默认：3日内活跃及以上
    keepUnknown: false,        // 活跃度获取失败时是否保留
    // 匹配模式：fuzzy（模糊包含）| exact（精确匹配）| regex（正则）
    matchMode: 'fuzzy',
    // 文本关键词
    includeWords: '',          // 职位名包含（任一）
    excludeWords: '实习',       // 职位名排除
    excludeCompanies: '外企德科,科锐国际,万宝盛华,勇冠睿智,南京朗钧企业管理,神州锐达数字能源,某', // 排除公司
    jdIncludeWords: '',        // JD 正文包含（任一）
    jdExcludeWords: '',        // JD 正文排除
    // 属性条件
    minSalaryK: 8,             // 薪资上限 >= minSalaryK
    maxSalaryK: 0,             // 薪资下限 <= maxSalaryK (0=不限)
    degrees: [],               // 学历多选（空=不限）
    scales: ['0-20人', '20-99人', '100-499人', '500-999人', '1000-9999人'], // 公司规模多选（空=不限）
    experiences: [],           // 工作经验多选（空=不限）
    // 外包/猎头/去重
    excludeHunter: false,      // 排除猎头/代招
    useOutsourceList: false,   // 启用内置常见 IT 外包公司黑名单
    scanJdOutsource: false,    // 扫描 JD 正文中的外包/驻场/派遣字样
    excludeContacted: true,    // 排除已沟通过的职位
    dedupeCompany: false,      // 同公司去重（每家公司仅保留 1 个）
    // 运行控制（兼顾防风控：分段冷却 + 优先轻接口）
    maxJobs: 300,              // 本轮最多检查的职位数
    delayMin: 2200,            // 详情查询最小间隔(ms)
    delayMax: 4200,            // 详情查询最大间隔(ms)
    batchSize: 15,             // 每连续请求多少次后冷却一次（0=不冷却）
    batchCooldownSec: 15,      // 分段冷却秒数
    allowHtmlFallback: false,  // 是否允许抓取详情页 HTML 兜底（高风控，默认关闭）
    hideUnmatched: true,       // 页面隐藏不符合的卡片
    autoLoadMore: true,        // 自动滚动/翻页加载更多
    // 自动投递与打招呼
    workMode: 'filter',        // 'filter' 仅筛选 | 'apply' 筛选并自动投递
    greetingMode: 'default',   // 'default' 仅点沟通(BOSS默认招呼) | 'fill' AI/自定义填入待确认 | 'auto_send' AI/自定义自动发送
    dailyApplyLimit: 50,       // 每日投递上限
    applyDelayMin: 4000,       // 投递最小间隔(ms)
    applyDelayMax: 8000,       // 投递最大间隔(ms)
    fallbackGreeting: '您好，看到贵司招聘该岗位，我的背景和项目经验与岗位需求很匹配，方便发一份简历供您参考吗？',
    // AI 配置（兼容 OpenAI / DeepSeek / 硅基流动 / 百炼 / Ollama）
    aiPreset: 'deepseek',
    aiBaseUrl: 'https://api.deepseek.com/v1',
    aiApiKey: '',
    aiModel: 'deepseek-chat',
    aiMatchEnabled: false,
    aiMatchMinScore: 70,
    aiGreetingEnabled: false,
    resumeText: '',
    aiGreetingPrompt: DEFAULT_GREETING_PROMPT,
    aiMatchPrompt: DEFAULT_MATCH_PROMPT
  };

  function createProfile(name, overrides) {
    return {
      id: 'p_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 6),
      name: name || '默认方案',
      settings: { ...DEFAULT_PROFILE_SETTINGS, ...(overrides || {}) }
    };
  }

  function normalizeStore(raw) {
    const data = raw || {};
    let profiles = Array.isArray(data.zdtd_profiles) ? data.zdtd_profiles : [];
    // 兼容旧版单一 zdtd_settings 平滑迁移
    if (!profiles.length) {
      const legacy = data.zdtd_settings || {};
      profiles = [createProfile('默认方案', legacy)];
    } else {
      profiles = profiles.map((p, idx) => ({
        id: p.id || ('p_mig_' + idx),
        name: p.name || ('方案 ' + (idx + 1)),
        settings: { ...DEFAULT_PROFILE_SETTINGS, ...(p.settings || {}) }
      }));
    }
    let activeProfileId = data.zdtd_active_profile;
    if (!profiles.some((p) => p.id === activeProfileId)) activeProfileId = profiles[0].id;
    return { profiles, activeProfileId };
  }

  function todayKey() {
    const d = new Date();
    const pad = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  }

  function splitWords(s) {
    return String(s || '')
      .split(/[,，;；\n]+/)
      .map((x) => x.trim())
      .filter(Boolean);
  }

  /** 是否为日薪 / 时薪 / 周薪 / 次结等非月薪岗位 */
  function isNonMonthlySalary(desc) {
    return /元\s*\/\s*(天|日|时|小时|周|次)|日结|时薪|按天|按小时/.test(String(desc || ''));
  }

  /** 解析薪资，返回 {min,max}（单位 K/月）。日薪/时薪/面议返回 null */
  function parseSalary(desc) {
    if (!desc) return null;
    const m = String(desc).match(/(\d+(?:\.\d+)?)\s*-\s*(\d+(?:\.\d+)?)\s*K/i);
    if (m) return { min: parseFloat(m[1]), max: parseFloat(m[2]) };
    const w = String(desc).match(/(\d+(?:\.\d+)?)\s*-\s*(\d+(?:\.\d+)?)\s*万/);
    if (w) return { min: parseFloat(w[1]) * 10, max: parseFloat(w[2]) * 10 };
    return null;
  }

  function renderTemplate(tpl, vars) {
    return String(tpl || '').replace(/\{\{(\w+)\}\}/g, (_, k) => (vars[k] == null ? '' : String(vars[k])));
  }

  function parseAiMatchResponse(raw) {
    const text = String(raw || '').replace(/<think>[\s\S]*?<\/think>/gi, '').trim();
    const m = text.match(/\{[\s\S]*\}/);
    if (m) {
      try {
        const obj = JSON.parse(m[0]);
        const score = Number(obj.score);
        if (Number.isFinite(score)) {
          return { score: Math.max(0, Math.min(100, Math.round(score))), reason: String(obj.reason || '').trim() };
        }
      } catch (e) { /* fallthrough */ }
    }
    const sm = text.match(/(?:score|分数|评分|匹配度)[^\d]{0,8}(\d{1,3})/i) || text.match(/\b(\d{1,3})\s*分/);
    if (sm) {
      const score = Math.max(0, Math.min(100, Number(sm[1])));
      return { score, reason: text.slice(0, 60) };
    }
    return { score: null, reason: text.slice(0, 60) || 'AI 返回格式无法解析' };
  }

  function cleanGreetingText(raw) {
    return String(raw || '')
      .replace(/<think>[\s\S]*?<\/think>/gi, '')
      .trim()
      .replace(/^["'“「『]+|["'”」』]+$/g, '')
      .trim();
  }

  const ICON_PATHS = {
    dashboard: '<rect x="3" y="3" width="7" height="9" rx="1.5"/><rect x="14" y="3" width="7" height="5" rx="1.5"/><rect x="14" y="12" width="7" height="9" rx="1.5"/><rect x="3" y="16" width="7" height="5" rx="1.5"/>',
    sliders: '<line x1="4" y1="21" x2="4" y2="14"/><line x1="4" y1="10" x2="4" y2="3"/><line x1="12" y1="21" x2="12" y2="12"/><line x1="12" y1="8" x2="12" y2="3"/><line x1="20" y1="21" x2="20" y2="16"/><line x1="20" y1="12" x2="20" y2="3"/><line x1="1" y1="14" x2="7" y2="14"/><line x1="9" y1="8" x2="15" y2="8"/><line x1="17" y1="16" x2="23" y2="16"/>',
    sparkles: '<path d="M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9L12 3z"/><path d="M19 15l.9 2.1L22 18l-2.1.9L19 21l-.9-2.1L16 18l2.1-.9L19 15z"/>',
    activity: '<polyline points="22 12 18 12 15 21 9 3 6 12 2 12"/>',
    search: '<circle cx="11" cy="11" r="7"/><line x1="21" y1="21" x2="16.65" y2="16.65"/>',
    send: '<line x1="22" y1="2" x2="11" y2="13"/><polygon points="22 2 15 22 11 13 2 9 22 2"/>',
    download: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/>',
    upload: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="17 8 12 3 7 8"/><line x1="12" y1="3" x2="12" y2="15"/>',
    plus: '<line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/>',
    edit: '<path d="M12 20h9"/><path d="M16.5 3.5a2.12 2.12 0 1 1 3 3L7 19l-4 1 1-4 12.5-12.5z"/>',
    trash: '<polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/><path d="M10 11v6"/><path d="M14 11v6"/>',
    minimize: '<polyline points="4 14 10 14 10 20"/><polyline points="20 10 14 10 14 4"/><line x1="14" y1="10" x2="21" y2="3"/><line x1="3" y1="21" x2="10" y2="14"/>',
    maximize: '<polyline points="15 3 21 3 21 9"/><polyline points="9 21 3 21 3 15"/><line x1="21" y1="3" x2="14" y2="10"/><line x1="3" y1="21" x2="10" y2="14"/>',
    close: '<line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/>',
    check: '<polyline points="20 6 9 17 4 12"/>',
    shield: '<path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/><path d="m9 12 2 2 4-4"/>',
    layers: '<polygon points="12 2 2 7 12 12 22 7 12 2"/><polyline points="2 17 12 22 22 17"/><polyline points="2 12 12 17 22 12"/>',
    briefcase: '<rect x="2" y="7" width="20" height="14" rx="2"/><path d="M16 21V5a2 2 0 0 0-2-2h-4a2 2 0 0 0-2 2v16"/>',
    terminal: '<polyline points="4 17 10 11 4 5"/><line x1="12" y1="19" x2="20" y2="19"/>',
    alert: '<path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"/><line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/>',
    external: '<path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/><polyline points="15 3 21 3 21 9"/><line x1="10" y1="14" x2="21" y2="3"/>',
    play: '<polygon points="6 3 20 12 6 21 6 3"/>',
    stop: '<rect x="6" y="6" width="12" height="12" rx="1.5"/>',
    reset: '<polyline points="1 4 1 10 7 10"/><path d="M3.51 15a9 9 0 1 0 2.13-9.36L1 10"/>',
    ban: '<circle cx="12" cy="12" r="9"/><line x1="5.6" y1="5.6" x2="18.4" y2="18.4"/>',
    filter: '<polygon points="22 3 2 3 10 12.46 10 19 14 21 14 12.46 22 3"/>',
    cpu: '<rect x="4" y="4" width="16" height="16" rx="2"/><rect x="9" y="9" width="6" height="6"/><line x1="9" y1="1" x2="9" y2="4"/><line x1="15" y1="1" x2="15" y2="4"/><line x1="9" y1="20" x2="9" y2="23"/><line x1="15" y1="20" x2="15" y2="23"/><line x1="20" y1="9" x2="23" y2="9"/><line x1="20" y1="14" x2="23" y2="14"/><line x1="1" y1="9" x2="4" y2="9"/><line x1="1" y1="14" x2="4" y2="14"/>'
  };

  function icon(name, size = 15) {
    const p = ICON_PATHS[name] || '';
    return `<svg class="zd-svg" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${p}</svg>`;
  }

  const RULE_KEYS = [
    'maxActiveRank', 'keepUnknown', 'matchMode',
    'includeWords', 'excludeWords', 'excludeCompanies',
    'jdIncludeWords', 'jdExcludeWords',
    'minSalaryK', 'maxSalaryK', 'degrees', 'scales', 'experiences',
    'excludeHunter', 'useOutsourceList', 'scanJdOutsource',
    'excludeContacted', 'dedupeCompany',
    'maxJobs', 'delayMin', 'delayMax', 'batchSize', 'batchCooldownSec',
    'allowHtmlFallback', 'hideUnmatched', 'autoLoadMore'
  ];

  function extractRuleSettings(settings) {
    const src = settings || DEFAULT_PROFILE_SETTINGS;
    const out = {};
    for (const k of RULE_KEYS) {
      const v = src[k] !== undefined ? src[k] : DEFAULT_PROFILE_SETTINGS[k];
      out[k] = Array.isArray(v) ? [...v] : v;
    }
    return out;
  }

  function exportRulesPayload(settings, profileName) {
    return {
      type: 'boss-activity-helper-rules',
      version: 1,
      exportedAt: new Date().toISOString(),
      profileName: profileName || '默认方案',
      rules: extractRuleSettings(settings)
    };
  }

  function parseImportedRules(rawText) {
    let data;
    try {
      data = typeof rawText === 'string' ? JSON.parse(rawText) : rawText;
    } catch (e) {
      return { ok: false, error: 'JSON 格式错误，请检查文件内容' };
    }
    if (!data || typeof data !== 'object' || Array.isArray(data)) {
      return { ok: false, error: '无效的规则文件格式' };
    }
    const rawRules = (data.rules && typeof data.rules === 'object' && !Array.isArray(data.rules))
      ? data.rules
      : data;

    const patch = {};
    let count = 0;
    for (const k of RULE_KEYS) {
      if (!(k in rawRules)) continue;
      const def = DEFAULT_PROFILE_SETTINGS[k];
      const val = rawRules[k];
      if (Array.isArray(def)) {
        if (!Array.isArray(val)) continue;
        const allowed = k === 'degrees' ? DEGREES : (k === 'scales' ? SCALES : EXPERIENCES);
        patch[k] = val.filter((x) => typeof x === 'string' && allowed.includes(x));
        count++;
      } else if (typeof def === 'boolean') {
        patch[k] = Boolean(val);
        count++;
      } else if (typeof def === 'number') {
        const n = Number(val);
        if (!Number.isFinite(n)) continue;
        if (k === 'maxActiveRank') patch[k] = Math.max(0, Math.min(10, Math.round(n)));
        else if (k === 'maxJobs') patch[k] = Math.max(1, Math.round(n));
        else if (k === 'delayMin' || k === 'delayMax') patch[k] = Math.max(300, Math.round(n));
        else patch[k] = Math.max(0, Math.round(n));
        count++;
      } else if (k === 'matchMode') {
        patch[k] = ['fuzzy', 'exact', 'regex'].includes(val) ? val : 'fuzzy';
        count++;
      } else {
        patch[k] = String(val == null ? '' : val);
        count++;
      }
    }
    if (patch.delayMin != null && patch.delayMax != null && patch.delayMax < patch.delayMin) {
      patch.delayMax = patch.delayMin;
    }
    if (!count) {
      return { ok: false, error: '未识别到有效的筛选规则字段' };
    }
    return {
      ok: true,
      rules: patch,
      count,
      profileName: typeof data.profileName === 'string' ? data.profileName : ''
    };
  }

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

  let _invalidatedCb = null;
  function onExtInvalidated(cb) { _invalidatedCb = cb; }

  function extAlive() {
    try { return !!(typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.id); }
    catch (e) { return false; }
  }

  function handleExtErr(e) {
    if (e && /invalidated|context/i.test(String(e.message || e)) && _invalidatedCb) {
      try { _invalidatedCb(); } catch (_) { /* ignore */ }
    }
  }

  async function storageGet(keys) {
    if (!extAlive()) { handleExtErr({ message: 'invalidated' }); return {}; }
    try { return await chrome.storage.local.get(keys); }
    catch (e) { handleExtErr(e); return {}; }
  }

  async function storageSet(obj) {
    if (!extAlive()) { handleExtErr({ message: 'invalidated' }); return false; }
    try { await chrome.storage.local.set(obj); return true; }
    catch (e) { handleExtErr(e); return false; }
  }

  async function storageRemove(keys) {
    if (!extAlive()) { handleExtErr({ message: 'invalidated' }); return false; }
    try { await chrome.storage.local.remove(keys); return true; }
    catch (e) { handleExtErr(e); return false; }
  }

  global.ZD = {
    ACTIVE_LEVELS, UNKNOWN_RANK, parseActiveRank, rankLabel,
    CITIES, DEGREES, SCALES, EXPERIENCES, OUTSOURCE_COMPANIES,
    AI_PRESETS, DEFAULT_GREETING_PROMPT, DEFAULT_MATCH_PROMPT,
    DEFAULT_SETTINGS: DEFAULT_PROFILE_SETTINGS, DEFAULT_PROFILE_SETTINGS,
    createProfile, normalizeStore, todayKey,
    splitWords, parseSalary, isNonMonthlySalary, renderTemplate, parseAiMatchResponse, cleanGreetingText,
    icon, compareSemver, RULE_KEYS, extractRuleSettings, exportRulesPayload, parseImportedRules,
    extAlive, onExtInvalidated, storageGet, storageSet, storageRemove
  };
})(typeof window !== 'undefined' ? window : self);
