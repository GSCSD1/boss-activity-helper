// 单元测试：common.js + filters.js 的全部纯函数逻辑
// 运行：node --test tests/unit.test.js
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ctx = { window: {} };
ctx.self = ctx.window;
vm.createContext(ctx);
vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'src', 'common.js'), 'utf8'), ctx);
vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'src', 'filters.js'), 'utf8'), ctx);
const ZD = ctx.window.ZD;
const F = ctx.window.ZDFilters;

test('parseActiveRank 识别所有活跃度文案', () => {
  const cases = {
    '在线': 0, 'HR在线': 0, '刚刚活跃': 1, '今日活跃': 2, '3小时前活跃': 2, '10分钟前活跃': 2,
    '3日内活跃': 3, '三日内活跃': 3, '昨日活跃': 3,
    '本周活跃': 4, '7日内活跃': 4, '一周内活跃': 4,
    '2周内活跃': 5, '本月活跃': 6, '一个月内活跃': 6, '2月内活跃': 7, '2个月内活跃': 7,
    '3月内活跃': 8, '近半年活跃': 9, '半年内活跃': 9, '半年前活跃': 10, '一年前活跃': 10,
    '': 99, '未知': 99, null: 99
  };
  for (const [text, rank] of Object.entries(cases)) {
    assert.strictEqual(ZD.parseActiveRank(text === 'null' ? null : text), rank, `"${text}" 应为 ${rank}`);
  }
});

test('等级表与解析一致', () => {
  for (const l of ZD.ACTIVE_LEVELS) {
    assert.strictEqual(ZD.parseActiveRank(l.label), l.rank, l.label);
    assert.strictEqual(ZD.rankLabel(l.rank), l.label);
  }
});

test('parseSalary', () => {
  assert.deepStrictEqual({ ...ZD.parseSalary('15-25K·13薪') }, { min: 15, max: 25 });
  assert.deepStrictEqual({ ...ZD.parseSalary('8-12k') }, { min: 8, max: 12 });
  assert.deepStrictEqual({ ...ZD.parseSalary('1.5-2万') }, { min: 15, max: 20 });
  assert.strictEqual(ZD.parseSalary('150-200元/天'), null);
  assert.strictEqual(ZD.parseSalary('面议'), null);
});

test('splitWords 支持逗号/分号/换行并保留词组内空格', () => {
  assert.deepStrictEqual([...ZD.splitWords('实习，React Native, 兼职;外包\nNode JS')], ['实习', 'React Native', '兼职', '外包', 'Node JS']);
  assert.deepStrictEqual([...ZD.splitWords('')], []);
});

test('normalizeStore 兼容旧版单一 settings 迁移到多方案', () => {
  const n = ZD.normalizeStore({ zdtd_settings: { keyword: 'Java', maxActiveRank: 1 } });
  assert.strictEqual(n.profiles.length, 1);
  assert.strictEqual(n.activeProfileId, n.profiles[0].id);
  assert.strictEqual(n.profiles[0].settings.keyword, 'Java');
  assert.strictEqual(n.profiles[0].settings.maxActiveRank, 1);
  assert.strictEqual(n.profiles[0].settings.excludeContacted, true);
  assert.strictEqual(n.profiles[0].settings.excludeWords, '实习');
});

test('parseAiMatchResponse 支持标准 JSON、DeepSeek-R1 <think> 和纯文本回退', () => {
  const r1 = ZD.parseAiMatchResponse('<think>思考过程...</think>\n{"score": 88, "reason": "Vue3和性能经验匹配"}');
  assert.strictEqual(r1.score, 88);
  assert.strictEqual(r1.reason, 'Vue3和性能经验匹配');
  const r2 = ZD.parseAiMatchResponse('综合评估匹配度：76分，技术栈贴合');
  assert.strictEqual(r2.score, 76);
  const g = ZD.cleanGreetingText('<think>draft</think>\n"您好，看到贵司前端岗位很感兴趣！"');
  assert.strictEqual(g, '您好，看到贵司前端岗位很感兴趣！');
});

test('matchTerm 支持 fuzzy / exact / regex 三种模式且非法正则不崩溃', () => {
  // fuzzy
  assert.strictEqual(F.matchTerm('高级前端开发工程师', '前端', 'fuzzy', false), true);
  // exact (short text)
  assert.strictEqual(F.matchTerm('高级前端开发工程师', '前端', 'exact', false), false);
  assert.strictEqual(F.matchTerm('前端开发', '前端开发', 'exact', false), true);
  // exact (long JD text word boundary)
  assert.strictEqual(F.matchTerm('熟悉 JavaScript 和 Vue3 开发', 'Java', 'exact', true), false);
  assert.strictEqual(F.matchTerm('熟悉 Java 和 SpringBoot 开发', 'Java', 'exact', true), true);
  // regex
  assert.strictEqual(F.matchTerm('高级前端工程师', '^(资深|高级)前端', 'regex', false), true);
  assert.strictEqual(F.matchTerm('初级前端工程师', '^(资深|高级)前端', 'regex', false), false);
  assert.strictEqual(F.matchTerm('测试文本', '[非法正则(', 'regex', false), false);
  assert.strictEqual(F.validatePatterns('[非法正则(', 'regex').length, 1);
});

test('evaluateBasic 覆盖外包库、猎头、已沟通、同公司去重、薪资/规模/经验/学历', () => {
  const base = {
    ...ZD.DEFAULT_PROFILE_SETTINGS,
    excludeHunter: true,
    useOutsourceList: true,
    excludeCompanies: '',
    minSalaryK: 15,
    maxSalaryK: 30,
    scales: ['100-499人'],
    experiences: ['3-5年'],
    degrees: ['本科'],
    dedupeCompany: true
  };
  const okJob = { id: 'j1', name: '前端开发', company: '极客科技', salary: '20-28K', scale: '100-499人', exp: '3-5年', degree: '本科' };
  const runCtx = { seenCompanies: new Set(), appliedIds: new Set(['applied_1']) };

  assert.strictEqual(F.evaluateBasic(okJob, base, runCtx).pass, true);
  // 外包库命中
  assert.strictEqual(F.evaluateBasic({ ...okJob, company: '中软国际科技服务有限公司' }, base, runCtx).category, '外包公司');
  // 猎头代招
  assert.strictEqual(F.evaluateBasic({ ...okJob, proxyJob: true }, base, runCtx).category, '猎头/代招');
  assert.strictEqual(F.evaluateBasic({ ...okJob, bossTitle: '高级寻访顾问' }, base, runCtx).category, '猎头/代招');
  // 已投递/已沟通
  assert.strictEqual(F.evaluateBasic({ ...okJob, id: 'applied_1' }, base, runCtx).category, '已沟通/已投递');
  assert.strictEqual(F.evaluateBasic({ ...okJob, contacted: true }, base, runCtx).category, '已沟通/已投递');
  // 同公司去重
  runCtx.seenCompanies.add('极客科技');
  assert.strictEqual(F.evaluateBasic(okJob, base, runCtx).category, '同公司去重');
  runCtx.seenCompanies.clear();
  // 薪资上下限 & 属性
  assert.strictEqual(F.evaluateBasic({ ...okJob, salary: '8-12K' }, base, runCtx).category, '薪资不符');
  assert.strictEqual(F.evaluateBasic({ ...okJob, salary: '35-50K' }, base, runCtx).category, '薪资不符');
  assert.strictEqual(F.evaluateBasic({ ...okJob, salary: '15-21K' }, { ...base, minSalaryK: 0, maxSalaryK: 15 }, runCtx).category, '薪资不符');
  assert.strictEqual(F.evaluateBasic({ ...okJob, salary: '12-17K' }, { ...base, minSalaryK: 0, maxSalaryK: 15 }, runCtx).category, '薪资不符');
  assert.strictEqual(F.evaluateBasic({ ...okJob, salary: '3-6K' }, { ...base, minSalaryK: 5, maxSalaryK: 15 }, runCtx).category, '薪资不符');
  assert.strictEqual(F.evaluateBasic({ ...okJob, salary: '5-15K' }, { ...base, minSalaryK: 5, maxSalaryK: 15 }, runCtx).pass, true);
  assert.strictEqual(F.evaluateBasic({ ...okJob, salary: '10-15K' }, { ...base, minSalaryK: 0, maxSalaryK: 15 }, runCtx).pass, true);
  assert.strictEqual(F.evaluateBasic({ ...okJob, salary: '200-400元/天' }, base, runCtx).category, '薪资不符');
  assert.strictEqual(F.evaluateBasic({ ...okJob, salary: '50-80元/时' }, base, runCtx).category, '薪资不符');
  assert.strictEqual(F.evaluateBasic({ ...okJob, salary: '200-400元/天' }, { ...base, minSalaryK: 0, maxSalaryK: 0 }, runCtx).pass, true);
  assert.strictEqual(F.evaluateBasic({ ...okJob, scale: '0-20人' }, base, runCtx).category, '规模不符');
  assert.strictEqual(F.evaluateBasic({ ...okJob, exp: '1-3年' }, base, runCtx).category, '经验不符');
  assert.strictEqual(F.evaluateBasic({ ...okJob, degree: '大专' }, base, runCtx).category, '学历不符');
});

test('evaluateDetail 覆盖活跃度、JD外包扫描、JD包含/排除词', () => {
  const s = { ...ZD.DEFAULT_PROFILE_SETTINGS, maxActiveRank: 3, scanJdOutsource: true, jdIncludeWords: 'Vue,React', jdExcludeWords: '大小周,出差' };
  const ok = { activeRank: 2, activeText: '今日活跃', jd: '负责公司核心前端 Vue3 开发，双休弹性打卡' };
  assert.strictEqual(F.evaluateDetail(ok, s).pass, true);
  assert.strictEqual(F.evaluateDetail({ ...ok, activeRank: 6, activeText: '本月活跃' }, s).category, '活跃度不符');
  assert.strictEqual(F.evaluateDetail({ ...ok, jd: '需驻场客户方开发 Vue3 项目' }, s).category, 'JD含外包/驻场');
  assert.strictEqual(F.evaluateDetail({ ...ok, jd: '使用 Vue3 开发，接受大小周' }, s).category, 'JD排除词');
  assert.strictEqual(F.evaluateDetail({ ...ok, jd: '纯 Angular 维护岗位' }, s).category, 'JD不含关键词');
});

test('storage helpers 在扩展上下文失效时不抛异常并触发回调', async () => {
  let warned = 0;
  ZD.onExtInvalidated(() => { warned++; });
  assert.strictEqual(ZD.extAlive(), false);
  const g = await ZD.storageGet('k');
  const s = await ZD.storageSet({ k: 1 });
  const r = await ZD.storageRemove('k');
  assert.deepStrictEqual({ ...g }, {});
  assert.strictEqual(s, false);
  assert.strictEqual(r, false);
  assert.ok(warned >= 1);
});

test('compareSemver 正确比较语义化版本号', () => {
  assert.strictEqual(ZD.compareSemver('0.2.2', '0.2.1'), 1);
  assert.strictEqual(ZD.compareSemver('v0.10.0', '0.2.9'), 1);
  assert.strictEqual(ZD.compareSemver('v1.0.0', '1.0.0'), 0);
  assert.strictEqual(ZD.compareSemver('0.2.1', '0.2.2'), -1);
});

test('默认筛选规则与 JSON 规则导出/导入校验', () => {
  const def = ZD.DEFAULT_PROFILE_SETTINGS;
  assert.strictEqual(def.maxActiveRank, 3);
  assert.strictEqual(def.excludeWords, '实习');
  assert.strictEqual(def.excludeCompanies, '外企德科,科锐国际,万宝盛华,勇冠睿智,南京朗钧企业管理,神州锐达数字能源,某');
  assert.strictEqual(def.minSalaryK, 8);
  assert.deepStrictEqual([...def.scales], ['0-20人', '20-99人', '100-499人', '500-999人', '1000-9999人']);
  assert.strictEqual(def.excludeHunter, false);
  assert.strictEqual(def.useOutsourceList, false);
  assert.strictEqual(def.scanJdOutsource, false);
  assert.strictEqual(def.excludeContacted, true);
  assert.strictEqual(def.maxJobs, 300);

  const exported = ZD.exportRulesPayload({ ...def, aiApiKey: 'sk-secret', resumeText: '机密简历' }, '我的方案');
  assert.strictEqual(exported.type, 'boss-activity-helper-rules');
  assert.strictEqual('aiApiKey' in exported.rules, false);
  assert.strictEqual('resumeText' in exported.rules, false);

  const parsed = ZD.parseImportedRules(JSON.stringify(exported));
  assert.strictEqual(parsed.ok, true);
  assert.strictEqual(parsed.rules.minSalaryK, 8);
  assert.strictEqual(parsed.rules.maxJobs, 300);

  const plain = ZD.parseImportedRules('{"excludeCompanies":"A,B","minSalaryK":18,"scales":["20-99人","非法规模"],"aiApiKey":"should-ignore"}');
  assert.strictEqual(plain.ok, true);
  assert.strictEqual(plain.rules.excludeCompanies, 'A,B');
  assert.deepStrictEqual([...plain.rules.scales], ['20-99人']);
  assert.strictEqual('aiApiKey' in plain.rules, false);

  assert.strictEqual(ZD.parseImportedRules('{bad json').ok, false);
  assert.strictEqual(ZD.parseImportedRules('{"unknown":1}').ok, false);
});

test('parseActiveRank 与 parseSalary 覆盖扩展文案格式', () => {
  assert.strictEqual(ZD.parseActiveRank('2天前活跃'), 3);
  assert.strictEqual(ZD.parseActiveRank('5天前活跃'), 4);
  assert.strictEqual(ZD.parseActiveRank('10天前活跃'), 5);
  assert.strictEqual(ZD.parseActiveRank('20天前活跃'), 6);
  assert.strictEqual(ZD.parseActiveRank('5个月内活跃'), 9);

  assert.deepStrictEqual({ ...ZD.parseSalary('8000-12000元/月') }, { min: 8, max: 12 });
  assert.deepStrictEqual({ ...ZD.parseSalary('12~18千') }, { min: 12, max: 18 });
  assert.deepStrictEqual({ ...ZD.parseSalary('25-15K') }, { min: 15, max: 25 });
  assert.strictEqual(ZD.parseSalary('300元/日'), null);
});

test('compileRegex 移除 g/y 状态标志，连续调用不发生 lastIndex 抖动', () => {
  for (let i = 0; i < 6; i++) {
    assert.strictEqual(F.matchTerm('高级前端工程师', '/前端/gi', 'regex', false), true, `第 ${i + 1} 次应稳定命中`);
  }
  assert.strictEqual(ZD.escapeRegex('某某科技(北京) [研发]+'), '某某科技\\(北京\\) \\[研发\\]\\+');
  assert.strictEqual(ZD.sanitizeFilename('C++/Rust:后端*开发?'), 'C++_Rust_后端_开发');
  assert.strictEqual(ZD.escapeHtml('<script>"a&b\'</script>'), '&lt;script&gt;&quot;a&amp;b&#39;&lt;/script&gt;');
});

test('sanitizeSettings 与 normalizeStore 对异常/越界/损坏数据自动容错修复', () => {
  const s = ZD.sanitizeSettings({
    maxActiveRank: 999,
    minSalaryK: -10,
    delayMin: 100,
    delayMax: 50,
    applyDelayMin: 5000,
    applyDelayMax: 2000,
    matchMode: 'invalid',
    workMode: 'hacked',
    aiMatchMinScore: 150,
    scales: ['20-99人', '20-99人', '非法规模'],
    maxJobs: NaN
  });
  assert.strictEqual(s.maxActiveRank, 10);
  assert.strictEqual(s.minSalaryK, 0);
  assert.strictEqual(s.delayMin, 300);
  assert.strictEqual(s.delayMax, 300);
  assert.strictEqual(s.applyDelayMin, 5000);
  assert.strictEqual(s.applyDelayMax, 5000);
  assert.strictEqual(s.matchMode, 'fuzzy');
  assert.strictEqual(s.workMode, 'filter');
  assert.strictEqual(s.aiMatchMinScore, 100);
  assert.deepStrictEqual([...s.scales], ['20-99人']);
  assert.strictEqual(s.maxJobs, ZD.DEFAULT_PROFILE_SETTINGS.maxJobs);

  const recovered = ZD.normalizeStore({ zdtd_profiles: [null, 'bad', {}], zdtd_active_profile: 'nonexistent' });
  assert.strictEqual(recovered.profiles.length, 1);
  assert.strictEqual(recovered.activeProfileId, recovered.profiles[0].id);
});

test('pruneCache 与 pruneAppliedMap 正确裁剪过期项、超长 JD 与超量 LRU 条目', () => {
  const now = 1_000_000_000;
  const raw = {
    expiredKnown: { text: '在线', jd: 'a', t: now - 5 * 60 * 60 * 1000 },
    expiredUnknown: { text: '', jd: '', t: now - 40 * 60 * 1000 },
    oldValid: { text: '今日活跃', jd: 'x'.repeat(4000), t: now - 10000 },
    newerValid: { text: '在线', jd: 'ok', t: now - 1000 },
    newestValid: { text: '刚刚活跃', jd: 'ok2', t: now - 100 }
  };
  const pruned = ZD.pruneCache(raw, { maxEntries: 2, maxJdLen: 100, now });
  assert.deepStrictEqual(Object.keys(pruned).sort(), ['newerValid', 'newestValid']);
  const prunedAll = ZD.pruneCache(raw, { maxEntries: 10, maxJdLen: 100, now });
  assert.strictEqual(prunedAll.oldValid.jd.length, 100);
  assert.strictEqual('expiredKnown' in prunedAll, false);
  assert.strictEqual('expiredUnknown' in prunedAll, false);

  const applied = ZD.pruneAppliedMap({ a: 1, b: 5, c: 3, d: 2 }, 2);
  assert.deepStrictEqual(Object.keys(applied).sort(), ['b', 'c']);
});

test('BOSS 沟通配额判定准确区分 120 次软提醒与 150 次真上限', () => {
  const softJson = {
    code: 1,
    message: '开聊提醒',
    zpData: { bizData: { chatRemindDialog: { title: '温馨提示', content: '您今天已与120位BOSS沟通，还剩30次沟通机会哦', blockLevel: 0 } } }
  };
  const softInfo = F.extractApplyDialogInfo(softJson);
  assert.strictEqual(F.isHardQuotaLimit(softInfo.fullText), false);
  assert.strictEqual(F.isSoftQuotaReminder(softInfo.fullText, softInfo), true);

  const hardJson = {
    code: 1,
    message: '开聊提醒',
    zpData: { bizData: { chatRemindDialog: { title: '您已达到沟通上限', content: '您今天已与150位BOSS沟通，休息一下，明天再来吧～', blockLevel: 1 } } }
  };
  const hardInfo = F.extractApplyDialogInfo(hardJson);
  assert.strictEqual(F.isHardQuotaLimit(hardInfo.fullText), true);
  assert.strictEqual(F.isSoftQuotaReminder(hardInfo.fullText, hardInfo), false);
  assert.strictEqual(F.isHardQuotaLimit('您今天还剩0次沟通机会'), true);
});

test('sortPassedJobs 支持活跃度 / 薪资上限 / AI 评分排序，summarizeActiveRules 生成规则摘要', () => {
  const list = [
    { id: 'a', activeRank: 3, salary: '30-50K', aiScore: 70 },
    { id: 'b', activeRank: 0, salary: '15-20K', aiScore: 85 },
    { id: 'c', activeRank: 2, salary: '20-35K', aiScore: 95 }
  ];
  assert.deepStrictEqual([...F.sortPassedJobs(list, 'active').map((x) => x.id)], ['b', 'c', 'a']);
  assert.deepStrictEqual([...F.sortPassedJobs(list, 'salary').map((x) => x.id)], ['a', 'c', 'b']);
  assert.deepStrictEqual([...F.sortPassedJobs(list, 'ai').map((x) => x.id)], ['c', 'b', 'a']);

  const pills = ZD.summarizeActiveRules({ ...ZD.DEFAULT_PROFILE_SETTINGS, excludeHunter: true, aiMatchEnabled: true, aiMatchMinScore: 80 });
  assert.ok(pills.some((p) => p.label.includes('3日内')));
  assert.ok(pills.some((p) => p.label.includes('拦截:猎头')));
  assert.ok(pills.some((p) => p.label === 'AI ≥80分'));
});

test('parseAiMatchResponse 兼容 Markdown JSON 代码块与边界分数', () => {
  const fenced = ZD.parseAiMatchResponse('```json\n{"score": 108, "reason": "非常匹配"}\n```');
  assert.strictEqual(fenced.score, 100);
  assert.strictEqual(fenced.reason, '非常匹配');
});

test('parseAiReplies 解析 JSON 数组、对象包裹与编号列表', () => {
  assert.deepStrictEqual(
    [...ZD.parseAiReplies('["您好，方便约个时间聊聊吗？", "我对这个岗位很感兴趣，方便发简历吗？"]')],
    ['您好，方便约个时间聊聊吗？', '我对这个岗位很感兴趣，方便发简历吗？']
  );
  assert.deepStrictEqual(
    [...ZD.parseAiReplies('```json\n{"replies":["第一条回复内容","第二条回复内容","第三条回复内容"]}\n```')],
    ['第一条回复内容', '第二条回复内容', '第三条回复内容']
  );
  assert.deepStrictEqual(
    [...ZD.parseAiReplies('1. 您好，我做过类似的中台项目。\n2、方便约个时间详细聊聊吗？\n（3）我的到岗时间是一周内。')],
    ['您好，我做过类似的中台项目。', '方便约个时间详细聊聊吗？', '我的到岗时间是一周内。']
  );
  assert.deepStrictEqual([...ZD.parseAiReplies('')], []);
  assert.deepStrictEqual([...ZD.parseAiReplies('好的，收到')], ['好的，收到']);
});

test('parseAiReplies 去重、去引号并限制条数', () => {
  const list = ZD.parseAiReplies('["“同一条回复”","同一条回复","第三条","第四条","第五条","第六条"]', 3);
  assert.deepStrictEqual([...list], ['同一条回复', '第三条', '第四条']);
  assert.strictEqual(ZD.DEFAULT_PROFILE_SETTINGS.aiReplyEnabled, true);
  assert.strictEqual(ZD.DEFAULT_PROFILE_SETTINGS.aiReplyStyle, 'warm');
  assert.ok(ZD.DEFAULT_REPLY_PROMPT.includes('{{chat}}'));
  assert.ok(ZD.REPLY_STYLES.some((x) => x.value === 'pro'));
});

test('sanitizeSettings 规范化聊天回复助手配置', () => {
  const s = ZD.sanitizeSettings({
    aiReplyEnabled: 1,
    aiReplyStyle: 'unknown',
    aiReplyExtraPrompt: 'x'.repeat(500),
    aiReplyPrompt: ''
  });
  assert.strictEqual(s.aiReplyEnabled, true);
  assert.strictEqual(s.aiReplyStyle, 'warm');
  assert.strictEqual(s.aiReplyExtraPrompt.length, 300);
  assert.strictEqual(s.aiReplyPrompt, ZD.DEFAULT_REPLY_PROMPT);
  assert.strictEqual(ZD.sanitizeSettings({ aiReplyStyle: 'pro' }).aiReplyStyle, 'pro');
  assert.strictEqual(ZD.sanitizeSettings({ aiReplyPrompt: 'y'.repeat(5000) }).aiReplyPrompt.length, 4000);
});

test('城市分组数据覆盖 6 大页签、15 个热门城市与 BOSS cityGroup 动态解析', () => {
  assert.strictEqual(ZD.HOT_CITIES.length, 15);
  assert.deepStrictEqual(
    [...ZD.HOT_CITIES].map(([n]) => n),
    ['全国', '北京', '上海', '广州', '深圳', '杭州', '天津', '西安', '苏州', '武汉', '厦门', '长沙', '成都', '郑州', '重庆']
  );
  assert.deepStrictEqual(
    [...ZD.CITY_TABS].map((t) => t.label),
    ['热门城市', 'ABCDE', 'FGHJ', 'KLMN', 'PQRST', 'WXYZ']
  );
  assert.ok(ZD.CITIES.length >= 360);
  assert.strictEqual(ZD.getCityName('100010000'), '全国');
  assert.strictEqual(ZD.getCityName('101070300'), '鞍山');
  assert.strictEqual(ZD.getCityName('101280700'), '珠海');

  const parsed = ZD.parseBossCityGroupMap({
    zpData: {
      cityGroup: [
        { firstChar: 'A', cityList: [{ name: '鞍山', code: 101070300 }, { name: '测试新城', code: 199990100 }] }
      ]
    }
  });
  assert.deepStrictEqual([...parsed.extra].map((x) => [x[0], x[1]]), [['测试新城', '199990100']]);
  assert.deepStrictEqual([...parsed.byLetter.A].map((x) => [x[0], x[1]]), [['测试新城', '199990100']]);
});

test('parseBossBlockUntil 与 humanDelayMs 正确解析解封时间与拟人节律', () => {
  const now = new Date(2026, 11, 17, 14, 30, 0).getTime();
  const ts1 = ZD.parseBossBlockUntil('将于 2026-12-17 16:35 恢复正常', now);
  assert.strictEqual(ts1, new Date(2026, 11, 17, 16, 35, 0).getTime());
  const ts2 = ZD.parseBossBlockUntil('将于 16:35 恢复正常', now);
  assert.strictEqual(ts2, new Date(2026, 11, 17, 16, 35, 0).getTime());
  assert.strictEqual(ZD.parseBossBlockUntil('正常页面内容', now), 0);
  const d = ZD.humanDelayMs(6000, 14000, { allowLongPause: false, loadFactor: 1.5 });
  assert.ok(d >= 9000 && d <= 21000);
  const eqSamples = new Set(Array.from({ length: 24 }, () => ZD.humanDelayMs(4000, 4000, { allowLongPause: false })));
  assert.ok(eqSamples.size > 1, 'min === max 时也应产生随机抖动');
  const thSamples = Array.from({ length: 30 }, () => ZD.nextRandomThreshold(15, { minRatio: 0.7, maxRatio: 1.3, min: 3 }));
  assert.ok(thSamples.every((n) => n >= 10 && n <= 20));
  assert.ok(new Set(thSamples).size > 1, '动态批次阈值应随抽签变化');
  const cdSamples = Array.from({ length: 20 }, () => ZD.jitterCooldownMs(20, { minRatio: 0.7, maxRatio: 1.35, minSec: 3, maxSec: 120 }));
  assert.ok(cdSamples.every((ms) => ms >= 14000 && ms <= 28000));
  assert.ok(cdSamples.some((ms) => ms % 1000 !== 0), '随机冷却应包含毫秒级尾数');
});
