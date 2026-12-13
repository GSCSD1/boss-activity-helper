const {
  DEFAULT_PROFILE_SETTINGS, ACTIVE_LEVELS, CITIES,
  normalizeStore, todayKey, icon
} = window.ZD;
const $ = (id) => document.getElementById(id);

if ($('icoSearch')) $('icoSearch').innerHTML = icon('search', 14);
if ($('icoFilter')) $('icoFilter').innerHTML = icon('sliders', 14);
const bLogo = document.querySelector('.brand-logo');
if (bLogo) bLogo.addEventListener('error', () => { bLogo.style.display = 'none'; });

const SEARCH_BASE = 'https://www.zhipin.com/web/geek/jobs';
let profiles = [];
let activeProfileId = '';

function esc(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, (c) => (
    { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function fillOptions() {
  $('city').innerHTML = CITIES.map(([n, c]) => `<option value="${c}">${n}</option>`).join('');
  $('maxActiveRank').innerHTML = ACTIVE_LEVELS
    .map((l) => `<option value="${l.rank}">${l.label}${l.rank ? ' 及以上' : '（仅在线）'}</option>`).join('');
}

function activeProfile() {
  return profiles.find((p) => p.id === activeProfileId) || profiles[0];
}

function renderProfileSelect() {
  $('profileSel').innerHTML = profiles
    .map((p) => `<option value="${esc(p.id)}"${p.id === activeProfileId ? ' selected' : ''}>${esc(p.name)}</option>`)
    .join('');
}

function applyForm(s) {
  $('keyword').value = s.keyword || '';
  if ([...$('city').options].some((o) => o.value === s.city)) $('city').value = s.city;
  $('maxActiveRank').value = String(s.maxActiveRank);
  $('workMode').value = s.workMode === 'apply' ? 'apply' : 'filter';
  $('matchMode').value = ['fuzzy', 'exact', 'regex'].includes(s.matchMode) ? s.matchMode : 'fuzzy';
  $('excludeHunter').checked = !!s.excludeHunter;
  $('useOutsourceList').checked = !!s.useOutsourceList;
  $('excludeContacted').checked = !!s.excludeContacted;
  $('hideUnmatched').checked = !!s.hideUnmatched;
  $('minSalaryK').value = s.minSalaryK || '';
  $('includeWords').value = s.includeWords || '';
  $('excludeWords').value = s.excludeWords || '';
  $('jdExcludeWords').value = s.jdExcludeWords || '';
  $('maxJobs').value = s.maxJobs;
  $('delayMin').value = s.delayMin;
  $('delayMax').value = s.delayMax;
  $('go').textContent = s.workMode === 'apply' ? '搜索并自动筛选投递' : '搜索并启动筛选';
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
  const next = {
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
  };
  if (prof) prof.settings = next;
  $('go').textContent = next.workMode === 'apply' ? '搜索并自动筛选投递' : '搜索并启动筛选';
  return next;
}

async function save() {
  const s = readIntoActive();
  await chrome.storage.local.set({
    zdtd_profiles: profiles,
    zdtd_active_profile: activeProfileId,
    zdtd_settings: s
  });
  return s;
}

let activeAccountKey = 'default';
let activeAccountName = '';

async function load() {
  const r = await chrome.storage.local.get([
    'zdtd_profiles', 'zdtd_active_profile', 'zdtd_settings',
    'zdtd_daily_apply', 'zdtd_accounts_state', 'zdtd_last_account'
  ]);
  const norm = normalizeStore(r);
  profiles = norm.profiles;
  activeProfileId = norm.activeProfileId;
  renderProfileSelect();
  const s = activeProfile().settings;
  applyForm(s);
  const lastAcc = r.zdtd_last_account || {};
  activeAccountKey = lastAcc.key || 'default';
  activeAccountName = lastAcc.name || '';
  const td = todayKey();
  const accRec = (r.zdtd_accounts_state || {})[activeAccountKey];
  const daily = (accRec && accRec.dailyApply) || r.zdtd_daily_apply;
  const cnt = daily && daily.date === td ? daily.count : 0;
  $('todayBadge').textContent = `${activeAccountName ? activeAccountName + ' · ' : ''}今日投递 ${cnt}/${s.dailyApplyLimit}`;
}

async function activeTab() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  return tab;
}

$('profileSel').addEventListener('change', async () => {
  activeProfileId = $('profileSel').value;
  const s = activeProfile().settings;
  applyForm(s);
  await chrome.storage.local.set({
    zdtd_profiles: profiles,
    zdtd_active_profile: activeProfileId,
    zdtd_settings: s
  });
});

$('go').onclick = async () => {
  const s = await save();
  if (!s.keyword) { $('msg').textContent = '请输入目标岗位'; return; }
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
  await save();
  const tab = await activeTab();
  if (!tab || !/^https:\/\/www\.zhipin\.com\/web\/geek\/job/.test(tab.url || '')) {
    $('msg').textContent = '请先打开 BOSS 直聘的职位搜索页';
    return;
  }
  try {
    await chrome.tabs.sendMessage(tab.id, { type: 'zdtd-start' });
    window.close();
  } catch (e) {
    $('msg').textContent = '页面脚本未就绪，请刷新 BOSS 页面后重试';
  }
};

$('resetDaily').onclick = async () => {
  const zero = { date: todayKey(), count: 0 };
  const r = await chrome.storage.local.get('zdtd_accounts_state');
  const accMap = { ...(r.zdtd_accounts_state || {}) };
  accMap[activeAccountKey] = { ...(accMap[activeAccountKey] || { appliedMap: {} }), dailyApply: zero };
  await chrome.storage.local.set({ zdtd_daily_apply: zero, zdtd_accounts_state: accMap });
  const s = activeProfile().settings;
  $('todayBadge').textContent = `${activeAccountName ? activeAccountName + ' · ' : ''}今日投递 0/${s.dailyApplyLimit}`;
};

let latestUpdateInfo = null;
function renderPopupUpdate(info) {
  const btn = $('verBtn');
  const tag = $('verTag');
  const cur = (chrome.runtime.getManifest && chrome.runtime.getManifest().version) || '0.2.2';
  if (tag) tag.textContent = `v${cur}`;
  if (!btn) return;
  btn.disabled = false;
  if (!info || !info.ok) {
    btn.classList.remove('has-update');
    btn.textContent = '检查更新';
    return;
  }
  latestUpdateInfo = info;
  if (info.hasUpdate) {
    btn.classList.add('has-update');
    btn.textContent = `发现 v${info.remoteVersion}`;
    btn.title = `发现 GitHub 新版本 v${info.remoteVersion}，点击打开下载页面`;
  } else {
    btn.classList.remove('has-update');
    btn.textContent = '检查更新';
    btn.title = `当前已是最新 v${info.currentVersion || cur}，点击重新检查`;
  }
}

async function checkPopupUpdate(force) {
  const btn = $('verBtn');
  if (force && btn) {
    btn.disabled = true;
    btn.textContent = '检查中…';
  }
  try {
    const res = await chrome.runtime.sendMessage({ type: 'zdtd-check-update', payload: { force: !!force } });
    renderPopupUpdate(res);
    if (force) {
      if (res && res.ok) {
        $('msg').textContent = res.hasUpdate
          ? `发现新版本 v${res.remoteVersion}，点击「发现 v${res.remoteVersion}」打开下载页`
          : `当前已是最新版本 v${res.currentVersion}`;
      } else {
        $('msg').textContent = `检查更新失败：${(res && res.error) || '网络异常'}`;
      }
    }
  } catch (e) {
    renderPopupUpdate(null);
    if (force) $('msg').textContent = '检查更新失败，请稍后重试';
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

$('keyword').addEventListener('keydown', (e) => { if (e.key === 'Enter') $('go').click(); });
document.addEventListener('change', (e) => {
  if (e.target.id === 'profileSel') return;
  save();
});

fillOptions();
load();
checkPopupUpdate(false);
