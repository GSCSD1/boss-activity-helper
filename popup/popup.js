const {
  ACTIVE_THEME, DEFAULT_PROFILE_SETTINGS, ACTIVE_LEVELS, CITIES, getCityName, buildCityOptionsHtml, mountCityDialog,
  normalizeStore, sanitizeSettings, splitWords, todayKey, escapeHtml, getExtVersion, icon
} = window.ZD;
document.documentElement.dataset.theme = ACTIVE_THEME || 'monochrome';
const { validatePatterns } = window.ZDFilters || { validatePatterns: () => [] };
const $ = (id) => document.getElementById(id);
const esc = escapeHtml;

$('icoSearch').innerHTML = icon('briefcase', 17);
$('icoFilter').innerHTML = icon('sliders', 17);
$('icoProfile').innerHTML = icon('layers', 16);
$('resetDaily').innerHTML = icon('reset', 14);
$('searchIcon').innerHTML = icon('search', 16);
$('goIcon').innerHTML = icon('play', 15);
$('saveIcon').innerHTML = icon('checkCircle', 14);
const bLogo = document.querySelector('.brand-logo');
if (bLogo) bLogo.addEventListener('error', () => { bLogo.style.display = 'none'; });

const SEARCH_BASE = 'https://www.zhipin.com/web/geek/jobs';
let profiles = [];
let activeProfileId = '';
let activeAccountKey = 'default';
let activeAccountName = '';
let todayApplyCount = 0;
let extraCitiesCache = [];

function syncCityLabel(code) {
  const lbl = $('cityLabel');
  const btn = $('cityBtn');
  if (!lbl || !btn) return;
  const name = getCityName(code, extraCitiesCache);
  lbl.textContent = name;
  btn.title = `工作城市：${name}（点击切换）`;
}

const cityPicker = mountCityDialog($('cityDialog'), {
  getSelectedCode: () => $('city').value,
  getTrigger: () => $('cityBtn'),
  onSelect: (code) => {
    if (![...$('city').options].some((o) => o.value === code)) {
      $('city').add(new Option(getCityName(code, extraCitiesCache), code));
    }
    $('city').value = code;
    syncCityLabel(code);
    $('city').dispatchEvent(new Event('change', { bubbles: true }));
  }
});
if ($('cityBtn')) $('cityBtn').onclick = () => cityPicker && cityPicker.open();
$('city').addEventListener('change', () => syncCityLabel($('city').value));

function setMsg(text, ok) {
  const el = $('msg');
  if (!el) return;
  el.textContent = text || '';
  el.title = text || '';
  el.className = ok ? 'ok' : '';
}

function fillOptions(extraCities) {
  const cur = $('city').value;
  $('city').innerHTML = buildCityOptionsHtml(extraCities);
  if (cur && [...$('city').options].some((o) => o.value === cur)) $('city').value = cur;
  $('maxActiveRank').innerHTML = ACTIVE_LEVELS
    .map((l) => `<option value="${l.rank}">${l.rank === 0 ? '仅在线' : l.rank === 10 ? '含半年前活跃' : l.label + '及以上'}</option>`).join('');
}

function activeProfile() {
  return profiles.find((p) => p.id === activeProfileId) || profiles[0];
}

function renderProfileSelect() {
  $('profileSel').innerHTML = profiles
    .map((p) => `<option value="${esc(p.id)}"${p.id === activeProfileId ? ' selected' : ''}>${esc(p.name)}</option>`)
    .join('');
}

function renderTodayBadge(limit) {
  const lim = limit || DEFAULT_PROFILE_SETTINGS.dailyApplyLimit;
  $('accountName').textContent = activeAccountName;
  $('accountName').title = activeAccountName;
  $('todayBadge').textContent = `今日投递 ${todayApplyCount} / ${lim}`;
  $('dailyProgress').max = lim;
  $('dailyProgress').value = todayApplyCount;
}

const wordFields = [$('includeWords'), $('excludeWords'), $('jdExcludeWords')];

// 单行输入框会吞掉换行符。保留换行分隔的关键词，并把光标放到粘贴内容末尾。
for (const field of wordFields) {
  field.addEventListener('paste', (event) => {
    const text = event.clipboardData?.getData('text/plain') || '';
    if (!/[\r\n]/.test(text)) return;
    event.preventDefault();
    const words = text.split(/[\r\n]+/).map((v) => v.trim()).filter(Boolean);
    if (!words.length) return;
    field.setRangeText(words.join('，'), field.selectionStart, field.selectionEnd, 'end');
    field.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

function updateWordFields(mode, focusError = false) {
  let firstError;
  for (const field of wordFields) {
    const count = splitWords(field.value).length;
    field.labels[0].dataset.count = count ? `${count} 项` : '';
    const [error] = validatePatterns(field.value, mode);
    field.setAttribute('aria-invalid', String(!!error));
    if (error && !firstError) {
      firstError = field;
      setMsg(`「${field.labels[0].textContent}」中的正则表达式有误，请检查括号和转义符`, false);
      $('msg').title = error;
    }
  }
  if (!firstError && $('msg').textContent.includes('正则表达式有误')) setMsg('');
  if (focusError && firstError) firstError.focus();
  return !firstError;
}

function renderMode() {
  const isApply = $('workMode').value === 'apply';
  document.body.classList.toggle('is-apply', isApply);
  $('goLabel').textContent = isApply ? '搜索并自动投递' : '搜索并筛选';
  $('current').textContent = isApply ? '在当前页自动投递' : '在当前页筛选';
  $('tip').textContent = isApply
    ? '将自动向符合条件的职位打招呼'
    : '在 BOSS 工作台设置更多筛选条件';
}

function applyForm(s) {
  setMsg('');
  $('saveLabel').textContent = '设置自动保存';
  $('profileSel').title = activeProfile().name;
  $('keyword').value = s.keyword || '';
  if (![...$('city').options].some((o) => o.value === s.city)) {
    $('city').add(new Option(getCityName(s.city, extraCitiesCache), s.city));
  }
  $('city').value = s.city;
  syncCityLabel(s.city);
  $('maxActiveRank').value = String(s.maxActiveRank);
  $('workMode').value = s.workMode === 'apply' ? 'apply' : 'filter';
  $('matchMode').value = ['fuzzy', 'exact', 'regex'].includes(s.matchMode) ? s.matchMode : 'fuzzy';
  $('excludeHunter').checked = !!s.excludeHunter;
  $('useOutsourceList').checked = !!s.useOutsourceList;
  $('excludeContacted').checked = !!s.excludeContacted;
  $('hideUnmatched').checked = !!s.hideUnmatched;
  $('minSalaryK').value = s.minSalaryK || '';
  // 工作台支持多行关键词。换成单行显示时保留词条边界。
  for (const field of wordFields) {
    field.value = (s[field.id] || '').replace(/[\r\n]+/g, '，');
  }
  $('maxJobs').value = s.maxJobs;
  $('delayMin').value = s.delayMin;
  $('delayMax').value = s.delayMax;
  renderMode();
  renderTodayBadge(s.dailyApplyLimit);
  updateWordFields(s.matchMode);
}

function readIntoActive() {
  const prof = activeProfile();
  const base = { ...DEFAULT_PROFILE_SETTINGS, ...(prof ? prof.settings : {}) };
  const num = (id, def, min) => {
    const v = Number($(id).value);
    if (!Number.isFinite(v) || $(id).value === '') return def;
    return min != null ? Math.max(min, v) : v;
  };
  const dmin = num('delayMin', DEFAULT_PROFILE_SETTINGS.delayMin, 300);
  const dmax = Math.max(dmin, num('delayMax', DEFAULT_PROFILE_SETTINGS.delayMax, 300));
  const next = sanitizeSettings({
    ...base,
    keyword: $('keyword').value.trim(),
    city: $('city').value,
    maxActiveRank: Number($('maxActiveRank').value),
    workMode: $('workMode').value,
    matchMode: $('matchMode').value,
    excludeHunter: $('excludeHunter').checked,
    useOutsourceList: $('useOutsourceList').checked,
    excludeContacted: $('excludeContacted').checked,
    hideUnmatched: $('hideUnmatched').checked,
    minSalaryK: num('minSalaryK', 0, 0),
    includeWords: $('includeWords').value,
    excludeWords: $('excludeWords').value,
    jdExcludeWords: $('jdExcludeWords').value,
    maxJobs: num('maxJobs', DEFAULT_PROFILE_SETTINGS.maxJobs, 1),
    delayMin: dmin,
    delayMax: dmax
  });
  if (prof) prof.settings = next;
  return next;
}

async function save(s = readIntoActive()) {
  clearTimeout(saveTimer);
  try {
    await chrome.storage.local.set({
      zdtd_profiles: profiles,
      zdtd_active_profile: activeProfileId,
      zdtd_settings: s
    });
    if (s === activeProfile().settings) $('saveLabel').textContent = '更改已保存';
    return s;
  } catch {
    setMsg('设置未能保存，请重试');
    return null;
  }
}

let saveTimer = null;
function saveDebounced() {
  clearTimeout(saveTimer);
  $('saveLabel').textContent = '设置自动保存';
  saveTimer = setTimeout(save, 220);
}

async function load() {
  const r = await chrome.storage.local.get([
    'zdtd_profiles', 'zdtd_active_profile', 'zdtd_settings',
    'zdtd_daily_apply', 'zdtd_accounts_state', 'zdtd_last_account', 'zdtd_cities_cache'
  ]);
  if (r.zdtd_cities_cache) {
    if (Array.isArray(r.zdtd_cities_cache.extra) && r.zdtd_cities_cache.extra.length) {
      extraCitiesCache = r.zdtd_cities_cache.extra;
      fillOptions(extraCitiesCache);
    }
    if (r.zdtd_cities_cache.byLetter && cityPicker) {
      cityPicker.setExtraByLetter(r.zdtd_cities_cache.byLetter);
    }
  }
  const norm = normalizeStore(r);
  profiles = norm.profiles;
  activeProfileId = norm.activeProfileId;
  renderProfileSelect();
  const lastAcc = r.zdtd_last_account || {};
  activeAccountKey = lastAcc.key || 'default';
  activeAccountName = lastAcc.name || '';
  const td = todayKey();
  const accRec = (r.zdtd_accounts_state || {})[activeAccountKey];
  const daily = (accRec && accRec.dailyApply) || r.zdtd_daily_apply;
  todayApplyCount = daily && daily.date === td ? daily.count : 0;
  applyForm(activeProfile().settings);
}

async function activeTab() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  return tab;
}

$('profileSel').addEventListener('change', async () => {
  clearTimeout(saveTimer);
  readIntoActive();
  activeProfileId = $('profileSel').value;
  applyForm(activeProfile().settings);
  await save();
});

$('go').onclick = async () => {
  if (!updateWordFields($('matchMode').value, true)) return;
  const s = await save();
  if (!s) return;
  if (!s.keyword) {
    setMsg('请输入目标岗位关键词', false);
    $('keyword').focus();
    return;
  }
  await chrome.storage.local.set({ zdtd_autorun: Date.now() });
  const url = `${SEARCH_BASE}?query=${encodeURIComponent(s.keyword)}&city=${s.city}`;
  const tab = await activeTab();
  if (tab && /^https:\/\/www\.zhipin\.com\//.test(tab.url || '')) {
    await chrome.tabs.update(tab.id, { url });
  } else {
    await chrome.tabs.create({ url });
  }
  window.close();
};

$('current').onclick = async () => {
  if (!updateWordFields($('matchMode').value, true)) return;
  if (!await save()) return;
  const tab = await activeTab();
  if (!tab || !/^https:\/\/www\.zhipin\.com\/web\/geek\/job/.test(tab.url || '')) {
    setMsg('请先打开 BOSS 直聘的职位搜索页', false);
    return;
  }
  try {
    await chrome.tabs.sendMessage(tab.id, { type: 'zdtd-start' });
    window.close();
  } catch (e) {
    setMsg('页面脚本未就绪，请刷新 BOSS 页面后重试', false);
  }
};

$('resetDaily').onclick = async () => {
  const zero = { date: todayKey(), count: 0 };
  const r = await chrome.storage.local.get('zdtd_accounts_state');
  const accMap = { ...(r.zdtd_accounts_state || {}) };
  accMap[activeAccountKey] = { ...(accMap[activeAccountKey] || { appliedMap: {} }), dailyApply: zero };
  await chrome.storage.local.set({ zdtd_daily_apply: zero, zdtd_accounts_state: accMap });
  todayApplyCount = 0;
  renderTodayBadge(activeProfile().settings.dailyApplyLimit);
  setMsg('已清零今日投递计数', true);
};

let latestUpdateInfo = null;
function renderPopupUpdate(info) {
  const btn = $('verBtn');
  const action = $('verAction');
  const tag = $('verTag');
  const cur = getExtVersion();
  if (tag) tag.textContent = `v${cur}`;
  if (!btn) return;
  btn.disabled = false;
  btn.setAttribute('aria-label', info?.hasUpdate ? `下载新版 v${info.remoteVersion}` : '检查更新');
  if (!info || !info.ok) {
    btn.classList.remove('has-update');
    action.textContent = '';
    return;
  }
  latestUpdateInfo = info;
  if (info.hasUpdate) {
    btn.classList.add('has-update');
    action.textContent = `发现 v${info.remoteVersion}`;
    btn.title = `发现 GitHub 新版本 v${info.remoteVersion}，点击打开下载页面`;
  } else {
    btn.classList.remove('has-update');
    action.textContent = '';
    btn.title = `当前已是最新 v${info.currentVersion || cur}，点击重新检查`;
  }
}

async function checkPopupUpdate(force) {
  const btn = $('verBtn');
  if (force && btn) {
    btn.disabled = true;
    $('verAction').textContent = '检查中…';
  }
  try {
    const res = await chrome.runtime.sendMessage({ type: 'zdtd-check-update', payload: { force: !!force } });
    renderPopupUpdate(res);
    if (force) {
      if (res && res.ok) {
        setMsg(
          res.hasUpdate
            ? `发现新版本 v${res.remoteVersion}，点击「发现 v${res.remoteVersion}」打开下载页`
            : `当前已是最新版本 v${res.currentVersion}`,
          true
        );
      } else {
        setMsg(`检查更新失败：${(res && res.error) || '网络异常'}`, false);
      }
    }
  } catch (e) {
    renderPopupUpdate(null);
    if (force) setMsg('检查更新失败，请稍后重试', false);
  }
}

if ($('verBtn')) {
  renderPopupUpdate(null);
  $('verBtn').onclick = () => {
    if (latestUpdateInfo && latestUpdateInfo.hasUpdate && latestUpdateInfo.releaseUrl) {
      chrome.tabs.create({ url: latestUpdateInfo.releaseUrl });
    } else {
      checkPopupUpdate(true);
    }
  };
}

$('keyword').addEventListener('keydown', (e) => {
  // 中文输入法确认候选词时也会触发 Enter。
  if (e.key !== 'Enter' || e.isComposing || e.keyCode === 229 || e.repeat) return;
  e.preventDefault();
  $('go').click();
});
document.addEventListener('input', (e) => {
  if (e.target.id === 'profileSel' || e.isComposing) return;
  if ($('msg').textContent) setMsg('');
  updateWordFields($('matchMode').value);
  if (e.target.id === 'workMode') renderMode();
  saveDebounced();
});
document.addEventListener('compositionstart', () => clearTimeout(saveTimer));
document.addEventListener('compositionend', () => {
  updateWordFields($('matchMode').value);
  saveDebounced();
});
document.addEventListener('change', (e) => {
  if (e.target.id === 'profileSel') return;
  const s = readIntoActive();
  // 输入结束后再显示实际采用的范围，不在输入过程中改写光标附近的值。
  if (e.target.type === 'number') {
    e.target.value = e.target.id === 'minSalaryK' && !s.minSalaryK ? '' : s[e.target.id];
    if (e.target.id === 'delayMin') $('delayMax').value = s.delayMax;
  }
  save(s);
});

fillOptions();
load();
checkPopupUpdate(false);
