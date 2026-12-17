// 公共常量、配置方案模型、AI 预设与基础解析函数（popup / content / sw / tests 共用）
(function (global) {
  // 全局主题开关（仅代码级控制，不向用户提供手动切换入口）：
  // 'monochrome' = 灰白防御态（黑白照片风格，当前默认） | 'classic' = 经典中性白灰 × BOSS 青绿主题
  const ACTIVE_THEME = 'monochrome';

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
    if (/(3|三)[日天]内|昨日|昨天|前天|[1-3][日天]前|[1-2][日天]内/.test(t)) return 3;
    if (/本周|(7|七)[日天]内|(1|一)周内|[4-7][日天][前内]/.test(t)) return 4;
    if (/(2|两|二)周内|14[日天]内|(?:[89]|1[0-4])[日天][前内]/.test(t)) return 5;
    if (/本月|30[日天]内|(1|一)(个)?月内|(?:1[5-9]|2\d|30)[日天][前内]/.test(t)) return 6;
    if (/(2|两|二)(个)?月内/.test(t)) return 7;
    if (/(3|三)(个)?月内/.test(t)) return 8;
    if (/半年前|半年以上|很久|(1|一)年/.test(t)) return 10;
    if (/(近)?半年(内)?|[4-6](个)?月内/.test(t)) return 9;
    return UNKNOWN_RANK;
  }

  function rankLabel(rank) {
    const l = ACTIVE_LEVELS.find((x) => x.rank === rank);
    return l ? l.label : '未知';
  }

  // 热门城市（与 BOSS 直聘「请选择城市」弹窗 3×5 顺序完全一致）
  const HOT_CITIES = [
    ['全国', '100010000'], ['北京', '101010100'], ['上海', '101020100'], ['广州', '101280100'], ['深圳', '101280600'],
    ['杭州', '101210100'], ['天津', '101030100'], ['西安', '101110100'], ['苏州', '101190400'], ['武汉', '101200100'],
    ['厦门', '101230200'], ['长沙', '101250100'], ['成都', '101270100'], ['郑州', '101180100'], ['重庆', '101040100']
  ];

  const CITY_TABS = [
    { key: 'hot', label: '热门城市', letters: [] },
    { key: 'ABCDE', label: 'ABCDE', letters: ['A', 'B', 'C', 'D', 'E'] },
    { key: 'FGHJ', label: 'FGHJ', letters: ['F', 'G', 'H', 'J'] },
    { key: 'KLMN', label: 'KLMN', letters: ['K', 'L', 'M', 'N'] },
    { key: 'PQRST', label: 'PQRST', letters: ['P', 'Q', 'R', 'S', 'T'] },
    { key: 'WXYZ', label: 'WXYZ', letters: ['W', 'X', 'Y', 'Z'] }
  ];

  const RAW_CITY_GROUPS = {
    A: '澳门:101330100,鞍山:101070300,安阳:101180200,安庆:101220600,安康:101110700,安顺:101260300,阿克苏地区:101131000,阿勒泰地区:101131500,阿拉善盟:101081200,阿拉尔:101131700,阿里地区:101140700,阿坝藏族羌族自治州:101271900',
    B: '北京:101010100,保定:101090200,包头:101080200,蚌埠:101220200,滨州:101121100,宝鸡:101110900,北海:101301300,本溪:101070500,亳州:101220900,毕节:101260500,白城:101060500,白山:101060800,巴彦淖尔:101080800,白银:101161000,巴中:101270900,保山:101290300,百色:101301000,巴音郭楞蒙古自治州:101130400,博尔塔拉蒙古自治州:101130500,北屯市:101132100,白杨市:101132700,白沙黎族自治县:101311400,保亭黎族苗族自治县:101311800',
    C: '成都:101270100,重庆:101040100,长沙:101250100,长春:101060100,常州:101191100,沧州:101090700,潮州:101281500,郴州:101250500,常德:101250600,赤峰:101080500,承德:101090400,长治:101100500,朝阳:101071200,滁州:101221000,池州:101221500,昌都:101140300,崇左:101300200,澄迈:101311200,昌吉回族自治州:101130300,楚雄彝族自治州:101291700,昌江黎族自治县:101311500',
    D: '东莞:101281600,大连:101070200,大庆:101050800,大同:101100200,丹东:101070600,德州:101120400,东营:101121200,德阳:101271700,达州:101270600,定西:101160200,儋州:101310400,东方:101310900,定安:101311000,大理白族自治州:101291600,大兴安岭地区:101051300,德宏傣族景颇族自治州:101291300,迪庆藏族自治州:101291500,东沙群岛:101282200',
    E: '鄂尔多斯:101080600,鄂州:101200300,恩施土家族苗族自治州:101201300',
    F: '佛山:101280800,福州:101230100,阜阳:101220800,抚顺:101070400,抚州:101240400,防城港:101301400,阜新:101070900',
    G: '广州:101280100,贵阳:101260100,桂林:101300500,赣州:101240700,广安:101270800,广元:101271800,贵港:101300800,固原:101170400,果洛藏族自治州:101150600,甘南藏族自治州:101161400,甘孜藏族自治州:101272100',
    H: '杭州:101210100,合肥:101220100,哈尔滨:101050100,呼和浩特:101080100,海口:101310100,惠州:101280300,湖州:101210200,邯郸:101091000,衡阳:101250400,淮安:101190900,菏泽:101121000,黄冈:101200500,黄石:101200600,衡水:101090800,汉中:101110800,淮南:101220400,淮北:101221100,黄山:101221600,怀化:101251200,河源:101281200,呼伦贝尔:101080700,葫芦岛:101071400,鹤壁:101181200,黑河:101050600,鹤岗:101051100,哈密:101130900,贺州:101300700,河池:101301200,海东:101150200,和田地区:101131300,胡杨河市:101132600,红河哈尼族彝族自治州:101291200,海北藏族自治州:101150300,黄南藏族自治州:101150400,海南藏族自治州:101150500,海西蒙古族藏族自治州:101150800',
    J: '济南:101120100,金华:101210900,嘉兴:101210300,江门:101281100,济宁:101120700,吉林:101060200,荆州:101200800,九江:101240200,揭阳:101281900,焦作:101181100,锦州:101070700,吉安:101240600,景德镇:101240800,荆门:101201200,晋中:101100400,晋城:101100600,佳木斯:101050400,鸡西:101051000,酒泉:101160800,嘉峪关:101161200,金昌:101160600,济源:101181800',
    K: '昆明:101290100,开封:101180800,克拉玛依:101130200,喀什地区:101131200,可克达拉市:101132200,昆玉市:101132300,克孜勒苏柯尔克孜自治州:101131100',
    L: '兰州:101160100,洛阳:101180900,临沂:101120900,廊坊:101090600,拉萨:101140100,连云港:101191000,柳州:101300300,聊城:101121700,丽水:101210800,龙岩:101230700,乐山:101271400,泸州:101271000,六安:101221400,临汾:101100700,吕梁:101101100,漯河:101181500,娄底:101250800,辽阳:101071000,辽源:101060600,六盘水:101260600,丽江:101290900,临沧:101290800,来宾:101300400,陇南:101161100,林芝:101140400,临高:101311300,凉山彝族自治州:101272000,临夏回族自治州:101161300,乐东黎族自治县:101311600,陵水黎族自治县:101311700',
    M: '绵阳:101270400,茂名:101282000,马鞍山:101220500,梅州:101280400,眉山:101271500,牡丹江:101050300',
    N: '南京:101190100,宁波:101210400,南昌:101240100,南宁:101300100,南通:101190500,南阳:101180700,南充:101270500,宁德:101230300,内江:101271200,南平:101230900,那曲:101140600,怒江傈僳族自治州:101291400',
    P: '莆田:101230400,盘锦:101071300,平顶山:101180500,濮阳:101181300,萍乡:101240900,攀枝花:101270200,平凉:101160300,普洱:101290500',
    Q: '青岛:101120200,泉州:101230500,秦皇岛:101091100,清远:101281300,衢州:101211000,曲靖:101290200,齐齐哈尔:101050200,钦州:101301100,庆阳:101160400,潜江:101201500,琼海:101310600,七台河:101050900,黔东南苗族侗族自治州:101260700,黔南布依族苗族自治州:101260800,黔西南布依族苗族自治州:101260900,琼中黎族苗族自治县:101311900',
    R: '日照:101121500,日喀则:101140200',
    S: '上海:101020100,深圳:101280600,苏州:101190400,沈阳:101070100,石家庄:101090100,绍兴:101210500,汕头:101280500,三亚:101310200,宿迁:101191300,商丘:101181000,上饶:101240300,十堰:101201000,韶关:101280200,邵阳:101250900,宿州:101220700,三明:101230800,遂宁:101270700,随州:101201100,汕尾:101282100,绥化:101050500,四平:101060300,松原:101060700,三门峡:101181700,商洛:101110600,朔州:101100900,石嘴山:101170200,双鸭山:101051200,石河子:101131600,神农架:101201700,山南:101140500,双河市:101132400,三沙:101310300',
    T: '天津:101030100,太原:101100100,台州:101210600,唐山:101090500,泰州:101191200,泰安:101120800,通辽:101080400,天水:101160900,铜陵:101221200,铁岭:101071100,通化:101060400,铜仁:101260400,铜川:101111000,天门:101201600,吐鲁番:101130800,台湾:101340100,塔城地区:101131400,图木舒克:101131800,铁门关:101132000,屯昌:101311100',
    W: '武汉:101200100,无锡:101190200,温州:101210700,芜湖:101220300,潍坊:101120600,威海:101121300,乌鲁木齐:101130100,渭南:101110500,梧州:101300600,乌兰察布:101080900,乌海:101080300,武威:101160500,吴忠:101170300,万宁:101310800,文昌:101310700,五家渠:101131900,五指山:101310500,文山壮族苗族自治州:101291100',
    X: '西安:101110100,厦门:101230200,徐州:101190800,西宁:101150100,襄阳:101200200,新乡:101180300,咸阳:101110200,邢台:101090900,孝感:101200400,许昌:101180400,信阳:101180600,湘潭:101250200,咸宁:101200700,宣城:101221300,新余:101241000,忻州:101101000,仙桃:101201400,香港:101320100,锡林郭勒盟:101081000,兴安盟:101081100,新星市:101132500,湘西土家族苗族自治州:101251400,西双版纳傣族自治州:101291000',
    Y: '烟台:101120500,扬州:101190600,银川:101170100,宜昌:101200900,盐城:101190700,岳阳:101251000,运城:101100800,宜宾:101271100,宜春:101240500,玉林:101300900,营口:101070800,榆林:101110400,永州:101251300,益阳:101250700,阳江:101281800,玉溪:101290400,延安:101110300,阳泉:101100300,鹰潭:101241100,雅安:101271600,云浮:101281400,伊春:101050700,延边朝鲜族自治州:101060900,伊犁哈萨克自治州:101130600,玉树藏族自治州:101150700',
    Z: '郑州:101180100,珠海:101280700,中山:101281700,淄博:101120300,镇江:101190300,湛江:101281000,株洲:101250300,漳州:101230600,肇庆:101280900,遵义:101260200,舟山:101211100,张家口:101090300,枣庄:101121400,周口:101181400,驻马店:101181600,自贡:101270300,资阳:101271300,昭通:101290700,张家界:101251100,张掖:101160700,中卫:101170500'
  };

  const CITY_GROUPS = {};
  const CITY_CODE_MAP = new Map(HOT_CITIES.map(([n, c]) => [c, n]));
  const CITY_LETTER_BY_CODE = new Map();
  for (const [letter, str] of Object.entries(RAW_CITY_GROUPS)) {
    CITY_GROUPS[letter] = str.split(',').map((pair) => {
      const idx = pair.indexOf(':');
      const name = pair.slice(0, idx);
      const code = pair.slice(idx + 1);
      if (!CITY_CODE_MAP.has(code)) CITY_CODE_MAP.set(code, name);
      CITY_LETTER_BY_CODE.set(code, letter);
      return [name, code];
    });
  }

  // 全量平铺城市表（热门优先 + A-Z 全部城市，保持向后兼容）
  const CITIES = (() => {
    const seen = new Set();
    const list = [];
    for (const item of HOT_CITIES) {
      seen.add(item[1]);
      list.push(item);
    }
    for (const arr of Object.values(CITY_GROUPS)) {
      for (const item of arr) {
        if (!seen.has(item[1])) {
          seen.add(item[1]);
          list.push(item);
        }
      }
    }
    return list;
  })();

  function getCityName(code, extraCities) {
    const c = String(code || '');
    if (CITY_CODE_MAP.has(c)) return CITY_CODE_MAP.get(c);
    if (Array.isArray(extraCities)) {
      const hit = extraCities.find((x) => String(x[1]) === c);
      if (hit) return hit[0];
    }
    return c ? `当前城市(${c})` : '全国';
  }

  function parseBossCityGroupMap(raw) {
    const zd = (raw && raw.zpData) || raw || {};
    const groups = zd.cityGroup || zd.cityList || [];
    const seen = new Set(CITIES.map(([, c]) => String(c)));
    const extra = [];
    const byLetter = {};
    const walk = (arr, letterHint) => {
      if (!Array.isArray(arr)) return;
      for (const item of arr) {
        if (!item || typeof item !== 'object') continue;
        const ch = String(item.firstChar || letterHint || '').trim().toUpperCase();
        if (Array.isArray(item.cityList)) walk(item.cityList, ch);
        if (Array.isArray(item.subLevelModelList)) walk(item.subLevelModelList, ch);
        const code = item.code != null ? String(item.code) : '';
        const name = String(item.name || '').trim();
        if (code && name && !seen.has(code)) {
          seen.add(code);
          extra.push([name, code]);
          const targetLetter = /^[A-Z]$/.test(ch) && CITY_GROUPS[ch] ? ch : 'Z';
          if (!byLetter[targetLetter]) byLetter[targetLetter] = [];
          byLetter[targetLetter].push([name, code]);
        }
      }
    };
    walk(groups, '');
    return { extra, byLetter };
  }

  function parseBossCityGroups(raw) {
    return parseBossCityGroupMap(raw).extra;
  }

  function buildCityOptionsHtml(extraCities) {
    const hot = CITIES.map(([n, c]) => `<option value="${escapeHtml(c)}">${escapeHtml(n)}</option>`).join('');
    if (!Array.isArray(extraCities) || !extraCities.length) return hot;
    const seen = new Set(CITIES.map(([, c]) => String(c)));
    const filtered = extraCities.filter(([, c]) => !seen.has(String(c)));
    if (!filtered.length) return hot;
    const more = filtered.map(([n, c]) => `<option value="${escapeHtml(c)}">${escapeHtml(n)}</option>`).join('');
    return `<optgroup label="内置城市">${hot}</optgroup><optgroup label="扩展城市">${more}</optgroup>`;
  }

  /**
   * 挂载 BOSS 原生风格「请选择城市」弹窗（热门城市 / ABCDE / FGHJ / KLMN / PQRST / WXYZ）
   * 供工作台 (src/ui.js) 与扩展弹窗 (popup/popup.js) 共用
   */
  function mountCityDialog(dialog, opts = {}) {
    if (!dialog) return null;
    const { getSelectedCode = () => '101010100', onSelect = () => {}, getTrigger = () => null } = opts;
    const hotCodeSet = new Set(HOT_CITIES.map(([, c]) => c));
    let activeTabKey = 'hot';
    let extraByLetter = {};

    dialog.innerHTML = `
      <div class="zd-cp-box">
        <div class="zd-cp-hd">
          <span class="zd-cp-title">请选择城市</span>
          <button type="button" class="zd-cp-close" aria-label="关闭" title="关闭 (Esc)">
            <svg width="14" height="14" viewBox="0 0 14 14" fill="none">
              <path d="M1 1L13 13M13 1L1 13" stroke="currentColor" stroke-width="1.25" stroke-linecap="round" />
            </svg>
          </button>
        </div>
        <div class="zd-cp-tabs" role="tablist" aria-label="城市分组"></div>
        <div class="zd-cp-body"></div>
      </div>
    `;

    const tabsWrap = dialog.querySelector('.zd-cp-tabs');
    const bodyWrap = dialog.querySelector('.zd-cp-body');
    const closeBtn = dialog.querySelector('.zd-cp-close');

    function tabKeyForCode(code) {
      const c = String(code || '');
      if (!c || hotCodeSet.has(c)) return 'hot';
      let letter = CITY_LETTER_BY_CODE.get(c) || '';
      if (!letter) {
        for (const [ltr, arr] of Object.entries(extraByLetter)) {
          if (arr.some(([, ec]) => String(ec) === c)) { letter = ltr; break; }
        }
      }
      if (!letter) return 'hot';
      const hit = CITY_TABS.find((t) => t.letters.includes(letter));
      return hit ? hit.key : 'hot';
    }

    function renderTabs() {
      tabsWrap.innerHTML = '';
      CITY_TABS.forEach((tab, idx) => {
        const on = tab.key === activeTabKey;
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.role = 'tab';
        btn.dataset.tabKey = tab.key;
        btn.className = 'zd-cp-tab' + (on ? ' active' : '');
        btn.setAttribute('aria-selected', String(on));
        btn.tabIndex = on ? 0 : -1;
        btn.textContent = tab.label;
        btn.onclick = () => {
          activeTabKey = tab.key;
          renderTabs();
          renderBody();
        };
        btn.onkeydown = (e) => {
          const map = { ArrowLeft: idx - 1, ArrowRight: idx + 1, Home: 0, End: CITY_TABS.length - 1 };
          if (!Object.prototype.hasOwnProperty.call(map, e.key)) return;
          e.preventDefault();
          const next = CITY_TABS[(map[e.key] + CITY_TABS.length) % CITY_TABS.length];
          activeTabKey = next.key;
          renderTabs();
          renderBody();
          tabsWrap.querySelector(`.zd-cp-tab[data-tab-key="${next.key}"]`)?.focus({ preventScroll: true });
        };
        tabsWrap.appendChild(btn);
      });
    }

    function makeCityBtn(name, code, curCode) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'zd-cp-city' + (String(code) === String(curCode) ? ' selected' : '');
      btn.dataset.code = code;
      btn.textContent = name;
      btn.title = name;
      btn.onclick = () => {
        onSelect(String(code), name);
        close();
      };
      return btn;
    }

    function renderBody() {
      bodyWrap.innerHTML = '';
      const curCode = String(getSelectedCode() || '');
      const tab = CITY_TABS.find((t) => t.key === activeTabKey) || CITY_TABS[0];

      if (tab.key === 'hot') {
        const grid = document.createElement('div');
        grid.className = 'zd-cp-hot';
        HOT_CITIES.forEach(([name, code]) => {
          grid.appendChild(makeCityBtn(name, code, curCode));
        });
        bodyWrap.appendChild(grid);
        return;
      }

      const panel = document.createElement('div');
      panel.className = 'zd-cp-letters';
      tab.letters.forEach((letter) => {
        const baseList = CITY_GROUPS[letter] || [];
        const extList = extraByLetter[letter] || [];
        const merged = extList.length ? [...baseList, ...extList] : baseList;
        if (!merged.length) return;

        const row = document.createElement('div');
        row.className = 'zd-cp-row';

        const lbl = document.createElement('span');
        lbl.className = 'zd-cp-letter';
        lbl.textContent = letter;

        const list = document.createElement('div');
        list.className = 'zd-cp-list';
        merged.forEach(([name, code]) => {
          list.appendChild(makeCityBtn(name, code, curCode));
        });

        row.appendChild(lbl);
        row.appendChild(list);
        panel.appendChild(row);
      });
      bodyWrap.appendChild(panel);
    }

    function close() {
      if (dialog.open) dialog.close();
    }

    function open() {
      activeTabKey = tabKeyForCode(getSelectedCode());
      renderTabs();
      renderBody();
      if (!dialog.open) {
        if (typeof dialog.showModal === 'function') dialog.showModal();
        else dialog.setAttribute('open', '');
      }
      tabsWrap.querySelector('.zd-cp-tab.active')?.focus({ preventScroll: true });
    }

    closeBtn.onclick = close;
    dialog.addEventListener('click', (e) => {
      if (e.target === dialog) close();
    });
    dialog.addEventListener('close', () => {
      const trigger = getTrigger();
      if (trigger && typeof trigger.focus === 'function') {
        trigger.focus({ preventScroll: true });
      }
    });

    return {
      open,
      close,
      setExtraByLetter(byLetter) {
        extraByLetter = byLetter && typeof byLetter === 'object' ? byLetter : {};
        if (dialog.open) renderBody();
      }
    };
  }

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

  // 聊天页 AI 回复助手：由用户在设置中主动开启，仅读取当前对话，不会自动发送
  const REPLY_STYLES = [
    { value: 'warm', label: '真诚自然', hint: '像真人聊天，温和有分寸' },
    { value: 'pro', label: '专业干练', hint: '突出经验与解决问题的能力' },
    { value: 'concise', label: '简短高效', hint: '一句话回应，快速推进约面' },
    { value: 'eager', label: '积极争取', hint: '表达强意向，主动提出沟通时间' }
  ];

  const DEFAULT_REPLY_PROMPT =
    '你是求职者的专属面试推进助手。请结合求职者的在线简历、目标岗位 JD 描述、招聘方（HR/业务方）信息以及当前聊天记录，以求职者本人的口吻，写出 3 条可以直接发送的下一步回复话术，核心目标是【自然高效推进到面试邀约】。\n' +
    '要求：\n' +
    '1. 3 条回复分别采用不同推进角度：第 1 条紧扣对方最后一句并锚定简历中最匹配 JD 的具体项目/技术亮点；第 2 条简短干练，顺势给出方便沟通/约面的具体时间窗口；第 3 条结合 JD 业务痛点提一个有含金量的问题拉近距离并推动下一步。\n' +
    '2. 每条 35~95 字，口语自然真诚，不油腻、不用「尊敬的」等模板词，根据招聘方身份（人事/HRBP 偏重匹配与约面效率，技术/业务负责人偏重落地细节）微调措辞。\n' +
    '3. 严格基于简历事实，不虚构任何未出现的项目、年限或大厂经历；薪资与到岗时间留有余地。\n' +
    '4. 严格只返回 JSON 字符串数组，例如 ["...","...","..."]，不要输出解释或 markdown。\n\n' +
    '【回复风格】{{style}}\n【补充要求】{{extra}}\n' +
    '【求职者在线简历 / 亮点】\n{{resume}}\n\n' +
    '【目标岗位】{{jobName}} | {{company}} | {{salary}}\n' +
    '【职位 JD 描述】\n{{jd}}\n\n' +
    '【招聘方信息】{{bossInfo}}\n' +
    '【当前对话记录】\n{{chat}}';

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
    applyDelayMin: 6000,       // 投递最小间隔(ms)
    applyDelayMax: 14000,      // 投递最大间隔(ms)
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
    aiMatchPrompt: DEFAULT_MATCH_PROMPT,
    // 聊天页 AI 回复助手（默认开启，进入聊天页即显示右下角助手，仅填入不自动发送）
    aiReplyEnabled: true,
    aiReplyStyle: 'warm',
    aiReplyExtraPrompt: '',
    aiReplyPrompt: DEFAULT_REPLY_PROMPT
  };

  function createProfile(name, overrides) {
    return {
      id: 'p_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 6),
      name: String(name || '默认方案').trim() || '默认方案',
      settings: sanitizeSettings(overrides)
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
      profiles = profiles
        .filter((p) => p && typeof p === 'object')
        .map((p, idx) => ({
          id: String(p.id || ('p_mig_' + idx)),
          name: String(p.name || ('方案 ' + (idx + 1))).trim() || ('方案 ' + (idx + 1)),
          settings: sanitizeSettings(p.settings)
        }));
      if (!profiles.length) profiles = [createProfile('默认方案', data.zdtd_settings || {})];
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
    if (!desc || isNonMonthlySalary(desc)) return null;
    const s = String(desc);
    const m = s.match(/(\d+(?:\.\d+)?)\s*[-~至]\s*(\d+(?:\.\d+)?)\s*[Kk千]/);
    if (m) {
      const a = parseFloat(m[1]);
      const b = parseFloat(m[2]);
      return { min: Math.min(a, b), max: Math.max(a, b) };
    }
    const w = s.match(/(\d+(?:\.\d+)?)\s*[-~至]\s*(\d+(?:\.\d+)?)\s*万/);
    if (w) {
      const a = parseFloat(w[1]) * 10;
      const b = parseFloat(w[2]) * 10;
      return { min: Math.min(a, b), max: Math.max(a, b) };
    }
    const ym = s.match(/(\d+(?:\.\d+)?)\s*[-~至]\s*(\d+(?:\.\d+)?)\s*元\s*\/\s*月/);
    if (ym) {
      const a = Math.round((parseFloat(ym[1]) / 1000) * 10) / 10;
      const b = Math.round((parseFloat(ym[2]) / 1000) * 10) / 10;
      return { min: Math.min(a, b), max: Math.max(a, b) };
    }
    return null;
  }

  function escapeHtml(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, (c) => (
      { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }

  /**
   * 从 BOSS「访问受限」提示文案中解析自动恢复时间戳（毫秒），未命中返回 0
   * 支持「将于 2026-12-17 16:35 恢复正常」「将于 16:35 恢复」等格式
   */
  function parseBossBlockUntil(text, now = Date.now()) {
    const s = String(text || '');
    const full = s.match(/(20\d{2})[-/年](\d{1,2})[-/月](\d{1,2})\s*[日]?\s*(\d{1,2}):(\d{2})/);
    if (full) {
      const dt = new Date(
        Number(full[1]), Number(full[2]) - 1, Number(full[3]),
        Number(full[4]), Number(full[5]), 0, 0
      );
      const ts = dt.getTime();
      if (Number.isFinite(ts) && ts > now) return ts;
    }
    const hm = s.match(/将于\s*(\d{1,2}):(\d{2})\s*恢复/);
    if (hm) {
      const base = new Date(now);
      base.setHours(Number(hm[1]), Number(hm[2]), 0, 0);
      let ts = base.getTime();
      if (ts <= now) ts += 24 * 60 * 60 * 1000;
      if (Number.isFinite(ts)) return ts;
    }
    return 0;
  }

  /**
   * 拟人化非均匀随机延迟：
   * - 三角分布集中于中段，即使 min === max（且 >= 600ms）也会自动叠加 ±15% 抖动避免固定节拍
   * - 高延迟区间下偶发模拟「停下来细读 JD」(4.5~11s) 与极低概率「短暂离开/喝水」(14~28s) 长尾停顿
   */
  function humanDelayMs(minMs, maxMs, { allowLongPause = false, loadFactor = 1, jitterOnEqual = true } = {}) {
    const lo = Math.max(0, Number(minMs) || 0);
    const hi = Math.max(lo, Number(maxMs) || lo);
    const tri = (Math.random() + Math.random()) / 2;
    let delay;
    if (hi === lo && lo >= 600 && jitterOnEqual) {
      delay = lo * (0.85 + tri * 0.3);
    } else {
      delay = lo + tri * (hi - lo);
    }
    if (allowLongPause && hi >= 3000) {
      const r = Math.random();
      if (r < 0.035) {
        delay += 14000 + Math.random() * 14000;
      } else if (r < 0.175) {
        delay += 4500 + Math.random() * 6500;
      }
    }
    return Math.max(0, Math.round(delay * Math.max(1, Number(loadFactor) || 1)));
  }

  /** 动态随机批次阈值：把固定每 N 次触发改成 [minRatio*N, maxRatio*N] 区间抽签 */
  function nextRandomThreshold(base, { minRatio = 0.7, maxRatio = 1.3, min = 1 } = {}) {
    const b = Math.round(Number(base) || 0);
    if (b <= 0) return 0;
    const lo = Math.max(min, Math.round(b * minRatio));
    const hi = Math.max(lo, Math.round(b * maxRatio));
    const tri = (Math.random() + Math.random()) / 2;
    return Math.round(lo + tri * (hi - lo));
  }

  /** 随机冷却时长（毫秒）：在基准秒数上下浮动并附带毫秒级尾数，消除整秒周期特征 */
  function jitterCooldownMs(baseSec, { minRatio = 0.7, maxRatio = 1.35, minSec = 3, maxSec = 180 } = {}) {
    const b = Number(baseSec) || 0;
    if (b <= 0) return 0;
    const lo = Math.max(minSec, b * minRatio);
    const hi = Math.min(maxSec, Math.max(lo, b * maxRatio));
    const tri = (Math.random() + Math.random()) / 2;
    const sec = lo + tri * (hi - lo);
    const msTail = Math.floor(Math.random() * 950);
    return Math.round(sec * 1000) + msTail;
  }

  function escapeRegex(s) {
    return String(s == null ? '' : s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }

  function sanitizeFilename(name, fallback = 'export') {
    const cleaned = String(name || '')
      .replace(/[\\/:*?"<>|\r\n\t]+/g, '_')
      .replace(/\s+/g, '_')
      .replace(/^_+|_+$/g, '')
      .slice(0, 48);
    return cleaned || fallback;
  }

  function getExtVersion() {
    try {
      if (typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.getManifest) {
        return chrome.runtime.getManifest().version || '0.0.0';
      }
    } catch (e) { /* ignore */ }
    return '0.0.0';
  }

  /**
   * 清理过期和超量的活跃度/JD 缓存，防止 chrome.storage.local 配额溢出
   */
  function pruneCache(cacheObj, { maxEntries = 800, ttlMs = 4 * 60 * 60 * 1000, unknownTtlMs = 30 * 60 * 1000, maxJdLen = 2600, now = Date.now() } = {}) {
    const src = cacheObj && typeof cacheObj === 'object' ? cacheObj : {};
    const valid = [];
    for (const [id, entry] of Object.entries(src)) {
      if (!entry || typeof entry !== 'object') continue;
      const t = Number(entry.t) || 0;
      const ttl = entry.text ? ttlMs : unknownTtlMs;
      if (now - t > ttl) continue;
      const jd = typeof entry.jd === 'string' && entry.jd.length > maxJdLen
        ? entry.jd.slice(0, maxJdLen)
        : (entry.jd || '');
      valid.push([id, { ...entry, jd, t }]);
    }
    if (valid.length > maxEntries) {
      valid.sort((a, b) => b[1].t - a[1].t);
      valid.length = maxEntries;
    }
    const out = {};
    for (const [id, entry] of valid) out[id] = entry;
    return out;
  }

  /** 清理超量历史投递去重记录（保留最近 N 条），避免本地存储无限膨胀 */
  function pruneAppliedMap(mapObj, maxEntries = 5000) {
    const src = mapObj && typeof mapObj === 'object' ? mapObj : {};
    const entries = Object.entries(src);
    if (entries.length <= maxEntries) return { ...src };
    entries.sort((a, b) => (Number(b[1]) || 0) - (Number(a[1]) || 0));
    const out = {};
    for (let i = 0; i < maxEntries; i++) out[entries[i][0]] = entries[i][1];
    return out;
  }

  /** 规范化单套方案配置，确保字段类型、上下界与互斥值始终合法 */
  function sanitizeSettings(raw) {
    const src = { ...DEFAULT_PROFILE_SETTINGS, ...(raw || {}) };
    const clampInt = (val, def, min, max) => {
      const n = Number(val);
      if (!Number.isFinite(n)) return def;
      let v = Math.round(n);
      if (min != null) v = Math.max(min, v);
      if (max != null) v = Math.min(max, v);
      return v;
    };
    const filterList = (val, allowed) =>
      Array.isArray(val) ? [...new Set(val.filter((x) => typeof x === 'string' && allowed.includes(x)))] : [];

    const delayMin = clampInt(src.delayMin, DEFAULT_PROFILE_SETTINGS.delayMin, 300, 60000);
    const delayMax = Math.max(delayMin, clampInt(src.delayMax, DEFAULT_PROFILE_SETTINGS.delayMax, 300, 120000));
    const applyDelayMin = clampInt(src.applyDelayMin, DEFAULT_PROFILE_SETTINGS.applyDelayMin, 1000, 60000);
    const applyDelayMax = Math.max(applyDelayMin, clampInt(src.applyDelayMax, DEFAULT_PROFILE_SETTINGS.applyDelayMax, 1000, 120000));

    return {
      ...src,
      keyword: String(src.keyword || '').trim(),
      city: String(src.city || '101010100'),
      maxActiveRank: clampInt(src.maxActiveRank, DEFAULT_PROFILE_SETTINGS.maxActiveRank, 0, 10),
      keepUnknown: Boolean(src.keepUnknown),
      matchMode: ['fuzzy', 'exact', 'regex'].includes(src.matchMode) ? src.matchMode : 'fuzzy',
      includeWords: String(src.includeWords || ''),
      excludeWords: String(src.excludeWords || ''),
      excludeCompanies: String(src.excludeCompanies || ''),
      jdIncludeWords: String(src.jdIncludeWords || ''),
      jdExcludeWords: String(src.jdExcludeWords || ''),
      minSalaryK: clampInt(src.minSalaryK, 0, 0, 999),
      maxSalaryK: clampInt(src.maxSalaryK, 0, 0, 999),
      degrees: filterList(src.degrees, DEGREES),
      scales: filterList(src.scales, SCALES),
      experiences: filterList(src.experiences, EXPERIENCES),
      excludeHunter: Boolean(src.excludeHunter),
      useOutsourceList: Boolean(src.useOutsourceList),
      scanJdOutsource: Boolean(src.scanJdOutsource),
      excludeContacted: Boolean(src.excludeContacted),
      dedupeCompany: Boolean(src.dedupeCompany),
      maxJobs: clampInt(src.maxJobs, DEFAULT_PROFILE_SETTINGS.maxJobs, 1, 2000),
      delayMin,
      delayMax,
      batchSize: clampInt(src.batchSize, DEFAULT_PROFILE_SETTINGS.batchSize, 0, 500),
      batchCooldownSec: clampInt(src.batchCooldownSec, DEFAULT_PROFILE_SETTINGS.batchCooldownSec, 0, 600),
      allowHtmlFallback: Boolean(src.allowHtmlFallback),
      hideUnmatched: Boolean(src.hideUnmatched),
      autoLoadMore: Boolean(src.autoLoadMore),
      workMode: src.workMode === 'apply' ? 'apply' : 'filter',
      greetingMode: ['default', 'fill', 'auto_send'].includes(src.greetingMode) ? src.greetingMode : 'default',
      dailyApplyLimit: clampInt(src.dailyApplyLimit, DEFAULT_PROFILE_SETTINGS.dailyApplyLimit, 1, 500),
      applyDelayMin,
      applyDelayMax,
      fallbackGreeting: String(src.fallbackGreeting || ''),
      aiPreset: Object.prototype.hasOwnProperty.call(AI_PRESETS, src.aiPreset) ? src.aiPreset : 'deepseek',
      aiBaseUrl: String(src.aiBaseUrl || '').trim(),
      aiApiKey: String(src.aiApiKey || '').trim(),
      aiModel: String(src.aiModel || '').trim(),
      aiMatchEnabled: Boolean(src.aiMatchEnabled),
      aiMatchMinScore: clampInt(src.aiMatchMinScore, DEFAULT_PROFILE_SETTINGS.aiMatchMinScore, 0, 100),
      aiGreetingEnabled: Boolean(src.aiGreetingEnabled),
      resumeText: String(src.resumeText || ''),
      aiGreetingPrompt: String(src.aiGreetingPrompt || DEFAULT_GREETING_PROMPT),
      aiMatchPrompt: String(src.aiMatchPrompt || DEFAULT_MATCH_PROMPT),
      aiReplyEnabled: Boolean(src.aiReplyEnabled),
      aiReplyStyle: REPLY_STYLES.some((x) => x.value === src.aiReplyStyle) ? src.aiReplyStyle : 'warm',
      aiReplyExtraPrompt: String(src.aiReplyExtraPrompt || '').slice(0, 300),
      aiReplyPrompt: String(src.aiReplyPrompt || DEFAULT_REPLY_PROMPT).slice(0, 4000)
    };
  }

  /** 将当前生效的核心筛选规则归纳为紧凑标签，便于用户在概览页一目了然 */
  function summarizeActiveRules(settings) {
    const s = settings || DEFAULT_PROFILE_SETTINGS;
    const pills = [];
    const activity = s.maxActiveRank === 0 ? '仅在线' : s.maxActiveRank === 10 ? '含半年前' : rankLabel(s.maxActiveRank).replace(/活跃$/, '');
    pills.push({ label: activity, target: 'active', tone: 'accent' });
    if (s.minSalaryK > 0 && s.maxSalaryK > 0) pills.push({ label: `${s.minSalaryK}–${s.maxSalaryK}K`, target: 'sal-min' });
    else if (s.minSalaryK > 0) pills.push({ label: `≥${s.minSalaryK}K`, target: 'sal-min' });
    else if (s.maxSalaryK > 0) pills.push({ label: `≤${s.maxSalaryK}K`, target: 'sal-max' });
    if (s.aiMatchEnabled) pills.push({ label: `AI ≥${s.aiMatchMinScore}分`, tone: 'ai', target: 'ai-score' });
    for (const [value, label, target] of [
      [s.includeWords, '包含', 'inc'], [s.excludeWords, '排除', 'exc'],
      [s.excludeCompanies, '排除公司', 'exc-com'], [s.jdIncludeWords, '描述包含', 'jd-inc'],
      [s.jdExcludeWords, '描述排除', 'jd-exc']
    ]) {
      const count = splitWords(value).length;
      if (count) pills.push({ label: `${label} ${count}`, target });
    }
    if (s.excludeHunter || s.useOutsourceList || s.scanJdOutsource) {
      const flags = [];
      if (s.excludeHunter) flags.push('猎头');
      if (s.useOutsourceList || s.scanJdOutsource) flags.push('外包');
      const target = s.excludeHunter ? 'hunter' : s.useOutsourceList ? 'outsource' : 'jd-outsource';
      pills.push({ label: `拦截:${flags.join('/')}`, tone: 'warn', target });
    }
    if (s.dedupeCompany) pills.push({ label: '去重', target: 'dedupe' });
    return pills;
  }

  function renderTemplate(tpl, vars) {
    return String(tpl || '').replace(/\{\{(\w+)\}\}/g, (_, k) => (vars[k] == null ? '' : String(vars[k])));
  }

  function parseAiMatchResponse(raw) {
    const text = String(raw || '')
      .replace(/<think>[\s\S]*?<\/think>/gi, '')
      .replace(/```(?:json)?/gi, '')
      .replace(/```/g, '')
      .trim();
    const candidates = text.match(/\{[^{}]*\}/g) || [];
    const whole = text.match(/\{[\s\S]*\}/);
    if (whole) candidates.unshift(whole[0]);
    for (const c of candidates) {
      try {
        const obj = JSON.parse(c);
        const score = Number(obj.score);
        if (Number.isFinite(score)) {
          return {
            score: Math.max(0, Math.min(100, Math.round(score))),
            reason: String(obj.reason || '').trim().slice(0, 80)
          };
        }
      } catch (e) { /* try next candidate */ }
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

  /**
   * 解析聊天回复助手的 AI 输出，兼容 JSON 数组、对象包裹与编号列表。
   * 返回去重后的 1~limit 条候选回复。
   */
  function parseAiReplies(raw, limit = 3) {
    const max = Math.max(1, Math.min(5, Number(limit) || 3));
    const text = String(raw || '')
      .replace(/<think>[\s\S]*?<\/think>/gi, '')
      .replace(/```(?:json|text|javascript)?/gi, '')
      .replace(/```/g, '')
      .trim();
    if (!text) return [];

    const clean = (value) => String(value || '')
      .replace(/^\s*[（(]\s*(?:回复|建议)?\s*[1-9一二三四五六]\s*[)）]\s*/, '')
      .replace(/^\s*(?:回复|建议|选项|方案)\s*[1-9一二三四五六]?\s*[.、:：\-]\s*/, '')
      .replace(/^\s*[1-9一二三四五六]\s*[.、:：)）\-]\s*/, '')
      .replace(/^\s*[-*•]\s*/, '')
      .replace(/^["'“「『]+|["'”」』]+$/g, '')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 220);

    const out = [];
    const push = (value) => {
      const v = clean(value);
      if (v.length < 2 || out.some((x) => x === v)) return;
      out.push(v);
    };

    const arrayStart = text.indexOf('[');
    const arrayEnd = text.lastIndexOf(']');
    if (arrayStart >= 0 && arrayEnd > arrayStart) {
      try {
        const arr = JSON.parse(text.slice(arrayStart, arrayEnd + 1));
        if (Array.isArray(arr)) {
          arr.forEach((item) => push(typeof item === 'string'
            ? item
            : (item && (item.text || item.reply || item.content)) || ''));
        }
      } catch (e) { /* 继续尝试其他格式 */ }
    }

    if (!out.length) {
      const objStart = text.indexOf('{');
      const objEnd = text.lastIndexOf('}');
      if (objStart >= 0 && objEnd > objStart) {
        try {
          const obj = JSON.parse(text.slice(objStart, objEnd + 1));
          const arr = obj && (obj.replies || obj.suggestions || obj.items || obj.list);
          if (Array.isArray(arr)) {
            arr.forEach((item) => push(typeof item === 'string'
              ? item
              : (item && (item.text || item.reply || item.content)) || ''));
          }
        } catch (e) { /* 继续尝试其他格式 */ }
      }
    }

    if (!out.length) {
      text.split(/\r?\n/).map(clean).filter((s) => s.length >= 4).forEach(push);
    }
    if (!out.length) push(text.replace(/[\[\]{}]/g, ''));
    return out.slice(0, max);
  }

  const ICON_PATHS = {
    pin: '<path d="M20 10c0 6-8 12-8 12S4 16 4 10a8 8 0 1 1 16 0Z"/><circle cx="12" cy="10" r="2.8"/>',
    chevronDown: '<path d="m6 9 6 6 6-6"/>',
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
    cpu: '<rect x="4" y="4" width="16" height="16" rx="2"/><rect x="9" y="9" width="6" height="6"/><line x1="9" y1="1" x2="9" y2="4"/><line x1="15" y1="1" x2="15" y2="4"/><line x1="9" y1="20" x2="9" y2="23"/><line x1="15" y1="20" x2="15" y2="23"/><line x1="20" y1="9" x2="23" y2="9"/><line x1="20" y1="14" x2="23" y2="14"/><line x1="1" y1="9" x2="4" y2="9"/><line x1="1" y1="14" x2="4" y2="14"/>',
    copy: '<rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/>',
    message: '<path d="M21 15a4 4 0 0 1-4 4H8l-5 3V7a4 4 0 0 1 4-4h10a4 4 0 0 1 4 4z"/><path d="M8 9h8"/><path d="M8 13h5"/>',
    undo: '<polyline points="9 14 4 9 9 4"/><path d="M20 20v-7a4 4 0 0 0-4-4H4"/>',
    zap: '<polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"/>',
    user: '<path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/>',
    sort: '<line x1="11" y1="5" x2="21" y2="5"/><line x1="11" y1="12" x2="18" y2="12"/><line x1="11" y1="19" x2="15" y2="19"/><polyline points="3 8 6 5 9 8"/><line x1="6" y1="5" x2="6" y2="19"/>',
    checkCircle: '<path d="M22 11.08V12a10 10 0 1 1-5.93-9.14"/><polyline points="22 4 12 14.01 9 11.01"/>'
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
    ACTIVE_THEME,
    ACTIVE_LEVELS, UNKNOWN_RANK, parseActiveRank, rankLabel,
    HOT_CITIES, CITY_TABS, CITY_GROUPS, CITIES, getCityName,
    parseBossCityGroups, parseBossCityGroupMap, buildCityOptionsHtml, mountCityDialog,
    DEGREES, SCALES, EXPERIENCES, OUTSOURCE_COMPANIES,
    AI_PRESETS, DEFAULT_GREETING_PROMPT, DEFAULT_MATCH_PROMPT,
    REPLY_STYLES, DEFAULT_REPLY_PROMPT,
    DEFAULT_SETTINGS: DEFAULT_PROFILE_SETTINGS, DEFAULT_PROFILE_SETTINGS,
    createProfile, normalizeStore, sanitizeSettings, summarizeActiveRules, todayKey,
    splitWords, parseSalary, isNonMonthlySalary, renderTemplate, parseAiMatchResponse, cleanGreetingText, parseAiReplies,
    escapeHtml, escapeRegex, sanitizeFilename, getExtVersion, pruneCache, pruneAppliedMap,
    parseBossBlockUntil, humanDelayMs, nextRandomThreshold, jitterCooldownMs,
    icon, compareSemver, RULE_KEYS, extractRuleSettings, exportRulesPayload, parseImportedRules,
    extAlive, onExtInvalidated, storageGet, storageSet, storageRemove
  };
})(typeof window !== 'undefined' ? window : self);
