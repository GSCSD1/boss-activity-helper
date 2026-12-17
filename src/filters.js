// 筛选核心引擎（纯函数，支持模糊 / 精确 / 正则匹配、外包内置库、JD 扫描、去重与活跃度判定）
(function (global) {
  const { UNKNOWN_RANK, OUTSOURCE_COMPANIES, parseSalary, isNonMonthlySalary, splitWords } = global.ZD;

  const HUNTER_COMPANY_RE = /猎头|人力资源|劳务|外包|派遣|人才服务|人才市场/;
  const HUNTER_TITLE_RE = /猎头|寻访|招聘顾问|talent\s*partner/i;
  const OUTSOURCE_JD_RE = /外包|驻场|外派|劳务派遣|人力外包|第三方签约|派遣制|项目外派/;
  const AI_MATCH_FAIL_CATEGORY = 'AI匹配分不足';

  const REGEX_CACHE = new Map();
  const MAX_REGEX_CACHE = 200;

  /**
   * 编译单条匹配规则（供正则模式校验与执行）
   * 支持 `/pattern/flags` 或普通表达式，默认不区分大小写；移除 g/y 标志防止 lastIndex 污染
   */
  function compileRegex(pattern) {
    const s = String(pattern || '').trim();
    if (!s) return null;
    if (REGEX_CACHE.has(s)) return REGEX_CACHE.get(s);
    const m = s.match(/^\/(.+)\/([gimsuy]*)$/);
    let re;
    if (m) {
      const flags = (m[2] || 'i').replace(/[gy]/g, '');
      re = new RegExp(m[1], flags);
    } else {
      re = new RegExp(s, 'i');
    }
    if (REGEX_CACHE.size >= MAX_REGEX_CACHE) {
      const firstKey = REGEX_CACHE.keys().next().value;
      REGEX_CACHE.delete(firstKey);
    }
    REGEX_CACHE.set(s, re);
    return re;
  }

  /** 校验正则模式下输入框里所有规则，返回错误列表 */
  function validatePatterns(raw, mode) {
    if (mode !== 'regex') return [];
    const errors = [];
    for (const term of splitWords(raw)) {
      try {
        compileRegex(term);
      } catch (e) {
        errors.push(`「${term}」: ${e.message}`);
      }
    }
    return errors;
  }

  /**
   * 文本匹配：
   * - fuzzy: 子串包含（不区分大小写）
   * - exact: 全等匹配（用于职位名/公司名）；对于长文本 JD，按独立词/标点边界匹配
   * - regex: 正则表达式匹配（非法正则自动降级为不命中，不抛错）
   */
  function matchTerm(text, term, mode, isLongText) {
    const src = String(text || '');
    const t = String(term || '').trim();
    if (!t) return false;
    if (mode === 'regex') {
      try {
        const re = compileRegex(t);
        return re ? re.test(src) : false;
      } catch (e) {
        return false;
      }
    }
    const lowSrc = src.toLowerCase();
    const lowT = t.toLowerCase();
    if (mode === 'exact') {
      if (!isLongText) return lowSrc.trim() === lowT;
      // JD 正文精确词匹配：英文/数字要求前后非字母数字，中文要求完整片段（不被更长中文词包裹时更准确；用正则边界）
      const escaped = lowT.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      if (/^[a-z0-9_+#.-]+$/i.test(lowT)) {
        return new RegExp(`(^|[^a-z0-9_])${escaped}([^a-z0-9_]|$)`, 'i').test(lowSrc);
      }
      return new RegExp(`(^|[\\s,，。.;；:：!！?？()（）【】\\[\\]/、|·-])${escaped}([\\s,，。.;；:：!！?？()（）【】\\[\\]/、|·-]|$)`, 'i').test(lowSrc);
    }
    return lowSrc.includes(lowT);
  }

  function findHit(text, rawTerms, mode, isLongText) {
    const terms = splitWords(rawTerms);
    if (!terms.length) return { hasTerms: false, hit: null };
    const hit = terms.find((t) => matchTerm(text, t, mode, isLongText)) || null;
    return { hasTerms: true, hit };
  }

  function matchOutsourceCompany(company) {
    const c = String(company || '').trim();
    if (!c) return null;
    const low = c.toLowerCase();
    return OUTSOURCE_COMPANIES.find((o) => low.includes(o.toLowerCase())) || null;
  }

  /**
   * 阶段一：列表级基本筛选（无需发详情请求）
   * 返回 { pass: true } 或 { pass: false, category: string, reason: string }
   */
  function evaluateBasic(job, settings, ctx) {
    const s = settings;
    const mode = s.matchMode || 'fuzzy';
    const name = job.name || '';
    const company = job.company || '';
    const seenCompanies = ctx && ctx.seenCompanies;
    const appliedIds = ctx && ctx.appliedIds;

    if (s.excludeContacted) {
      if (job.contacted || (appliedIds && appliedIds.has(job.id))) {
        return { pass: false, category: '已沟通/已投递', reason: '已沟通/已投递' };
      }
    }

    if (s.dedupeCompany && company && seenCompanies && seenCompanies.has(company.toLowerCase())) {
      return { pass: false, category: '同公司去重', reason: `同公司去重(${company})` };
    }

    const inc = findHit(name, s.includeWords, mode, false);
    if (inc.hasTerms && !inc.hit) {
      return { pass: false, category: '职位名不含关键词', reason: '职位名不含关键词' };
    }

    const excJob = findHit(name, s.excludeWords, mode, false);
    if (excJob.hit) {
      return { pass: false, category: '职位排除词', reason: `职位含排除词「${excJob.hit}」` };
    }

    const excCom = findHit(company, s.excludeCompanies, mode, false);
    if (excCom.hit) {
      return { pass: false, category: '排除公司', reason: `排除公司「${excCom.hit}」` };
    }

    if (s.excludeHunter) {
      if (job.proxyJob || HUNTER_COMPANY_RE.test(company) || HUNTER_TITLE_RE.test(job.bossTitle || '')) {
        return { pass: false, category: '猎头/代招', reason: '猎头/代招' };
      }
    }

    if (s.useOutsourceList) {
      const hitOut = matchOutsourceCompany(company);
      if (hitOut) {
        return { pass: false, category: '外包公司', reason: `外包库命中「${hitOut}」` };
      }
    }

    if (s.minSalaryK > 0 || s.maxSalaryK > 0) {
      if (isNonMonthlySalary(job.salary)) {
        return { pass: false, category: '薪资不符', reason: `非月薪(${job.salary})` };
      }
      const sal = parseSalary(job.salary);
      if (sal) {
        if (s.minSalaryK > 0 && sal.min < s.minSalaryK) {
          return { pass: false, category: '薪资不符', reason: `薪资下限(${sal.min}K)<${s.minSalaryK}K` };
        }
        if (s.maxSalaryK > 0 && sal.max > s.maxSalaryK) {
          return { pass: false, category: '薪资不符', reason: `薪资上限(${sal.max}K)>${s.maxSalaryK}K` };
        }
      }
    }

    if (s.degrees && s.degrees.length && job.degree && !s.degrees.includes(job.degree)) {
      return { pass: false, category: '学历不符', reason: `学历(${job.degree})不符` };
    }

    if (s.scales && s.scales.length && job.scale && !s.scales.includes(job.scale)) {
      return { pass: false, category: '规模不符', reason: `规模(${job.scale})不符` };
    }

    if (s.experiences && s.experiences.length && job.exp && !s.experiences.includes(job.exp)) {
      return { pass: false, category: '经验不符', reason: `经验(${job.exp})不符` };
    }

    return { pass: true, category: '', reason: '' };
  }

  /**
   * 是否需要拉取 JD 正文（决定在线职位是否仍需拉详情接口）
   */
  function needsJdText(settings) {
    return !!(
      splitWords(settings.jdIncludeWords).length ||
      splitWords(settings.jdExcludeWords).length ||
      settings.scanJdOutsource ||
      settings.aiMatchEnabled ||
      (settings.workMode === 'apply' && settings.aiGreetingEnabled)
    );
  }

  /**
   * 阶段二：详情级筛选（HR 活跃度 + JD 正文关键词 + JD 外包扫描 + 详情态已沟通）
   */
  function evaluateDetail(job, settings) {
    const s = settings;
    const mode = s.matchMode || 'fuzzy';

    if (s.excludeContacted && job.contacted) {
      return { pass: false, category: '已沟通/已投递', reason: '已沟通过该职位' };
    }

    const rank = job.activeRank == null ? UNKNOWN_RANK : job.activeRank;
    const activeOk = rank <= s.maxActiveRank || (rank === UNKNOWN_RANK && s.keepUnknown);
    if (!activeOk) {
      return {
        pass: false,
        category: rank === UNKNOWN_RANK ? '活跃度未知' : '活跃度不符',
        reason: rank === UNKNOWN_RANK ? '活跃度未知' : `活跃度：${job.activeText || '未知'}`
      };
    }

    const jd = job.jd || '';
    if (jd) {
      if (s.scanJdOutsource) {
        const m = jd.match(OUTSOURCE_JD_RE);
        if (m) {
          return { pass: false, category: 'JD含外包/驻场', reason: `JD含「${m[0]}」` };
        }
      }
      const jdInc = findHit(jd, s.jdIncludeWords, mode, true);
      if (jdInc.hasTerms && !jdInc.hit) {
        return { pass: false, category: 'JD不含关键词', reason: 'JD正文不含关键词' };
      }
      const jdExc = findHit(jd, s.jdExcludeWords, mode, true);
      if (jdExc.hit) {
        return { pass: false, category: 'JD排除词', reason: `JD含排除词「${jdExc.hit}」` };
      }
    }

    return { pass: true, category: '', reason: '' };
  }

  /** BOSS 沟通配额判定（硬上限 vs 120次软提醒） */
  function isHardQuotaLimit(msg) {
    const s = String(msg || '');
    return /已达.*上限|达到.*上限|今日已达|明日再试|明天再试|明天再来|明日再来|休息一下|已用完|还剩\s*0\s*次/.test(s) ||
      (/上限|沟通次数/.test(s) && !/还剩\s*[1-9]\d*\s*次|剩余\s*[1-9]\d*\s*次/.test(s));
  }

  function isSoftQuotaReminder(msg, info) {
    const s = String(msg || '');
    if (isHardQuotaLimit(s)) return false;
    if (/还剩\s*[1-9]\d*\s*次|剩余\s*[1-9]\d*\s*次/.test(s)) return true;
    if (/开聊提醒/.test(s) && (!info || info.blockLevel === 0 || info.blockLevel == null)) return true;
    return false;
  }

  function extractApplyDialogInfo(json) {
    const zp = (json && json.zpData) || {};
    const biz = zp.bizData || {};
    const dlg = biz.chatRemindDialog || zp.chatRemindDialog || biz.dialog || zp.dialog || null;
    const parts = [
      json && json.message,
      dlg && dlg.title,
      dlg && dlg.subTitle,
      dlg && dlg.content,
      dlg && dlg.desc,
      zp.toast,
      zp.stateDesc,
      zp.limitTips
    ].filter((x) => typeof x === 'string' && x.trim());
    const fullText = parts.join(' ');
    const blockLevel = dlg && dlg.blockLevel != null ? Number(dlg.blockLevel) : null;
    return { dlg, fullText, blockLevel };
  }

  /** 对通过筛选的职位列表进行排序（活跃度优先 / AI评分优先 / 薪资上限优先） */
  function sortPassedJobs(list, sortBy = 'active') {
    const arr = [...(list || [])];
    if (sortBy === 'ai') {
      arr.sort((a, b) => {
        const sa = a.aiScore == null ? -1 : a.aiScore;
        const sb = b.aiScore == null ? -1 : b.aiScore;
        if (sb !== sa) return sb - sa;
        return (a.activeRank ?? UNKNOWN_RANK) - (b.activeRank ?? UNKNOWN_RANK);
      });
    } else if (sortBy === 'salary') {
      arr.sort((a, b) => {
        const pa = parseSalary(a.salary);
        const pb = parseSalary(b.salary);
        const ma = pa ? pa.max : -1;
        const mb = pb ? pb.max : -1;
        if (mb !== ma) return mb - ma;
        return (a.activeRank ?? UNKNOWN_RANK) - (b.activeRank ?? UNKNOWN_RANK);
      });
    } else {
      arr.sort((a, b) => (a.activeRank ?? UNKNOWN_RANK) - (b.activeRank ?? UNKNOWN_RANK));
    }
    return arr;
  }

  global.ZDFilters = {
    HUNTER_COMPANY_RE, HUNTER_TITLE_RE, OUTSOURCE_JD_RE, AI_MATCH_FAIL_CATEGORY,
    compileRegex, validatePatterns, matchTerm, matchOutsourceCompany,
    evaluateBasic, evaluateDetail, needsJdText,
    isHardQuotaLimit, isSoftQuotaReminder, extractApplyDialogInfo, sortPassedJobs
  };
})(typeof window !== 'undefined' ? window : self);
