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
