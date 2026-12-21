/* =========================================================
   词芽 3500 — 每天 25 个新词，140 天种下一片词林
   纯前端、离线可用、数据保存在浏览器 localStorage；可选 Supabase 云同步
   ========================================================= */
(function () {
  'use strict';

  const WORDS = Array.isArray(window.WORDS) ? window.WORDS : [];
  const WORD_MAP = new Map(WORDS.map((item) => [item.w.toLowerCase(), item]));
  const STORAGE_KEY = 'ciya3500_v1';
  const BACKUP_KEY = 'ciya3500_v1_backup';
  // 旧键名沿用；值表示“下次同步必须用本机状态覆盖云端”（重置 / 导入 / 恢复备份）。
  const OVERWRITE_PENDING_KEY = 'ciya3500_reset_pending';
  const CLOUD_URL = 'https://afzovvufldfhxgsbuagp.supabase.co';
  const CLOUD_KEY = 'sb_publishable_JW3Isd8jccm0ZO1xK89BPw_GgyLLWIS';
  const CLOUD_SESSION_KEY = 'ciya3500_cloud_v1';
  const DAYS_PER_UNIT = 10;
  const INTERVALS = [1, 3, 7, 15, 30, 60];
  const GOAL_OPTIONS = [15, 20, 25, 30, 50];
  const UNIT_NAMES = ['破土', '抽芽', '展叶', '追光', '听风', '沐雨', '成荫', '开花', '结果', '乘风', '远行', '扎根', '成林', '词海'];

  let state = loadState();
  let route = parseRoute();
  let lesson = null;
  let result = null;
  let audioCtx = null;
  let toastTimer = null;
  let storageWarningShown = false;
  let modal = null;
  let composing = false;
  let ui = {
    reviewTab: 'due',
    wordbookFilter: 'all',
    wordbookQuery: '',
    wordbookLimit: 60,
    focusWordbook: false,
    wordbookCaret: null,
    lessonHint: false
  };
  let cloud = createCloudState();

  /* ---------------------------------------------------------
     small utilities
     --------------------------------------------------------- */
  function $(selector, root) {
    return (root || document).querySelector(selector);
  }

  function $$(selector, root) {
    return Array.from((root || document).querySelectorAll(selector));
  }

  function escapeHtml(value) {
    return String(value == null ? '' : value).replace(/[&<>"']/g, (ch) => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    })[ch]);
  }

  function escapeRegExp(value) {
    return String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }

  function clamp(value, min, max) {
    return Math.max(min, Math.min(max, value));
  }

  function pad(value) {
    return String(value).padStart(2, '0');
  }

  function todayStr(date) {
    const d = date || new Date();
    return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
  }

  function parseDate(value) {
    const parts = String(value).split('-').map(Number);
    return new Date(parts[0], parts[1] - 1, parts[2]);
  }

  function addDays(value, days) {
    const d = parseDate(value);
    d.setDate(d.getDate() + days);
    return todayStr(d);
  }

  function dateDiff(a, b) {
    return Math.round((parseDate(b) - parseDate(a)) / 86400000);
  }

  function isDateString(value) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(value))) return false;
    const date = parseDate(value);
    return !Number.isNaN(date.getTime()) && todayStr(date) === String(value);
  }

  function fmtDate(value) {
    if (!value) return '—';
    const d = parseDate(value);
    return (d.getMonth() + 1) + '月' + d.getDate() + '日';
  }

  function shuffle(array) {
    const copy = array.slice();
    for (let i = copy.length - 1; i > 0; i -= 1) {
      const j = Math.floor(Math.random() * (i + 1));
      [copy[i], copy[j]] = [copy[j], copy[i]];
    }
    return copy;
  }

  function sample(array, count) {
    return shuffle(array).slice(0, count);
  }

  function formatNumber(value) {
    return Number(value || 0).toLocaleString('zh-CN');
  }

  function getWord(word) {
    return WORD_MAP.get(String(word || '').toLowerCase()) || null;
  }

  function normalizeWord(word) {
    return String(word || '').trim().toLowerCase();
  }

  function highlightExample(sentence, word) {
    const safe = escapeHtml(sentence);
    const safeWord = escapeHtml(word);
    try {
      const re = new RegExp('\\b(' + escapeRegExp(safeWord) + ')\\b', 'i');
      return safe.replace(re, '<mark>$1</mark>');
    } catch (error) {
      return safe;
    }
  }

  function blankExample(sentence, word) {
    const safeWord = escapeHtml(word);
    try {
      const re = new RegExp('\\b' + escapeRegExp(safeWord) + '\\b', 'i');
      return escapeHtml(sentence).replace(re, '<span class="blank">____</span>');
    } catch (error) {
      return escapeHtml(sentence);
    }
  }

  function getPhonetic(word) {
    if (!word) return '';
    if (state.profile.accent === 'en-GB') return word.k || word.p || '';
    return word.p || word.k || '';
  }

  function getGreeting() {
    const hour = new Date().getHours();
    if (hour < 6) return '夜深了';
    if (hour < 11) return '早上好';
    if (hour < 14) return '中午好';
    if (hour < 18) return '下午好';
    return '晚上好';
  }

  /* ---------------------------------------------------------
     state
     --------------------------------------------------------- */
  function defaultState() {
    return {
      version: 1,
      profile: {
        name: '',
        dailyGoal: 25,
        accent: 'en-US',
        rate: 0.9,
        sound: true,
        autoPlay: true
      },
      startDate: todayStr(),
      xp: 0,
      bestStreak: 0,
      days: {},
      words: {},
      badges: {},
      settings: {},
      resetAt: '',
      updatedAt: ''
    };
  }

  function safeCount(value) {
    const number = Number(value);
    return Number.isFinite(number) ? Math.max(0, Math.round(number)) : 0;
  }

  function toBool(value, fallback) {
    if (value === undefined || value === null) return fallback;
    if (typeof value === 'boolean') return value;
    if (typeof value === 'number') return value !== 0;
    if (typeof value === 'string') return value === '1' || value.toLowerCase() === 'true';
    return fallback;
  }

  function sanitizeProfile(raw) {
    const source = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
    const goal = Number(source.dailyGoal);
    const rate = Number(source.rate);
    return {
      name: typeof source.name === 'string' ? source.name.slice(0, 20) : '',
      dailyGoal: GOAL_OPTIONS.includes(goal) ? goal : 25,
      accent: source.accent === 'en-GB' ? 'en-GB' : 'en-US',
      rate: Number.isFinite(rate) ? clamp(rate, 0.6, 1.2) : 0.9,
      sound: toBool(source.sound, true),
      autoPlay: toBool(source.autoPlay, true)
    };
  }

  function sanitizeDays(raw) {
    const out = {};
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
    Object.keys(raw).forEach((key) => {
      if (!isDateString(key)) return;
      const entry = raw[key];
      if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return;
      out[key] = {
        n: safeCount(entry.n),
        r: safeCount(entry.r),
        c: safeCount(entry.c),
        w: safeCount(entry.w),
        xp: safeCount(entry.xp)
      };
    });
    return out;
  }

  function sanitizeWords(raw) {
    const out = {};
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
    Object.keys(raw).forEach((key) => {
      const normalized = normalizeWord(key);
      const word = getWord(normalized);
      const entry = raw[key];
      if (!word || !entry || typeof entry !== 'object' || Array.isArray(entry)) return;
      const intro = isDateString(entry.i) ? entry.i : todayStr();
      const wrong = toBool(entry.q, false);
      out[normalized] = {
        b: wrong ? 1 : clamp(Math.round(Number(entry.b) || 1), 1, 6),
        i: intro,
        d: isDateString(entry.d) ? entry.d : addDays(intro, 1),
        r: safeCount(entry.r),
        w: safeCount(entry.w),
        l: safeCount(entry.l),
        q: wrong,
        last: isDateString(entry.last) ? entry.last : intro
      };
    });
    return out;
  }

  function sanitizeBadges(raw) {
    const out = {};
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
    if (toBool(raw.perfect, false)) out.perfect = true;
    return out;
  }

  function latestActivityDate(words, days) {
    let latest = '';
    Object.keys(words || {}).forEach(function (key) {
      const last = words[key] && words[key].last;
      if (isDateString(last) && last > latest) latest = last;
    });
    Object.keys(days || {}).forEach(function (key) {
      if (isDateString(key) && key > latest) latest = key;
    });
    return latest;
  }

  function inferUpdatedAt(source, words, days) {
    if (typeof source.updatedAt === 'string' && !Number.isNaN(Date.parse(source.updatedAt))) {
      return source.updatedAt;
    }
    const latest = latestActivityDate(words, days);
    if (latest) {
      const date = new Date(latest + 'T00:00:00');
      if (!Number.isNaN(date.getTime())) return date.toISOString();
    }
    if (isDateString(source.startDate) && (Object.keys(words).length || Object.keys(days).length || Number(source.xp) > 0)) {
      const date = new Date(source.startDate + 'T00:00:00');
      if (!Number.isNaN(date.getTime())) return date.toISOString();
    }
    return '';
  }

  function sanitizeState(raw) {
    const base = defaultState();
    const source = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
    const days = sanitizeDays(source.days);
    const words = sanitizeWords(source.words);
    return {
      version: 1,
      profile: sanitizeProfile(source.profile),
      startDate: isDateString(source.startDate) ? source.startDate : base.startDate,
      xp: safeCount(source.xp),
      bestStreak: safeCount(source.bestStreak),
      days: days,
      words: words,
      badges: sanitizeBadges(source.badges),
      settings: {},
      resetAt: (typeof source.resetAt === 'string' && !Number.isNaN(Date.parse(source.resetAt))) ? source.resetAt : '',
      updatedAt: inferUpdatedAt(source, words, days)
    };
  }

  function loadState() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return defaultState();
      return sanitizeState(JSON.parse(raw));
    } catch (error) {
      return defaultState();
    }
  }

  function persistState() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
      return true;
    } catch (error) {
      if (!storageWarningShown) {
        storageWarningShown = true;
        showToast('进度保存失败：浏览器本地存储不可用或已满。请导出 JSON 备份。', 'bad', 6000);
      }
      return false;
    }
  }

  function saveState() {
    state.updatedAt = new Date().toISOString();
    const saved = persistState();
    if (saved) scheduleCloudSync();
    return saved;
  }

  function readLocalBackup() {
    try {
      const raw = localStorage.getItem(BACKUP_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      if (!parsed || !parsed.state) return null;
      return parsed;
    } catch (error) {
      return null;
    }
  }

  function writeLocalBackup(reason) {
    if (!hasProgress(state)) return;
    try {
      localStorage.setItem(BACKUP_KEY, JSON.stringify({
        savedAt: new Date().toISOString(),
        reason: reason || '',
        state: state
      }));
    } catch (error) {
      // A backup is best-effort; never block the main action because of it.
    }
  }

  function restoreLocalBackup() {
    const backup = readLocalBackup();
    if (!backup) {
      showToast('没有可恢复的本机备份');
      return;
    }
    if (!window.confirm('恢复备份会用备份覆盖当前进度' + (cloud.session ? '和云端进度' : '') + '，确定？')) return;
    if (cloud.session) markOverwritePending();
    state = sanitizeState(backup.state);
    state.updatedAt = backup.savedAt || state.updatedAt || new Date().toISOString();
    saveState();
    render();
    showToast('已恢复上次本机进度');
  }

  function markOverwritePending() {
    try {
      const userId = cloud.session && cloud.session.user && cloud.session.user.id;
      localStorage.setItem(OVERWRITE_PENDING_KEY, userId || '1');
    } catch (error) { /* ignore */ }
  }

  function clearOverwritePending() {
    try { localStorage.removeItem(OVERWRITE_PENDING_KEY); } catch (error) { /* ignore */ }
  }

  function isOverwritePending() {
    try {
      const value = localStorage.getItem(OVERWRITE_PENDING_KEY);
      if (!value) return false;
      if (value === '1') return true;
      const userId = cloud.session && cloud.session.user && cloud.session.user.id;
      return !!userId && value === userId;
    } catch (error) {
      return false;
    }
  }

  function storageAvailable() {
    try {
      const key = '__ciya_storage_test__';
      localStorage.setItem(key, '1');
      localStorage.removeItem(key);
      return true;
    } catch (error) {
      return false;
    }
  }

  /* ---------------------------------------------------------
     cloud sync (Supabase Auth + Postgres)
     --------------------------------------------------------- */
  function readCloudSession() {
    try {
      const raw = localStorage.getItem(CLOUD_SESSION_KEY);
      if (!raw) return null;
      const session = JSON.parse(raw);
      if (!session || !session.access_token || !session.refresh_token || !session.user) return null;
      return session;
    } catch (error) {
      return null;
    }
  }

  function writeCloudSession(session) {
    try {
      localStorage.setItem(CLOUD_SESSION_KEY, JSON.stringify(session));
    } catch (error) {
      // The session stays in memory for this page; the user can sign in again next time.
    }
  }

  function clearCloudSession() {
    try {
      localStorage.removeItem(CLOUD_SESSION_KEY);
    } catch (error) {
      // ignore
    }
  }

  function createCloudState() {
    const session = readCloudSession();
    return {
      session: session,
      user: session ? session.user : null,
      status: session ? 'signed-in' : 'signed-out',
      error: '',
      message: '',
      email: '',
      lastSync: 0,
      syncing: false,
      authBusy: false,
      applying: false,
      pendingSync: '',
      syncTimer: null
    };
  }

  function cloudHeaders(session) {
    return {
      apikey: CLOUD_KEY,
      Authorization: 'Bearer ' + session.access_token,
      'Content-Type': 'application/json'
    };
  }

  async function cloudRequest(path, options) {
    let response;
    try {
      response = await fetch(CLOUD_URL + path, options);
    } catch (error) {
      const networkError = new Error('网络连接失败，请检查网络');
      networkError.network = true;
      throw networkError;
    }
    const text = await response.text();
    let data = null;
    if (text) {
      try {
        data = JSON.parse(text);
      } catch (error) {
        data = text;
      }
    }
    if (!response.ok) {
      const message = data && (data.error_description || data.msg || data.error || data.message) || ('请求失败（' + response.status + '）');
      const requestError = new Error(message);
      requestError.status = response.status;
      requestError.data = data;
      throw requestError;
    }
    return data;
  }

  function cloudErrorMessage(error) {
    const raw = error && error.message ? String(error.message) : '同步失败';
    const map = {
      'invalid login credentials': '邮箱或密码不正确',
      'email not confirmed': '邮箱还没验证，请先点击邮件里的链接',
      'user already registered': '这个邮箱已经注册过了，直接登录即可',
      'password should be at least 6 characters': '密码至少 6 位',
      'email rate limit exceeded': '发送太频繁，请稍后再试',
      'email address': '邮箱格式不正确，请换一个邮箱',
      'invalid email': '邮箱格式不正确，请换一个邮箱',
      'jwt expired': '登录已过期，请重新登录',
      'invalid jwt': '登录已过期，请重新登录',
      'refresh token': '登录已过期，请重新登录',
      'failed to fetch': '网络连接失败，请检查网络',
      'networkerror when attempting to fetch resource.': '网络连接失败，请检查网络'
    };
    const lower = raw.toLowerCase();
    for (const key of Object.keys(map)) {
      if (lower.includes(key)) return map[key];
    }
    return raw;
  }

  function saveCloudSessionFromAuth(data) {
    if (!data || !data.access_token || !data.user) throw new Error('登录失败');
    const session = {
      access_token: data.access_token,
      refresh_token: data.refresh_token,
      expires_in: data.expires_in,
      expires_at: Math.floor(Date.now() / 1000) + (Number(data.expires_in) || 3600),
      user: data.user
    };
    writeCloudSession(session);
    cloud.session = session;
    cloud.user = session.user;
    return session;
  }

  async function cloudSignIn(email, password) {
    const data = await cloudRequest('/auth/v1/token?grant_type=password', {
      method: 'POST',
      headers: { apikey: CLOUD_KEY, 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: email, password: password })
    });
    return saveCloudSessionFromAuth(data);
  }

  async function cloudSignUp(email, password) {
    const data = await cloudRequest('/auth/v1/signup', {
      method: 'POST',
      headers: { apikey: CLOUD_KEY, 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: email, password: password })
    });
    if (data && data.access_token) {
      saveCloudSessionFromAuth(data);
      return { confirmed: true, message: '' };
    }
    if (data && Array.isArray(data.identities) && data.identities.length === 0) {
      return { confirmed: false, message: '这个邮箱可能已经注册过了，请直接点“登录”。' };
    }
    return { confirmed: false, message: '验证邮件已发送，请点击邮件里的链接后再回来登录。' };
  }

  async function ensureFreshSession() {
    if (!cloud.session) throw new Error('未登录');
    const now = Math.floor(Date.now() / 1000);
    if (!cloud.session.expires_at || cloud.session.expires_at > now + 60) return cloud.session;
    if (!cloud.session.refresh_token) {
      clearCloudSession();
      cloud.session = null;
      cloud.user = null;
      cloud.status = 'signed-out';
      throw new Error('登录已过期，请重新登录');
    }
    try {
      const data = await cloudRequest('/auth/v1/token?grant_type=refresh_token', {
        method: 'POST',
        headers: { apikey: CLOUD_KEY, 'Content-Type': 'application/json' },
        body: JSON.stringify({ refresh_token: cloud.session.refresh_token })
      });
      return saveCloudSessionFromAuth(data);
    } catch (error) {
      clearCloudSession();
      cloud.session = null;
      cloud.user = null;
      cloud.status = 'signed-out';
      throw new Error('登录已过期，请重新登录');
    }
  }

  async function fetchCloudProgress() {
    const session = await ensureFreshSession();
    const data = await cloudRequest('/rest/v1/progress?select=user_id,data,updated_at&user_id=eq.' + encodeURIComponent(session.user.id), {
      headers: cloudHeaders(session)
    });
    return Array.isArray(data) ? (data[0] || null) : null;
  }

  async function uploadCloudProgress(data) {
    const session = await ensureFreshSession();
    await cloudRequest('/rest/v1/progress?on_conflict=user_id', {
      method: 'POST',
      headers: Object.assign({}, cloudHeaders(session), { Prefer: 'resolution=merge-duplicates,return=minimal' }),
      body: JSON.stringify({
        user_id: session.user.id,
        data: data,
        updated_at: new Date().toISOString()
      })
    });
  }

  function hasProgress(data) {
    if (!data) return false;
    return Object.keys(data.words || {}).length > 0 || Object.keys(data.days || {}).length > 0 || Number(data.xp || 0) > 0;
  }

  function canonicalize(value) {
    if (Array.isArray(value)) return value.map(canonicalize);
    if (value && typeof value === 'object') {
      const out = {};
      Object.keys(value).sort().forEach(function (key) {
        out[key] = canonicalize(value[key]);
      });
      return out;
    }
    return value;
  }

  function stateFingerprint(data) {
    const copy = {};
    Object.keys(data || {}).forEach(function (key) {
      if (key !== 'updatedAt') copy[key] = data[key];
    });
    return JSON.stringify(canonicalize(copy));
  }

  function mergeWordState(a, b, preferA) {
    if (!a) return b;
    if (!b) return a;
    const aLast = a.last || '';
    const bLast = b.last || '';
    if (aLast !== bLast) return aLast > bLast ? a : b;
    if (preferA !== null) return preferA ? a : b;
    if ((Number(a.b) || 0) !== (Number(b.b) || 0)) return (Number(a.b) || 0) > (Number(b.b) || 0) ? a : b;
    if ((Number(a.r) || 0) !== (Number(b.r) || 0)) return (Number(a.r) || 0) > (Number(b.r) || 0) ? a : b;
    if ((Number(a.w) || 0) !== (Number(b.w) || 0)) return (Number(a.w) || 0) < (Number(b.w) || 0) ? a : b;
    if ((a.d || '') !== (b.d || '')) return (a.d || '') < (b.d || '') ? a : b;
    return a;
  }

  function mergeWords(a, b, preferA) {
    const out = {};
    const keys = Object.keys(a || {}).concat(Object.keys(b || {}));
    keys.forEach(function (key) {
      if (Object.prototype.hasOwnProperty.call(out, key)) return;
      out[key] = mergeWordState((a && a[key]) || null, (b && b[key]) || null, preferA);
    });
    return out;
  }

  function mergeDays(a, b) {
    const out = {};
    const keys = Object.keys(a || {}).concat(Object.keys(b || {}));
    keys.forEach(function (key) {
      if (Object.prototype.hasOwnProperty.call(out, key)) return;
      const da = (a && a[key]) || {};
      const db = (b && b[key]) || {};
      out[key] = {
        n: Math.max(Number(da.n) || 0, Number(db.n) || 0),
        r: Math.max(Number(da.r) || 0, Number(db.r) || 0),
        c: Math.max(Number(da.c) || 0, Number(db.c) || 0),
        w: Math.max(Number(da.w) || 0, Number(db.w) || 0),
        xp: Math.max(Number(da.xp) || 0, Number(db.xp) || 0)
      };
    });
    return out;
  }

  function mergeStates(localState, cloudState) {
    const a = sanitizeState(localState);
    const b = sanitizeState(cloudState);
    const aTime = Date.parse(a.updatedAt || '') || 0;
    const bTime = Date.parse(b.updatedAt || '') || 0;
    const preferA = aTime === bTime ? null : aTime > bTime;
    const aReset = Date.parse(a.resetAt || '') || 0;
    const bReset = Date.parse(b.resetAt || '') || 0;
    const resetAt = aReset > bReset ? a.resetAt : (bReset > aReset ? b.resetAt : (a.resetAt || b.resetAt || ''));
    const profile = preferA === null
      ? (JSON.stringify(a.profile) >= JSON.stringify(b.profile) ? a.profile : b.profile)
      : (preferA ? a.profile : b.profile);
    const startDate = (a.startDate && b.startDate)
      ? (a.startDate < b.startDate ? a.startDate : b.startDate)
      : (a.startDate || b.startDate || defaultState().startDate);
    return {
      version: 1,
      profile: profile,
      startDate: startDate,
      xp: Math.max(Number(a.xp) || 0, Number(b.xp) || 0),
      bestStreak: Math.max(Number(a.bestStreak) || 0, Number(b.bestStreak) || 0),
      days: mergeDays(a.days, b.days),
      words: mergeWords(a.words, b.words, preferA),
      badges: Object.assign({}, a.badges, b.badges),
      settings: {},
      resetAt: resetAt,
      updatedAt: ''
    };
  }

  function planCloudSync(row) {
    const cloudState = sanitizeState(row && row.data);
    const localHas = hasProgress(state);
    const cloudHas = hasProgress(cloudState);
    const localResetAt = Date.parse(state.resetAt || '') || 0;
    const cloudResetAt = Date.parse(cloudState.resetAt || '') || 0;
    const localUpdated = Date.parse(state.updatedAt || '') || 0;
    const cloudUpdated = Date.parse(cloudState.updatedAt || '') || 0;

    // 重置会清掉重置时间之前保存的进度。
    if (cloudResetAt > localResetAt && cloudResetAt > localUpdated && localHas) {
      return { action: 'apply', merged: null, reason: 'reset-cloud' };
    }
    if (localResetAt > cloudResetAt && localResetAt > cloudUpdated && cloudHas) {
      return { action: 'upload', merged: null, reason: 'reset-local' };
    }

    if (!cloudHas) {
      if (!localHas) return { action: 'none', merged: null, reason: 'both-empty' };
      if (cloudResetAt > localResetAt) {
        return { action: 'merge', merged: mergeStates(state, cloudState), reason: 'merge-reset' };
      }
      return { action: 'upload', merged: null, reason: 'cloud-empty' };
    }
    if (!localHas) {
      return { action: 'apply', merged: null, reason: 'local-empty' };
    }

    const merged = mergeStates(state, cloudState);
    const localFp = stateFingerprint(state);
    const cloudFp = stateFingerprint(cloudState);
    const mergedFp = stateFingerprint(merged);
    if (mergedFp === localFp) {
      return { action: cloudFp === localFp ? 'none' : 'upload', merged: null, reason: 'local-ahead' };
    }
    if (mergedFp === cloudFp) {
      return { action: localFp === cloudFp ? 'none' : 'apply', merged: null, reason: 'cloud-ahead' };
    }
    return { action: 'merge', merged: merged, reason: 'merge' };
  }

  function applyCloudState(row) {
    cloud.applying = true;
    try {
      writeLocalBackup('cloud-restore');
      state = sanitizeState(row.data);
      state.updatedAt = (row.data && row.data.updatedAt) || row.updated_at || state.updatedAt || new Date().toISOString();
      persistState();
    } finally {
      cloud.applying = false;
    }
    if (route !== 'lesson' && route !== 'result' && !modal) render();
  }

  function applyMergedState(merged) {
    cloud.applying = true;
    try {
      writeLocalBackup('merge');
      state = sanitizeState(merged);
      state.updatedAt = new Date().toISOString();
      persistState();
    } finally {
      cloud.applying = false;
    }
    if (route !== 'lesson' && route !== 'result' && !modal) render();
  }

  async function syncAfterLogin(options) {
    const opts = options || {};
    if (!cloud.session) return;
    if (navigator.onLine === false) {
      cloud.status = 'offline';
      cloud.error = '';
      refreshCloudUI();
      return;
    }
    if (cloud.syncing) {
      cloud.pendingSync = 'compare';
      return;
    }
    cloud.syncing = true;
    cloud.status = 'syncing';
    cloud.error = '';
    refreshCloudUI();
    try {
      if (isOverwritePending()) {
        await uploadCloudProgress(state);
        clearOverwritePending();
        cloud.status = 'synced';
        cloud.error = '';
        cloud.lastSync = Date.now();
        if (!opts.silent) showToast('已同步本机进度到云端');
        return;
      }
      const row = await fetchCloudProgress();
      const plan = planCloudSync(row);
      if (plan.action === 'upload') {
        await uploadCloudProgress(state);
        cloud.status = 'synced';
        cloud.error = '';
        cloud.lastSync = Date.now();
        if (!opts.silent) showToast(plan.reason === 'reset-local' ? '本机重置已同步到云端' : '本机进度已上传到云端');
      } else if (plan.action === 'apply') {
        cloud.status = 'synced';
        cloud.error = '';
        cloud.lastSync = Date.now();
        applyCloudState(row);
        if (!opts.silent) showToast(plan.reason === 'reset-cloud' ? '已同步云端重置' : '已从云端恢复进度');
      } else if (plan.action === 'merge') {
        applyMergedState(plan.merged);
        await uploadCloudProgress(state);
        cloud.status = 'synced';
        cloud.error = '';
        cloud.lastSync = Date.now();
        if (!opts.silent) showToast(plan.reason === 'merge-reset' ? '本机进度已上传到云端' : '已合并两台设备的学习进度');
      } else {
        cloud.status = 'synced';
        cloud.error = '';
        cloud.lastSync = Date.now();
        if (!opts.silent && plan.reason === 'both-empty') showToast('已连接云端，进度会自动保存');
      }
    } catch (error) {
      cloud.status = navigator.onLine === false ? 'offline' : 'error';
      cloud.error = cloudErrorMessage(error);
      if (!opts.silent) showToast('云同步失败：' + cloud.error, 'bad', 5000);
      if (error.status === 401) {
        clearCloudSession();
        cloud.session = null;
        cloud.user = null;
        cloud.status = 'signed-out';
      }
    } finally {
      cloud.syncing = false;
      const pending = cloud.pendingSync;
      cloud.pendingSync = '';
      refreshCloudUI();
      if (pending === 'compare') syncAfterLogin({ silent: true });
      else if (pending === 'upload') scheduleCloudSync();
    }
  }

  async function syncToCloud(options) {
    const opts = options || {};
    if (!cloud.session) return;
    if (navigator.onLine === false) {
      cloud.status = 'offline';
      refreshCloudUI();
      return;
    }
    if (cloud.syncing) {
      if (cloud.pendingSync !== 'compare') cloud.pendingSync = 'upload';
      return;
    }
    cloud.syncing = true;
    cloud.status = 'syncing';
    cloud.error = '';
    refreshCloudUI();
    try {
      await uploadCloudProgress(state);
      if (isOverwritePending()) clearOverwritePending();
      cloud.status = 'synced';
      cloud.error = '';
      cloud.lastSync = Date.now();
      if (!opts.silent) showToast('已同步到云端');
    } catch (error) {
      cloud.status = navigator.onLine === false ? 'offline' : 'error';
      cloud.error = cloudErrorMessage(error);
      if (!opts.silent) showToast('云同步失败：' + cloud.error, 'bad', 5000);
      if (error.status === 401) {
        clearCloudSession();
        cloud.session = null;
        cloud.user = null;
        cloud.status = 'signed-out';
      }
    } finally {
      cloud.syncing = false;
      const pending = cloud.pendingSync;
      cloud.pendingSync = '';
      refreshCloudUI();
      if (pending === 'compare') syncAfterLogin({ silent: true });
      else if (pending === 'upload') scheduleCloudSync();
    }
  }

  function scheduleCloudSync() {
    if (!cloud.session || cloud.applying) return;
    if (cloud.syncTimer) clearTimeout(cloud.syncTimer);
    cloud.syncTimer = setTimeout(function () {
      cloud.syncTimer = null;
      syncToCloud({ silent: true });
    }, 1200);
  }

  function refreshCloudUI(force) {
    if (route !== 'profile') return;
    const panel = document.getElementById('cloud-panel');
    if (!panel) return;
    const active = document.activeElement;
    if (!force && active && panel.contains(active) && active.tagName === 'INPUT') return;
    panel.outerHTML = renderCloudPanel();
  }

  function renderCloudPanel() {
    if (cloud.session) {
      let statusText = '已登录';
      if (cloud.status === 'syncing') {
        statusText = '正在同步…';
      } else if (cloud.status === 'synced') {
        statusText = '已同步' + (cloud.lastSync ? ' · ' + new Date(cloud.lastSync).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' }) : '');
      } else if (cloud.status === 'offline') {
        statusText = '当前离线，联网后会自动同步';
      } else if (cloud.status === 'error') {
        statusText = '同步失败：' + (cloud.error || '请稍后重试');
      }
      const email = cloud.user && cloud.user.email ? escapeHtml(cloud.user.email) : '已登录';
      return '<section class="panel" id="cloud-panel">' +
        '<div class="panel-head"><div><div class="panel-title">云同步</div><div class="panel-sub">换手机登录同一账号，进度会自动恢复。</div></div></div>' +
        '<div class="cloud-signed-in">' +
          '<div class="cloud-email">' + email + '</div>' +
          '<div class="cloud-status">' + escapeHtml(statusText) + '</div>' +
          '<div class="data-actions" style="margin-top:12px">' +
            '<button class="btn btn-sm btn-soft" data-action="cloud-sync"' + (cloud.syncing ? ' disabled' : '') + '>' + (cloud.syncing ? '同步中…' : '立即同步') + '</button>' +
            '<button class="btn btn-sm" data-action="cloud-sign-out">退出登录</button>' +
          '</div>' +
          '<div class="small muted" style="margin-top:10px">本机进度会保留；退出后停止自动同步。</div>' +
        '</div>' +
      '</section>';
    }
    return '<section class="panel" id="cloud-panel">' +
      '<div class="panel-head"><div><div class="panel-title">云同步</div><div class="panel-sub">用邮箱注册 / 登录，换手机也能恢复进度。</div></div></div>' +
      '<div class="cloud-form">' +
        '<div class="field"><label for="cloud-email">邮箱</label><input id="cloud-email" type="email" autocomplete="email" value="' + escapeHtml(cloud.email || '') + '" placeholder="name@example.com"></div>' +
        '<div class="field"><label for="cloud-password">密码</label><input id="cloud-password" type="password" autocomplete="current-password" placeholder="至少 6 位"></div>' +
        '<div class="data-actions">' +
          '<button class="btn btn-sm btn-primary" data-action="cloud-sign-in"' + (cloud.authBusy ? ' disabled' : '') + '>' + (cloud.authBusy ? '请稍候…' : '登录') + '</button>' +
          '<button class="btn btn-sm btn-soft" data-action="cloud-sign-up"' + (cloud.authBusy ? ' disabled' : '') + '>注册</button>' +
        '</div>' +
        (cloud.message ? '<div class="cloud-message">' + escapeHtml(cloud.message) + '</div>' : '') +
        (cloud.error ? '<div class="cloud-error">' + escapeHtml(cloud.error) + '</div>' : '') +
        '<div class="small muted">注册后需要点击邮箱里的验证链接，再回来登录。未登录时，进度只保存在本机。</div>' +
      '</div>' +
    '</section>';
  }

  function validateCloudCredentials() {
    const emailEl = document.getElementById('cloud-email');
    const passwordEl = document.getElementById('cloud-password');
    const email = emailEl ? emailEl.value.trim() : '';
    const password = passwordEl ? passwordEl.value : '';
    cloud.email = email;
    if (!email || !/^\S+@\S+\.\S+$/.test(email)) {
      cloud.error = '请输入有效的邮箱地址';
      cloud.message = '';
      refreshCloudUI(true);
      return null;
    }
    if (!password || password.length < 6) {
      cloud.error = '密码至少 6 位';
      cloud.message = '';
      refreshCloudUI(true);
      return null;
    }
    return { email: email, password: password };
  }

  async function handleCloudSignIn() {
    const credentials = validateCloudCredentials();
    if (!credentials) return;
    cloud.authBusy = true;
    cloud.error = '';
    cloud.message = '';
    refreshCloudUI(true);
    try {
      await cloudSignIn(credentials.email, credentials.password);
      cloud.authBusy = false;
      cloud.status = 'signed-in';
      await syncAfterLogin({ silent: false });
      refreshCloudUI(true);
    } catch (error) {
      cloud.authBusy = false;
      cloud.error = cloudErrorMessage(error);
      cloud.status = 'signed-out';
      refreshCloudUI(true);
    }
  }

  async function handleCloudSignUp() {
    const credentials = validateCloudCredentials();
    if (!credentials) return;
    cloud.authBusy = true;
    cloud.error = '';
    cloud.message = '';
    refreshCloudUI(true);
    try {
      const result = await cloudSignUp(credentials.email, credentials.password);
      cloud.authBusy = false;
      if (result.confirmed) {
        cloud.status = 'signed-in';
        cloud.message = '注册成功，正在同步…';
        await syncAfterLogin({ silent: false });
        refreshCloudUI(true);
      } else {
        cloud.status = 'signed-out';
        cloud.message = result.message || '验证邮件已发送，请点击邮件里的链接后再回来登录。';
        refreshCloudUI(true);
      }
    } catch (error) {
      cloud.authBusy = false;
      cloud.error = cloudErrorMessage(error);
      cloud.status = 'signed-out';
      refreshCloudUI(true);
    }
  }

  async function handleCloudSignOut() {
    if (!window.confirm('退出登录后，本机进度会保留，但不再自动同步。确定退出？')) return;
    if (cloud.session) {
      try {
        await fetch(CLOUD_URL + '/auth/v1/logout', {
          method: 'POST',
          headers: { apikey: CLOUD_KEY, Authorization: 'Bearer ' + cloud.session.access_token }
        });
      } catch (error) {
        // Local sign-out still proceeds when the network is unavailable.
      }
    }
    clearCloudSession();
    cloud.session = null;
    cloud.user = null;
    cloud.status = 'signed-out';
    cloud.error = '';
    cloud.message = '';
    cloud.lastSync = 0;
    cloud.syncing = false;
    cloud.pendingSync = '';
    if (cloud.syncTimer) {
      clearTimeout(cloud.syncTimer);
      cloud.syncTimer = null;
    }
    refreshCloudUI(true);
    showToast('已退出登录，本机进度仍然保留');
  }

  async function handleCloudSync() {
    if (!cloud.session) return;
    await syncAfterLogin({ silent: false });
  }

  async function initCloud() {
    if (!cloud.session) {
      cloud.status = 'signed-out';
      return;
    }
    cloud.status = 'signed-in';
    cloud.user = cloud.session.user || null;
    try {
      await ensureFreshSession();
      await syncAfterLogin({ silent: true });
    } catch (error) {
      cloud.status = navigator.onLine === false ? 'offline' : 'error';
      cloud.error = cloudErrorMessage(error);
      refreshCloudUI();
    }
  }

  async function consumeAuthHash() {
    const raw = location.hash.replace(/^#/, '');
    if (!raw || raw.startsWith('/')) return false;
    const params = new URLSearchParams(raw);
    const accessToken = params.get('access_token');
    const refreshToken = params.get('refresh_token');
    if (!accessToken || !refreshToken) return false;
    const expiresIn = Number(params.get('expires_in')) || 3600;
    history.replaceState(null, '', location.pathname + location.search + '#/home');
    try {
      const user = await cloudRequest('/auth/v1/user', {
        headers: { apikey: CLOUD_KEY, Authorization: 'Bearer ' + accessToken }
      });
      const session = {
        access_token: accessToken,
        refresh_token: refreshToken,
        expires_in: expiresIn,
        expires_at: Math.floor(Date.now() / 1000) + expiresIn,
        user: user
      };
      writeCloudSession(session);
      cloud.session = session;
      cloud.user = user;
      cloud.status = 'signed-in';
      cloud.error = '';
      return true;
    } catch (error) {
      cloud.error = '邮箱验证链接已失效，请重新登录或注册。';
      return false;
    }
  }

  function ensureDay(date) {
    const key = date || todayStr();
    if (!state.days[key]) {
      state.days[key] = { n: 0, r: 0, c: 0, w: 0, xp: 0 };
    }
    return state.days[key];
  }

  function getDay(date) {
    return state.days[date || todayStr()] || { n: 0, r: 0, c: 0, w: 0, xp: 0 };
  }

  function getWS(word) {
    return state.words[normalizeWord(word)] || null;
  }

  function isIntroduced(word) {
    return !!getWS(word);
  }

  function getLearnedCount() {
    return Object.keys(state.words).length;
  }

  function getMasteredCount() {
    return Object.keys(state.words).filter((word) => {
      const ws = state.words[word];
      return ws && !ws.q && Number(ws.b) >= 5;
    }).length;
  }

  function getMasteredWords(limit) {
    const list = Object.keys(state.words).filter((word) => {
      const ws = state.words[word];
      return ws && !ws.q && Number(ws.b) >= 5;
    }).sort((a, b) => a.localeCompare(b));
    return limit ? list.slice(0, limit) : list;
  }

  function getRemainingNewCount() {
    return Math.max(0, WORDS.length - getLearnedCount());
  }

  function getNewToday(date) {
    return Number(getDay(date).n) || 0;
  }

  function getGoal() {
    return Number(state.profile.dailyGoal) || 25;
  }

  function getTodayTarget() {
    return getRemainingNewCount() === 0 ? 10 : getGoal();
  }

  function isGoalMet(date) {
    const day = state.days[date || todayStr()];
    if (!day) return false;
    const goal = getGoal();
    if (day.n >= goal) return true;
    // After all new words are learned, finishing the last words or ten review answers keeps the streak alive.
    if (getRemainingNewCount() === 0 && (day.n > 0 || day.r >= 10)) return true;
    return false;
  }

  function computeStreak() {
    let cursor = todayStr();
    if (!isGoalMet(cursor)) {
      const yesterday = addDays(cursor, -1);
      if (!isGoalMet(yesterday)) return 0;
      cursor = yesterday;
    }
    let streak = 0;
    while (isGoalMet(cursor) && streak < 4000) {
      streak += 1;
      cursor = addDays(cursor, -1);
    }
    return streak;
  }

  function updateBestStreak() {
    const current = computeStreak();
    if (current > state.bestStreak) state.bestStreak = current;
  }

  function totalReviewCount() {
    return Object.keys(state.days).reduce((sum, key) => sum + (Number(state.days[key].r) || 0), 0);
  }

  function totalAnswerCounts() {
    return Object.keys(state.days).reduce((acc, key) => {
      acc.correct += Number(state.days[key].c) || 0;
      acc.wrong += Number(state.days[key].w) || 0;
      return acc;
    }, { correct: 0, wrong: 0 });
  }

  function getAccuracy() {
    const counts = totalAnswerCounts();
    const total = counts.correct + counts.wrong;
    if (!total) return null;
    return Math.round((counts.correct / total) * 100);
  }

  function getDueCount(date) {
    const key = date || todayStr();
    return Object.keys(state.words).filter((word) => state.words[word] && state.words[word].d <= key).length;
  }

  function getDueWords(limit) {
    const today = todayStr();
    const list = Object.keys(state.words).filter((word) => {
      const ws = state.words[word];
      return ws && ws.d <= today;
    }).sort((a, b) => {
      const wa = state.words[a];
      const wb = state.words[b];
      if (wa.d !== wb.d) return wa.d < wb.d ? -1 : 1;
      if (!!wb.q !== !!wa.q) return wb.q ? 1 : -1;
      if ((wb.l || 0) !== (wa.l || 0)) return (wb.l || 0) - (wa.l || 0);
      if ((wa.b || 1) !== (wb.b || 1)) return (wa.b || 1) - (wb.b || 1);
      return a.localeCompare(b);
    });
    return limit ? list.slice(0, limit) : list;
  }

  function getWrongWords(limit) {
    const list = Object.keys(state.words).filter((word) => {
      const ws = state.words[word];
      return ws && ws.q;
    }).sort((a, b) => {
      const wa = state.words[a];
      const wb = state.words[b];
      if ((wb.w || 0) !== (wa.w || 0)) return (wb.w || 0) - (wa.w || 0);
      if ((wb.l || 0) !== (wa.l || 0)) return (wb.l || 0) - (wa.l || 0);
      return a.localeCompare(b);
    });
    return limit ? list.slice(0, limit) : list;
  }

  function getNextNewWords(limit) {
    const out = [];
    for (let i = 0; i < WORDS.length; i += 1) {
      const word = WORDS[i].w;
      if (!state.words[normalizeWord(word)]) {
        out.push(word);
        if (out.length >= limit) break;
      }
    }
    return out;
  }

  function getRandomLearnedWords(limit) {
    return sample(Object.keys(state.words), limit);
  }

  function introduceWord(word) {
    const key = normalizeWord(word);
    if (!key || state.words[key]) return false;
    const today = todayStr();
    state.words[key] = {
      b: 1,
      i: today,
      d: addDays(today, 1),
      r: 0,
      w: 0,
      l: 0,
      q: false,
      last: today
    };
    const day = ensureDay(today);
    day.n = (Number(day.n) || 0) + 1;
    day.xp = (Number(day.xp) || 0) + 5;
    state.xp += 5;
    updateBestStreak();
    saveState();
    return true;
  }

  function recordAnswer(word, correct, mode, isRetry) {
    const key = normalizeWord(word);
    const ws = state.words[key];
    if (!ws) return 0;
    const today = todayStr();
    const day = ensureDay(today);
    let gained = 0;
    ws.last = today;
    if (correct) {
      ws.r = (Number(ws.r) || 0) + 1;
      ws.q = false;
      if (!isRetry) day.c = (Number(day.c) || 0) + 1;
      gained = 10;
      if (mode !== 'new') {
        day.r = (Number(day.r) || 0) + 1;
        if (!isRetry) {
          ws.b = Math.min((Number(ws.b) || 1) + 1, 6);
          ws.d = addDays(today, INTERVALS[Math.min(ws.b - 1, INTERVALS.length - 1)]);
        }
      } else {
        ws.b = 1;
        ws.d = addDays(today, 1);
      }
    } else {
      ws.w = (Number(ws.w) || 0) + 1;
      ws.l = (Number(ws.l) || 0) + 1;
      ws.q = true;
      if (!isRetry) day.w = (Number(day.w) || 0) + 1;
      gained = 2;
      if (mode === 'new') {
        ws.b = 1;
        ws.d = addDays(today, 1);
      } else if (!isRetry) {
        ws.b = 1;
        ws.d = addDays(today, 1);
      }
    }
    day.xp = (Number(day.xp) || 0) + gained;
    state.xp += gained;
    updateBestStreak();
    saveState();
    return gained;
  }

  function wordStatus(word) {
    const ws = getWS(word);
    if (!ws) return 'new';
    if (ws.q) return 'wrong';
    if (Number(ws.b) >= 5) return 'mastered';
    if (Number(ws.b) >= 3) return 'review';
    return 'learning';
  }

  function statusLabel(status) {
    return {
      new: '未学',
      learning: '学习中',
      review: '复习中',
      mastered: '已掌握',
      wrong: '错词'
    }[status] || '未学';
  }

  function statusBadgeHtml(status) {
    return '<span class="status-badge ' + status + '">' + statusLabel(status) + '</span>';
  }

  /* ---------------------------------------------------------
     plan helpers
     --------------------------------------------------------- */
  function getTotalDays() {
    return Math.ceil(WORDS.length / getGoal());
  }

  function getCurrentDay() {
    const total = getTotalDays();
    const firstUnlearned = WORDS.findIndex((item) => !state.words[normalizeWord(item.w)]);
    if (firstUnlearned === -1) return total;
    return Math.min(total, Math.floor(firstUnlearned / getGoal()) + 1);
  }

  function getUnitIndex(day) {
    return Math.floor((day - 1) / DAYS_PER_UNIT);
  }

  function getUnitCount() {
    return Math.ceil(getTotalDays() / DAYS_PER_UNIT);
  }

  function getDayWords(day) {
    const start = (day - 1) * getGoal();
    return WORDS.slice(start, start + getGoal()).map((item) => item.w);
  }

  function getDayLearned(day) {
    return getDayWords(day).filter((word) => isIntroduced(word)).length;
  }

  function getDayState(day) {
    const words = getDayWords(day);
    if (!words.length) return 'locked';
    const learned = getDayLearned(day);
    if (learned >= words.length) return 'completed';
    const current = getCurrentDay();
    if (day === current) return 'current';
    if (day < current) return 'completed';
    return learned > 0 ? 'current' : 'locked';
  }

  function getUnitName(unitIndex) {
    return UNIT_NAMES[unitIndex % UNIT_NAMES.length];
  }

  function getUnitRange(unitIndex) {
    const startDay = unitIndex * DAYS_PER_UNIT + 1;
    const endDay = Math.min(getTotalDays(), startDay + DAYS_PER_UNIT - 1);
    const first = getDayWords(startDay)[0] || '';
    const lastWords = getDayWords(endDay);
    const last = lastWords[lastWords.length - 1] || '';
    return first + ' – ' + last;
  }

  function getStartDate() {
    return state.startDate || todayStr();
  }

  function getFinishDate() {
    if (getRemainingNewCount() === 0) return todayStr();
    const remainingDays = Math.max(0, getTotalDays() - getCurrentDay());
    const todayDone = getNewToday() >= getGoal();
    return addDays(todayStr(), remainingDays + (todayDone ? 1 : 0));
  }

  /* ---------------------------------------------------------
     badges
     --------------------------------------------------------- */
  const BADGES = [
    { id: 'first', icon: '🌱', name: '第一颗芽', desc: '学会第 1 个词', test: () => getLearnedCount() >= 1 },
    { id: 'streak3', icon: '🔥', name: '三日不断', desc: '连续学习 3 天', test: () => state.bestStreak >= 3 },
    { id: 'words100', icon: '💯', name: '百词小成', desc: '累计学会 100 词', test: () => getLearnedCount() >= 100 },
    { id: 'streak7', icon: '📅', name: '一周不辍', desc: '连续学习 7 天', test: () => state.bestStreak >= 7 },
    { id: 'words500', icon: '🌿', name: '半亩词田', desc: '累计学会 500 词', test: () => getLearnedCount() >= 500 },
    { id: 'master100', icon: '🎯', name: '百词掌握', desc: '掌握 100 个词', test: () => getMasteredCount() >= 100 },
    { id: 'perfect', icon: '⭐', name: '全对高手', desc: '单次关卡全部答对', test: () => !!state.badges.perfect },
    { id: 'review500', icon: '🔁', name: '复习达人', desc: '累计复习 500 次', test: () => totalReviewCount() >= 500 },
    { id: 'streak30', icon: '🏅', name: '满月勋章', desc: '连续学习 30 天', test: () => state.bestStreak >= 30 },
    { id: 'words1750', icon: '🌳', name: '半程成林', desc: '累计学会 1750 词', test: () => getLearnedCount() >= 1750 },
    { id: 'words3500', icon: '🏆', name: '词林长成', desc: '完成全部 3500 词', test: () => getLearnedCount() >= 3500 }
  ];

  function isBadgeUnlocked(badge) {
    return !!(state.badges[badge.id] || badge.test());
  }

  function badgeCardHtml(badge) {
    const unlocked = isBadgeUnlocked(badge);
    return '<div class="badge-card ' + (unlocked ? 'unlocked' : '') + '">' +
      '<div class="badge-icon">' + badge.icon + '</div>' +
      '<div class="badge-name">' + escapeHtml(badge.name) + '</div>' +
      '<div class="badge-desc">' + escapeHtml(badge.desc) + '</div>' +
      '</div>';
  }

  /* ---------------------------------------------------------
     SVG pieces
     --------------------------------------------------------- */
  function mascotSvg(extraClass) {
    return '<svg class="mascot-svg ' + (extraClass || '') + '" viewBox="0 0 160 170" role="img" aria-label="词芽小芽苗">' +
      '<ellipse cx="80" cy="154" rx="43" ry="9" fill="#1f7a54" opacity=".16"/>' +
      '<path d="M80 145V90" stroke="#1f7a54" stroke-width="8" stroke-linecap="round"/>' +
      '<path d="M80 108C57 111 38 97 36 73c25-3 42 11 44 35Z" fill="#9fe0b8"/>' +
      '<path d="M80 91c23 3 41-11 44-35-25-3-44 11-44 35Z" fill="#d8f5c4"/>' +
      '<path d="M50 118c-9 3-14 10-14 18" stroke="#1f7a54" stroke-width="6" stroke-linecap="round" fill="none"/>' +
      '<path d="M110 118c9 3 14 10 14 18" stroke="#1f7a54" stroke-width="6" stroke-linecap="round" fill="none"/>' +
      '<circle cx="80" cy="116" r="31" fill="#fffdf8" stroke="#1b3b32" stroke-width="4"/>' +
      '<circle cx="69" cy="112" r="5" fill="#1b3b32"/>' +
      '<circle cx="91" cy="112" r="5" fill="#1b3b32"/>' +
      '<path d="M70 126c6 6 14 6 20 0" stroke="#1b3b32" stroke-width="4" stroke-linecap="round" fill="none"/>' +
      '<circle cx="58" cy="124" r="5" fill="#ffc94a" opacity=".75"/>' +
      '<circle cx="102" cy="124" r="5" fill="#ffc94a" opacity=".75"/>' +
      '</svg>';
  }

  function ringSvg(percent, count, target, label) {
    const radius = 52;
    const circumference = 2 * Math.PI * radius;
    const safePercent = clamp(percent, 0, 100);
    const offset = circumference * (1 - safePercent / 100);
    return '<div class="ring-wrap">' +
      '<svg viewBox="0 0 120 120" aria-hidden="true">' +
      '<circle class="ring-bg" cx="60" cy="60" r="' + radius + '"></circle>' +
      '<circle class="ring-fg" cx="60" cy="60" r="' + radius + '" stroke-dasharray="' + circumference.toFixed(1) + '" stroke-dashoffset="' + offset.toFixed(1) + '"></circle>' +
      '</svg>' +
      '<div class="ring-center"><div><div class="ring-num">' + count + '<small>/' + target + '</small></div><div class="ring-label">' + label + '</div></div></div>' +
      '</div>';
  }

  /* ---------------------------------------------------------
     top bar, bottom nav
     --------------------------------------------------------- */
  function renderTopbar() {
    const streak = computeStreak();
    return '<header class="topbar">' +
      '<a class="brand" href="#/home" aria-label="词芽 3500 首页">' +
        '<span class="brand-mark"><img src="assets/icon.svg" alt=""></span>' +
        '<span class="brand-copy">' +
          '<span class="brand-name">词芽 <span>3500</span></span>' +
          '<span class="brand-sub">每天 ' + getGoal() + ' 词 · ' + getTotalDays() + ' 天词林计划</span>' +
        '</span>' +
      '</a>' +
      '<div class="top-stats">' +
        '<span class="stat-pill streak" title="连续学习"><span class="pill-emoji">🔥</span>' + streak + ' 天</span>' +
        '<span class="stat-pill xp" title="经验值"><span class="pill-emoji">⭐</span>' + formatNumber(state.xp) + ' XP</span>' +
        '<button class="avatar-btn" data-action="nav" data-route="profile" aria-label="打开我的页面">🌱</button>' +
      '</div>' +
    '</header>';
  }

  function renderBottomNav() {
    const items = [
      { route: 'home', icon: '🏡', label: '学习' },
      { route: 'review', icon: '🔁', label: '复习' },
      { route: 'wordbook', icon: '📖', label: '词库' },
      { route: 'profile', icon: '🌱', label: '我的' }
    ];
    const active = route === 'plan' ? 'home' : route;
    return '<nav class="bottom-nav" aria-label="主导航"><div class="bottom-nav-inner">' +
      items.map((item) =>
        '<button class="nav-item ' + (active === item.route ? 'active' : '') + '" data-action="nav" data-route="' + item.route + '"' +
        (active === item.route ? ' aria-current="page"' : '') + '>' +
          '<span class="nav-emoji">' + item.icon + '</span>' +
          '<span>' + item.label + '</span>' +
          '<span class="nav-dot"></span>' +
        '</button>'
      ).join('') +
    '</div></nav>';
  }

  /* ---------------------------------------------------------
     home
     --------------------------------------------------------- */
  function renderHome() {
    const today = todayStr();
    const goal = getGoal();
    const remaining = getRemainingNewCount();
    const learned = getLearnedCount();
    const dueCount = getDueCount();
    const wrongCount = getWrongWords().length;
    const streak = computeStreak();
    const accuracy = getAccuracy();
    const newToday = getNewToday(today);
    const goalMet = isGoalMet(today);
    const currentDay = getCurrentDay();
    const totalDays = getTotalDays();
    const finalLearnDay = remaining === 0 && newToday > 0;
    const target = remaining === 0 ? 10 : goal;
    const progressCount = remaining === 0 ? (finalLearnDay ? 10 : (Number(getDay(today).r) || 0)) : newToday;
    const ringPercent = target ? (progressCount / target) * 100 : 0;
    const displayName = state.profile.name || '小词芽';

    let heroTitle = '今天种下 <em>' + goal + '</em> 个新词吧';
    let heroDesc = '第 ' + currentDay + ' / ' + totalDays + ' 天 · 已学 ' + learned + ' 词 · 今天还差 ' + Math.max(0, goal - newToday) + ' 个新词';
    let primaryAction = '<button class="btn btn-primary btn-lg" data-action="start-new">开始今日学习</button>';

    if (remaining === 0) {
      heroTitle = '词林已长成，今天来复习吧';
      heroDesc = '3500 个词已全部学完。接下来用复习把它们牢牢记住。';
      if (learned > 0) {
        primaryAction = dueCount > 0
          ? '<button class="btn btn-primary btn-lg" data-action="start-review">开始复习</button>'
          : '<button class="btn btn-primary btn-lg" data-action="start-random">随机复习</button>';
      } else {
        primaryAction = '';
      }
    } else if (goalMet) {
      heroTitle = '今天的目标，已经完成啦';
      heroDesc = '今日新词已完成。去复习 ' + dueCount + ' 个到期词，或者明天继续下一关。';
      primaryAction = dueCount > 0
        ? '<button class="btn btn-primary btn-lg" data-action="start-review">去复习</button>'
        : '<button class="btn btn-primary btn-lg" data-action="start-random">自由复习</button>';
    } else if (newToday > 0) {
      primaryAction = '<button class="btn btn-primary btn-lg" data-action="start-new">继续今日学习</button>';
    }

    const hero = '<section class="hero-card">' +
      '<div class="hero-mascot">' + mascotSvg() + '</div>' +
      '<div class="hero-inner">' +
        '<div class="hero-copy">' +
          '<span class="hero-eyebrow">' + getGreeting() + '，' + escapeHtml(displayName) + '</span>' +
          '<h1 class="hero-title">' + heroTitle + '</h1>' +
          '<p class="hero-desc">' + heroDesc + '</p>' +
          '<div class="hero-actions">' + primaryAction +
            '<button class="btn btn-ghost" data-action="nav" data-route="plan">查看 ' + totalDays + ' 天计划</button>' +
          '</div>' +
        '</div>' +
        '<div class="hero-ring">' + ringSvg(ringPercent, progressCount, target, remaining === 0 ? (finalLearnDay ? '今日目标' : '今日复习') : '今日新词') + '</div>' +
      '</div>' +
    '</section>';

    const overview = '<section class="panel">' +
      '<div class="panel-head"><div><div class="panel-title">学习概览</div><div class="panel-sub">' + getGreeting() + '，' + escapeHtml(displayName) + '。每天一小步，词林慢慢长成。</div></div></div>' +
      '<div class="stat-grid">' +
        '<div class="stat-box green"><div class="k">已学单词</div><div class="v">' + learned + '<small> / ' + WORDS.length + '</small></div></div>' +
        '<div class="stat-box yellow"><div class="k">连续打卡</div><div class="v">' + streak + '<small> 天</small></div></div>' +
        '<div class="stat-box blue"><div class="k">待复习</div><div class="v">' + dueCount + '<small> 词</small></div></div>' +
        '<div class="stat-box coral"><div class="k">正确率</div><div class="v">' + (accuracy === null ? '—' : accuracy + '<small>%</small>') + '</div></div>' +
      '</div>' +
    '</section>';

    const taskList = remaining === 0
      ? taskItemHtml('今日新词', '已全部学完', true, 100)
      : taskItemHtml('今日新词', newToday + ' / ' + goal, newToday >= goal, Math.min(100, (newToday / goal) * 100));
    const tasks = '<section class="panel">' +
      '<div class="panel-head"><div><div class="panel-title">今日任务</div><div class="panel-sub">完成新词后，记得把到期复习也清一清。</div></div></div>' +
      '<div class="task-list">' +
        taskList +
        taskItemHtml('到期复习', dueCount > 0 ? dueCount + ' 个词待复习' : '今天没有到期复习', dueCount === 0, dueCount === 0 ? 100 : 0) +
        taskItemHtml('错词回顾', wrongCount > 0 ? wrongCount + ' 个词在错词本' : '错词本是空的', wrongCount === 0, wrongCount === 0 ? 100 : 0) +
      '</div>' +
    '</section>';

    return '<div class="home-layout">' +
      '<div class="home-main">' + hero + renderPathPanel() + renderWeeklyPanel() + '</div>' +
      '<aside class="home-side">' + overview + tasks + renderBadgesPanel(5) + '</aside>' +
    '</div>';
  }

  function taskItemHtml(title, sub, done, progress) {
    return '<div class="task-item ' + (done ? 'done' : '') + '">' +
      '<div class="task-check">' + (done ? '✓' : '') + '</div>' +
      '<div class="task-copy">' +
        '<div class="task-title">' + escapeHtml(title) + '</div>' +
        '<div class="task-sub">' + escapeHtml(sub) + '</div>' +
        '<div class="task-bar"><i style="width:' + clamp(Number(progress) || 0, 0, 100) + '%"></i></div>' +
      '</div>' +
    '</div>';
  }

  function renderPathPanel() {
    const currentDay = getCurrentDay();
    const unitIndex = getUnitIndex(currentDay);
    const startDay = unitIndex * DAYS_PER_UNIT + 1;
    const endDay = Math.min(getTotalDays(), startDay + DAYS_PER_UNIT - 1);
    const days = [];
    for (let day = startDay; day <= endDay; day += 1) days.push(day);
    const unitDone = days.filter((day) => getDayState(day) === 'completed').length;
    const unitTotal = days.length;
    const unitName = getUnitName(unitIndex);
    const range = getUnitRange(unitIndex);

    return '<section class="panel">' +
      '<div class="path-head">' +
        '<div>' +
          '<div class="unit-kicker"><span class="unit-badge">第 ' + (unitIndex + 1) + ' 单元</span><span class="small muted">' + escapeHtml(range) + '</span></div>' +
          '<div class="unit-name">' + escapeHtml(unitName) + '</div>' +
          '<div class="unit-meta">第 ' + startDay + '–' + endDay + ' 天 · 每天 ' + getGoal() + ' 词</div>' +
        '</div>' +
        '<button class="btn btn-sm btn-soft" data-action="nav" data-route="plan">全部计划</button>' +
      '</div>' +
      '<div class="path-track">' + days.map(renderPathNode).join('') + '</div>' +
      '<div class="path-foot">' +
        '<span class="small muted">本单元已完成 ' + unitDone + ' / ' + unitTotal + ' 天</span>' +
        '<button class="btn btn-sm btn-ghost" data-action="nav" data-route="plan">查看全部 ' + getTotalDays() + ' 天 →</button>' +
      '</div>' +
    '</section>';
  }

  function renderPathNode(day) {
    const stateName = getDayState(day);
    const words = getDayWords(day);
    const learned = getDayLearned(day);
    const currentDay = getCurrentDay();
    const goalDoneToday = day === currentDay && getNewToday() >= getGoal() && getRemainingNewCount() > 0;
    let label = '未解锁';
    if (stateName === 'completed') label = '已完成';
    else if (stateName === 'current') label = goalDoneToday ? '明天继续' : (learned > 0 ? '已学 ' + learned + '/' + words.length : '现在开始');
    const nodeIcon = stateName === 'completed' ? '✓' : stateName === 'current' ? (goalDoneToday ? '⏳' : '▶') : '🔒';
    return '<div class="path-row">' +
      '<button class="path-node ' + stateName + '" data-action="day" data-day="' + day + '" aria-label="第 ' + day + ' 天，' + label + '">' +
        '<span class="node-day">' + (stateName === 'completed' ? '✓' : day) + '</span>' +
        '<span class="node-copy">' +
          '<span class="node-title">第 ' + day + ' 天</span>' +
          '<span class="node-meta">' + label + ' · ' + words.length + ' 词</span>' +
        '</span>' +
        '<span class="node-play">' + nodeIcon + '</span>' +
      '</button>' +
    '</div>';
  }

  function renderWeeklyPanel() {
    const today = todayStr();
    const dates = [];
    for (let i = 6; i >= 0; i -= 1) dates.push(addDays(today, -i));
    const values = dates.map((date) => {
      const day = getDay(date);
      return (Number(day.n) || 0) + (Number(day.r) || 0);
    });
    const max = Math.max(10, ...values);
    const total = values.reduce((sum, value) => sum + value, 0);
    const weekNames = ['日', '一', '二', '三', '四', '五', '六'];
    const bars = dates.map((date, index) => {
      const value = values[index];
      const percent = Math.max(4, Math.round((value / max) * 100));
      const isToday = date === today;
      const dayName = weekNames[parseDate(date).getDay()];
      return '<div class="week-col ' + (isToday ? 'today ' : '') + (value > 0 ? 'has-data' : '') + '">' +
        '<div class="week-bar-wrap"><div class="week-bar" style="height:' + percent + '%"></div></div>' +
        '<div class="week-value">' + (value > 0 ? value : '') + '</div>' +
        '<div class="week-label">' + (isToday ? '今天' : dayName) + '</div>' +
      '</div>';
    }).join('');

    return '<section class="panel">' +
      '<div class="panel-head">' +
        '<div><div class="panel-title">最近 7 天</div><div class="panel-sub">新词 + 复习词数，今天已经学了 ' + (Number(getDay(today).n) || 0) + ' 个新词。</div></div>' +
        '<span class="small muted">本周 ' + total + ' 词</span>' +
      '</div>' +
      '<div class="week-bars">' + bars + '</div>' +
    '</section>';
  }

  function renderBadgesPanel(limit) {
    const list = limit ? BADGES.slice(0, limit) : BADGES;
    const unlockedCount = BADGES.filter(isBadgeUnlocked).length;
    return '<section class="panel">' +
      '<div class="panel-head">' +
        '<div><div class="panel-title">成就徽章</div><div class="panel-sub">已解锁 ' + unlockedCount + ' / ' + BADGES.length + '</div></div>' +
        '<button class="btn btn-sm btn-ghost" data-action="nav" data-route="profile">全部</button>' +
      '</div>' +
      '<div class="badge-row">' + list.map(badgeCardHtml).join('') + '</div>' +
    '</section>';
  }

  /* ---------------------------------------------------------
     reusable word rows / cards / empty states
     --------------------------------------------------------- */
  function renderWordRow(word, meta) {
    const w = getWord(word);
    if (!w) return '';
    const ws = getWS(word);
    const status = wordStatus(word);
    const phonetic = getPhonetic(w);
    const sub = meta || (ws ? '下次复习 ' + fmtDate(ws.d) : '还没开始学');
    return '<div class="word-row" data-action="open-word" data-word="' + escapeHtml(w.w) + '" role="button" tabindex="0">' +
      '<div class="w-main">' +
        '<div class="w-word">' + escapeHtml(w.w) + '</div>' +
        '<div class="w-ph">' + (phonetic ? '/' + escapeHtml(phonetic) + '/' : '') + '</div>' +
        '<div class="w-def">' + escapeHtml(w.s || w.d) + '</div>' +
      '</div>' +
      '<div class="w-side">' +
        statusBadgeHtml(status) +
        '<button class="icon-btn plain" data-action="play" data-word="' + escapeHtml(w.w) + '" aria-label="播放 ' + escapeHtml(w.w) + ' 的发音">🔊</button>' +
      '</div>' +
    '</div>';
  }

  function renderWordCard(word) {
    const w = getWord(word);
    if (!w) return '';
    const ws = getWS(word);
    const status = wordStatus(word);
    const phonetic = getPhonetic(w);
    return '<div class="word-card" data-action="open-word" data-word="' + escapeHtml(w.w) + '" role="button" tabindex="0">' +
      '<div class="wc-emoji">' + escapeHtml(w.ic || '📘') + '</div>' +
      '<div class="wc-main">' +
        '<div class="wc-word">' + escapeHtml(w.w) + '</div>' +
        '<div class="wc-ph">' + (phonetic ? '/' + escapeHtml(phonetic) + '/' : '') + '</div>' +
        '<div class="wc-def">' + escapeHtml(w.s || w.d) + '</div>' +
        '<div class="wc-foot">' +
          statusBadgeHtml(status) +
          (ws ? '<span class="small muted">' + fmtDate(ws.d) + '</span>' : '') +
          '<button class="icon-btn plain" data-action="play" data-word="' + escapeHtml(w.w) + '" aria-label="播放 ' + escapeHtml(w.w) + ' 的发音">🔊</button>' +
        '</div>' +
      '</div>' +
    '</div>';
  }

  function emptyStateHtml(emoji, title, desc, actionHtml) {
    return '<div class="empty-state">' +
      '<div class="empty-emoji">' + emoji + '</div>' +
      '<h3>' + escapeHtml(title) + '</h3>' +
      '<p>' + escapeHtml(desc) + '</p>' +
      (actionHtml || '') +
    '</div>';
  }

  /* ---------------------------------------------------------
     review
     --------------------------------------------------------- */
  function renderReview() {
    const dueCount = getDueCount();
    const dueWords = getDueWords(30);
    const wrongWords = getWrongWords(30);
    const wrongCount = getWrongWords().length;
    const masteredWords = getMasteredWords(30);
    const masteredCount = getMasteredCount();
    const learned = getLearnedCount();
    const activeTab = ui.reviewTab;

    const pageHead = '<div class="page-head">' +
      '<div>' +
        '<div class="eyebrow">间隔复习</div>' +
        '<h1 class="page-title">复习</h1>' +
        '<p class="page-sub">按 1–3–7–15–30–60 天的节奏，让每个词在快要忘记时回来。</p>' +
      '</div>' +
      '<div class="page-actions">' +
        '<button class="btn btn-sm" data-action="start-random"' + (learned === 0 ? ' disabled' : '') + '>随机复习</button>' +
        '<button class="btn btn-sm btn-soft" data-action="nav" data-route="wordbook">打开词库</button>' +
      '</div>' +
    '</div>';

    const hero = '<section class="review-hero">' +
      '<div class="review-hero-copy">' +
        '<div class="review-count">' + dueCount + '<small> 个到期</small></div>' +
        '<div class="review-title">' + (dueCount > 0 ? '今天该和这些词见个面了' : '今天没有到期复习') + '</div>' +
        '<div class="review-desc">' +
          (dueCount > 0
            ? '答对就升级到更长的复习间隔；答错会回到明天的队列。每次最多复习 10 个，分几次完成也很轻松。'
            : '你可以随机复习已学词，或者去学今天的新词。记忆就是在一次次“快忘记”时被重新叫醒。') +
        '</div>' +
      '</div>' +
      '<div class="review-actions">' +
        (dueCount > 0
          ? '<button class="btn btn-primary btn-lg" data-action="start-review">开始复习 ' + Math.min(10, dueCount) + ' 词</button>'
          : '<button class="btn btn-primary btn-lg" data-action="start-random"' + (learned === 0 ? ' disabled' : '') + '>随机复习 10 词</button>') +
        '<button class="btn btn-ghost" data-action="nav" data-route="home">回到首页</button>' +
      '</div>' +
    '</section>';

    const segmented = '<div class="segmented" role="tablist" aria-label="复习分类">' +
      reviewTabHtml('due', '待复习', dueCount, activeTab) +
      reviewTabHtml('wrong', '错词本', wrongCount, activeTab) +
      reviewTabHtml('mastered', '已掌握', masteredCount, activeTab) +
    '</div>';

    let listHtml = '';
    if (activeTab === 'due') {
      listHtml = dueWords.length
        ? '<div class="word-list">' + dueWords.map((word) => {
            const ws = getWS(word);
            return renderWordRow(word, (ws.q ? '错词 · ' : '') + '到期 ' + fmtDate(ws.d));
          }).join('') + '</div>'
        : emptyStateHtml('🌤️', '今天没有到期复习', '去学几个新词，或者随机复习一下已经学过的内容。',
            learned > 0 ? '<button class="btn btn-primary" data-action="start-random">随机复习 10 词</button>' : '<button class="btn btn-primary" data-action="nav" data-route="home">去学新词</button>');
    } else if (activeTab === 'wrong') {
      listHtml = wrongWords.length
        ? '<div style="margin-bottom:12px"><button class="btn btn-sm btn-yellow" data-action="start-wrong">开始错词练习（最多 10 词）</button></div>' +
          '<div class="word-list">' + wrongWords.map((word) => {
            const ws = getWS(word);
            return renderWordRow(word, '答错 ' + (ws.w || 0) + ' 次 · 上次 ' + fmtDate(ws.last));
          }).join('') + '</div>'
        : emptyStateHtml('✨', '错词本是空的', '答错的词会自动收进这里。现在没有需要额外回顾的词，保持下去。', '');
    } else {
      listHtml = masteredWords.length
        ? '<div class="word-list">' + masteredWords.map((word) => {
            const ws = getWS(word);
            return renderWordRow(word, '已掌握 · 下次 ' + fmtDate(ws.d));
          }).join('') + '</div>'
        : emptyStateHtml('🌳', '还没有已掌握的词', '同一个词连续答对几次、间隔拉到 30 天以上，就会进入“已掌握”。', '');
    }

    const main = '<section class="panel">' +
      '<div class="panel-head">' +
        '<div><div class="panel-title">' +
          (activeTab === 'due' ? '到期队列' : activeTab === 'wrong' ? '错词本' : '已掌握') +
        '</div><div class="panel-sub">' +
          (activeTab === 'due'
            ? (dueCount > 0 ? '显示前 ' + dueWords.length + ' 个，按到期时间和错误次数排序。' : '到期队列是空的。')
            : activeTab === 'wrong'
              ? '答错过的词会留在这里，直到下一次答对。'
              : '这些词已经进入长间隔复习，偶尔回来看看就好。') +
        '</div></div>' +
      '</div>' +
      listHtml +
    '</section>';

    const side = '<aside class="review-grid-side">' +
      '<section class="panel">' +
        '<div class="panel-head"><div><div class="panel-title">复习节奏</div><div class="panel-sub">答对升级，答错回到明天。</div></div></div>' +
        '<div class="plan-note"><span class="note-icon">🌱</span><div>记忆曲线不是一条直线。每个词会按 <b>1 → 3 → 7 → 15 → 30 → 60 天</b> 的间隔回来找你。答错一次，就重新从明天开始。</div></div>' +
        '<div class="interval-row">' + INTERVALS.map((days) => '<span class="interval-chip">' + days + ' 天</span>').join('') + '</div>' +
      '</section>' +
      '<section class="panel">' +
        '<div class="panel-head"><div><div class="panel-title">今天的状态</div><div class="panel-sub">把复习当成和旧词打招呼。</div></div></div>' +
        '<div class="stat-grid">' +
          '<div class="stat-box blue"><div class="k">待复习</div><div class="v">' + dueCount + '<small> 词</small></div></div>' +
          '<div class="stat-box coral"><div class="k">错词</div><div class="v">' + wrongCount + '<small> 词</small></div></div>' +
          '<div class="stat-box green"><div class="k">已掌握</div><div class="v">' + masteredCount + '<small> 词</small></div></div>' +
          '<div class="stat-box yellow"><div class="k">累计复习</div><div class="v">' + totalReviewCount() + '<small> 次</small></div></div>' +
        '</div>' +
      '</section>' +
    '</aside>';

    return pageHead + hero + segmented + '<div class="review-grid">' + main + side + '</div>';
  }

  function reviewTabHtml(tab, label, count, activeTab) {
    return '<button class="' + (activeTab === tab ? 'active' : '') + '" role="tab" aria-selected="' + (activeTab === tab ? 'true' : 'false') + '" data-action="review-tab" data-tab="' + tab + '">' +
      label + ' <span class="count">' + count + '</span>' +
    '</button>';
  }

  /* ---------------------------------------------------------
     wordbook
     --------------------------------------------------------- */
  function getWordbookCounts() {
    const counts = { all: WORDS.length, new: 0, learning: 0, review: 0, mastered: 0, wrong: 0 };
    WORDS.forEach((word) => {
      const status = wordStatus(word.w);
      if (counts[status] !== undefined) counts[status] += 1;
    });
    return counts;
  }

  function getFilteredWordbook() {
    const query = ui.wordbookQuery.trim().toLowerCase();
    const filter = ui.wordbookFilter;
    const result = [];
    for (let i = 0; i < WORDS.length; i += 1) {
      const word = WORDS[i];
      const status = wordStatus(word.w);
      if (filter !== 'all' && status !== filter) continue;
      if (query) {
        const haystack = (word.w + ' ' + (word.s || '') + ' ' + (word.d || '')).toLowerCase();
        if (!haystack.includes(query)) continue;
      }
      result.push(word.w);
    }
    return result;
  }

  function renderWordbook() {
    const counts = getWordbookCounts();
    const filtered = getFilteredWordbook();
    const visible = filtered.slice(0, ui.wordbookLimit);
    const query = ui.wordbookQuery;
    const filterLabels = [
      ['all', '全部'],
      ['new', '未学'],
      ['learning', '学习中'],
      ['review', '复习中'],
      ['mastered', '已掌握'],
      ['wrong', '错词']
    ];

    const pageHead = '<div class="page-head">' +
      '<div>' +
        '<div class="eyebrow">3500 词</div>' +
        '<h1 class="page-title">词库</h1>' +
        '<p class="page-sub">搜索英文或中文释义，按学习状态筛选。点开任意单词可以看例句、发音和学习记录。</p>' +
      '</div>' +
      '<div class="page-actions"><button class="btn btn-sm" data-action="start-random"' + (getLearnedCount() === 0 ? ' disabled' : '') + '>随机复习</button></div>' +
    '</div>';

    const searchRow = '<div class="search-row">' +
      '<div class="search-box">' +
        '<span class="search-icon">🔍</span>' +
        '<input type="search" data-input="wordbook-search" value="' + escapeHtml(query) + '" placeholder="搜索单词或中文释义，例如 apple / 苹果" autocomplete="off" autocapitalize="none" spellcheck="false" aria-label="搜索单词">' +
        (query ? '<button class="icon-btn plain" data-action="clear-search" aria-label="清除搜索">✕</button>' : '') +
      '</div>' +
    '</div>';

    const chips = '<div class="chips">' +
      filterLabels.map(([filter, label]) =>
        '<button class="chip ' + (ui.wordbookFilter === filter ? 'active' : '') + '" data-action="wordbook-filter" data-filter="' + filter + '">' +
          label + ' <span class="count">' + (counts[filter] || 0) + '</span>' +
        '</button>'
      ).join('') +
    '</div>';

    const meta = '<div class="wordbook-meta">' +
      '<span>找到 <b>' + filtered.length + '</b> 个词' + (query ? ' · 关键词 “' + escapeHtml(query) + '”' : '') + '</span>' +
      '<span>已显示 ' + visible.length + ' / ' + filtered.length + '</span>' +
    '</div>';

    const list = visible.length
      ? '<div class="wordbook-list">' + visible.map(renderWordCard).join('') + '</div>'
      : emptyStateHtml('🔎', '没有找到匹配的词', '换一个关键词，或者清除筛选看看全部 3500 个词。',
          '<button class="btn btn-primary" data-action="clear-search">清除搜索</button>');

    const loadMore = filtered.length > visible.length
      ? '<div class="load-more-wrap"><button class="btn" data-action="wordbook-more">加载更多（还有 ' + (filtered.length - visible.length) + ' 个）</button></div>'
      : '';

    return pageHead + searchRow + chips + meta + '<section class="panel">' + list + loadMore + '</section>';
  }

  /* ---------------------------------------------------------
     profile
     --------------------------------------------------------- */
  const XP_LEVELS = [0, 150, 400, 800, 1400, 2200, 3200, 4500, 6000, 8000, 10500, 13500, 17000, 21000, 26000, 32000, 39000, 47000, 56000, 66000, 78000, 92000, 108000];

  function getLevelInfo(xp) {
    let level = 1;
    for (let i = 1; i < XP_LEVELS.length; i += 1) {
      if (xp >= XP_LEVELS[i]) level = i + 1;
      else break;
    }
    const current = XP_LEVELS[level - 1] || 0;
    const next = XP_LEVELS[level] || current + 15000;
    const progress = next > current ? clamp((xp - current) / (next - current), 0, 1) : 1;
    return { level, current, next, progress, xpInto: xp - current, xpNeeded: Math.max(0, next - xp) };
  }

  function renderHeatmapPanel() {
    const today = todayStr();
    const cells = [];
    for (let i = 83; i >= 0; i -= 1) {
      const date = addDays(today, -i);
      const day = getDay(date);
      const total = (Number(day.n) || 0) + (Number(day.r) || 0);
      let level = 0;
      if (total > 0) level = total >= 20 ? 4 : total >= 10 ? 3 : total >= 5 ? 2 : 1;
      cells.push('<div class="heat-cell ' + (level ? 'l' + level : '') + ' ' + (date === today ? 'today' : '') + '" title="' + date + ' · ' + total + ' 词"></div>');
    }
    return '<section class="panel">' +
      '<div class="panel-head"><div><div class="panel-title">学习热力图</div><div class="panel-sub">最近 12 周，每个小方格是一天。</div></div></div>' +
      '<div class="heatmap-wrap"><div class="heatmap">' + cells.join('') + '</div></div>' +
      '<div class="heat-legend">少 <span class="heat-cell"></span><span class="heat-cell l1"></span><span class="heat-cell l2"></span><span class="heat-cell l3"></span><span class="heat-cell l4"></span> 多</div>' +
    '</section>';
  }

  function renderProfile() {
    const today = todayStr();
    const name = state.profile.name || '小词芽';
    const level = getLevelInfo(state.xp);
    const learned = getLearnedCount();
    const mastered = getMasteredCount();
    const streak = computeStreak();
    const joinedDays = Math.max(1, dateDiff(getStartDate(), today) + 1);
    const accuracy = getAccuracy();
    const totalDays = getTotalDays();
    const profileTitle = (!name || name === '小词芽') ? '我的词林' : escapeHtml(name) + ' 的词林';

    const profileHero = '<section class="profile-hero">' +
      '<div class="profile-avatar">' + mascotSvg() + '</div>' +
      '<div class="profile-copy">' +
        '<div class="profile-name-row"><div class="profile-name">' + escapeHtml(name) + '</div><span class="level-badge">Lv.' + level.level + '</span></div>' +
        '<div class="profile-meta">加入词芽的第 ' + joinedDays + ' 天 · 已学 ' + learned + ' 词 · 连续 ' + streak + ' 天</div>' +
        '<div class="xp-bar"><i style="width:' + Math.round(level.progress * 100) + '%"></i></div>' +
        '<div class="xp-caption">' + formatNumber(state.xp) + ' XP · 距离 Lv.' + (level.level + 1) + ' 还差 ' + formatNumber(level.xpNeeded) + ' XP</div>' +
      '</div>' +
    '</section>';

    const stats = '<section class="panel">' +
      '<div class="panel-head"><div><div class="panel-title">学习数据</div><div class="panel-sub">这些数字会随着每天的 ' + getGoal() + ' 个新词慢慢长大。</div></div></div>' +
      '<div class="stat-row">' +
        '<div class="stat-tile"><div class="k">已学单词</div><div class="v">' + learned + '<small> / ' + WORDS.length + '</small></div></div>' +
        '<div class="stat-tile"><div class="k">已掌握</div><div class="v">' + mastered + '<small> 词</small></div></div>' +
        '<div class="stat-tile"><div class="k">最长连续</div><div class="v">' + state.bestStreak + '<small> 天</small></div></div>' +
        '<div class="stat-tile"><div class="k">累计复习</div><div class="v">' + totalReviewCount() + '<small> 次</small></div></div>' +
        '<div class="stat-tile"><div class="k">正确率</div><div class="v">' + (accuracy === null ? '—' : accuracy + '<small>%</small>') + '</div></div>' +
        '<div class="stat-tile"><div class="k">当前计划</div><div class="v">' + totalDays + '<small> 天</small></div></div>' +
      '</div>' +
    '</section>';

    const settings = '<section class="panel">' +
      '<div class="panel-head"><div><div class="panel-title">学习设置</div><div class="panel-sub">改完立即生效；未登录时数据只保存在本机。</div></div></div>' +
      '<div class="settings-form">' +
        '<div class="field"><label for="set-name">你的名字</label><input id="set-name" type="text" data-input="name" value="' + escapeHtml(state.profile.name) + '" maxlength="20" placeholder="小词芽"></div>' +
        '<div class="field"><label for="set-goal">每日新词</label><select id="set-goal" data-change="goal">' +
          GOAL_OPTIONS.map((value) => '<option value="' + value + '"' + (value === getGoal() ? ' selected' : '') + '>' + value + ' 个 / 天</option>').join('') +
        '</select><div class="hint">当前计划：' + totalDays + ' 天完成 3500 词。</div></div>' +
        '<div class="field"><label for="set-accent">发音口音</label><select id="set-accent" data-change="accent">' +
          '<option value="en-US"' + (state.profile.accent === 'en-US' ? ' selected' : '') + '>美式英语（US）</option>' +
          '<option value="en-GB"' + (state.profile.accent === 'en-GB' ? ' selected' : '') + '>英式英语（UK）</option>' +
        '</select></div>' +
        '<div class="field"><label for="set-rate">朗读语速</label><select id="set-rate" data-change="rate">' +
          '<option value="0.75"' + (Number(state.profile.rate) === 0.75 ? ' selected' : '') + '>慢一点</option>' +
          '<option value="0.9"' + (Number(state.profile.rate) === 0.9 ? ' selected' : '') + '>正常</option>' +
          '<option value="1.05"' + (Number(state.profile.rate) === 1.05 ? ' selected' : '') + '>稍快</option>' +
        '</select></div>' +
        '<div class="toggle-row"><div class="toggle-copy"><div class="t">音效</div><div class="h">答对 / 答错时播放提示音</div></div>' +
          '<label class="switch"><input type="checkbox" data-change="sound"' + (state.profile.sound ? ' checked' : '') + '><span></span></label></div>' +
        '<div class="toggle-row"><div class="toggle-copy"><div class="t">自动朗读</div><div class="h">打开新词卡片时自动读一遍</div></div>' +
          '<label class="switch"><input type="checkbox" data-change="autoplay"' + (state.profile.autoPlay ? ' checked' : '') + '><span></span></label></div>' +
      '</div>' +
    '</section>';

    const backup = readLocalBackup();
    const dataPanel = '<section class="panel">' +
      '<div class="panel-head"><div><div class="panel-title">数据与备份</div><div class="panel-sub">换设备或换浏览器时，可用云同步，也可以导出 / 导入备份。</div></div></div>' +
      '<div class="data-actions">' +
        '<button class="btn btn-sm btn-soft" data-action="export-json">导出进度</button>' +
        '<button class="btn btn-sm btn-blue" data-action="export-csv">导出学习报告</button>' +
        '<button class="btn btn-sm" data-action="import-json">导入进度</button>' +
        (backup ? '<button class="btn btn-sm btn-soft" data-action="restore-backup">恢复本机备份</button>' : '') +
        '<button class="btn btn-sm btn-danger" data-action="reset-data">重置全部</button>' +
      '</div>' +
      '<input id="import-file" type="file" accept="application/json,.json" data-input="import-file" hidden>' +
      '<div class="small muted" style="margin-top:10px">学习数据保存在这台设备的浏览器里，清理浏览器数据会丢失，建议定期导出备份。</div>' +
    '</section>';

    const about = '<details class="about-details">' +
      '<summary>关于词表与数据来源</summary>' +
      '<p>词表以公开的高考 3500 词资料为底本，去除重复、短语和低频变体后，按词频保留 3500 个核心词；释义、音标和例句经过程序清洗与整理，可能仍有少量不准确之处，欢迎对照词典使用。</p>' +
      '<ul>' +
        '<li>词表底本：Qwerty Learner 的 GaoKao_3500（GPL-3.0）与 word-forest（MIT）</li>' +
        '<li>例句：Tatoeba / manythings.org 中英例句（CC-BY 2.0 FR），中文经 OpenCC 转为简体</li>' +
        '<li>词频排序参考：OpenSubtitles 频率表（hermitdave/FrequencyWords）</li>' +
        '<li>朗读：浏览器内置语音合成；音效：Web Audio API</li>' +
      '</ul>' +
      '<p>完整署名与许可信息见文件夹里的 <b>CREDITS.md</b> 和 <b>README.md</b>。</p>' +
    '</details>';

    const main = '<div class="profile-main">' +
      stats +
      renderBadgesPanel() +
      renderWeeklyPanel() +
      renderHeatmapPanel() +
      about +
    '</div>';

    const side = '<aside class="profile-side">' + renderCloudPanel() + settings + dataPanel + '</aside>';

    return '<div class="page-head">' +
      '<div><div class="eyebrow">我的词林</div><h1 class="page-title">' + profileTitle + '</h1><p class="page-sub">每天 ' + getGoal() + ' 个新词，' + totalDays + ' 天种下一片词林。这里记录你的节奏、徽章和设置。</p></div>' +
    '</div>' + profileHero + '<div class="profile-grid">' + main + side + '</div>';
  }

  /* ---------------------------------------------------------
     plan
     --------------------------------------------------------- */
  function renderPlan() {
    const goal = getGoal();
    const totalDays = getTotalDays();
    const currentDay = getCurrentDay();
    const unitCount = getUnitCount();
    const currentUnit = getUnitIndex(currentDay);
    const totalWords = WORDS.length;
    const allLearned = getRemainingNewCount() === 0;

    const summary = '<div class="plan-summary">' +
      '<div class="summary-pill">每天 <b>' + goal + '</b> 个新词</div>' +
      '<div class="summary-pill">共 <b>' + totalWords + '</b> 个词</div>' +
      '<div class="summary-pill">计划 <b>' + totalDays + '</b> 天</div>' +
      (allLearned
        ? '<div class="summary-pill">计划已<b>完成</b></div>'
        : '<div class="summary-pill">预计 <b>' + fmtDate(getFinishDate()) + '</b> 完成</div>') +
    '</div>';

    const unitCards = [];
    for (let unitIndex = 0; unitIndex < unitCount; unitIndex += 1) {
      unitCards.push(renderUnitCard(unitIndex, currentUnit));
    }

    return '<div class="page-head">' +
      '<div>' +
        '<div class="eyebrow">' + totalDays + ' 天词林计划</div>' +
        '<h1 class="page-title">' + totalDays + ' 天，把 3500 个词种成一片林</h1>' +
        '<p class="page-sub">每 10 天一个单元，每天 ' + goal + ' 个新词。已学过的词会按记忆节奏回来复习，不用一次背完。</p>' +
      '</div>' +
      '<div class="page-actions"><button class="btn btn-sm" data-action="nav" data-route="home">回到首页</button></div>' +
    '</div>' +
    summary +
    '<div class="panel">' +
      '<div class="panel-head"><div><div class="panel-title">单元地图</div><div class="panel-sub">当前在第 ' + currentDay + ' 天 · 第 ' + (currentUnit + 1) + ' 单元</div></div></div>' +
      '<div class="unit-grid">' + unitCards.join('') + '</div>' +
    '</div>' +
    '<div class="plan-note" style="margin-top:16px"><span class="note-icon">🌱</span><div>想调整节奏？到“我的 → 学习设置”里修改每日新词数，计划天数和单元会自动重新计算。已学过的词不会丢。</div></div>';
  }

  function renderUnitCard(unitIndex, currentUnit) {
    const startDay = unitIndex * DAYS_PER_UNIT + 1;
    const endDay = Math.min(getTotalDays(), startDay + DAYS_PER_UNIT - 1);
    const days = [];
    for (let day = startDay; day <= endDay; day += 1) days.push(day);
    const completed = days.filter((day) => getDayState(day) === 'completed').length;
    const isCurrent = unitIndex === currentUnit;
    const locked = unitIndex > currentUnit;
    const name = getUnitName(unitIndex);
    const range = getUnitRange(unitIndex);

    return '<section class="unit-card ' + (isCurrent ? 'current ' : '') + (locked ? 'locked' : '') + '">' +
      '<div class="unit-card-head">' +
        '<div><div class="unit-card-title">第 ' + (unitIndex + 1) + ' 单元 · ' + escapeHtml(name) + '</div>' +
        '<div class="unit-card-meta">' + escapeHtml(range) + ' · 第 ' + startDay + '–' + endDay + ' 天</div></div>' +
        '<div class="unit-card-progress">' + completed + ' / ' + days.length + '</div>' +
      '</div>' +
      '<div class="day-grid">' + days.map(renderDayChip).join('') + '</div>' +
    '</section>';
  }

  function renderDayChip(day) {
    const stateName = getDayState(day);
    const label = stateName === 'completed' ? '✓' : stateName === 'current' ? '▶' : '🔒';
    return '<button class="day-chip ' + stateName + '" data-action="day" data-day="' + day + '" aria-label="第 ' + day + ' 天">' +
      '<b>' + day + '</b><span>' + label + '</span>' +
    '</button>';
  }

  /* ---------------------------------------------------------
     lesson flow
     --------------------------------------------------------- */
  function startNewLesson() {
    if (getRemainingNewCount() === 0) {
      showToast('3500 个词已经全部学完，去复习吧');
      navigate('review');
      return;
    }
    if (getNewToday() >= getGoal()) {
      showToast('今天的新词目标已完成，明天继续吧');
      navigate('review');
      return;
    }
    const allowance = Math.min(5, getGoal() - getNewToday());
    const words = getNextNewWords(allowance);
    if (!words.length) {
      showToast('暂时没有可以学习的新词');
      return;
    }
    lesson = {
      type: 'new',
      words: words,
      phase: 'learn',
      learnIndex: 0,
      qIndex: 0,
      questions: [],
      answered: false,
      selected: null,
      lastCorrect: false,
      correct: 0,
      wrong: 0,
      firstCorrect: 0,
      firstWrong: 0,
      xp: 0,
      newCount: 0,
      introduced: new Set(),
      mistakes: [],
      lastSpoken: -1,
      startedAt: Date.now()
    };
    if (introduceWord(words[0])) {
      lesson.newCount += 1;
      lesson.xp += 5;
    }
    lesson.introduced.add(words[0]);
    saveState();
    ui.lessonHint = false;
    navigate('lesson');
    if (state.profile.autoPlay) speak(words[0]);
  }

  function startReviewLesson() {
    const words = getDueWords(10);
    if (!words.length) {
      showToast('今天没有到期复习，试试随机复习吧');
      return;
    }
    startQuizLesson('review', words);
  }

  function startWrongLesson() {
    const words = getWrongWords(10);
    if (!words.length) {
      showToast('错词本是空的');
      return;
    }
    startQuizLesson('wrong', words);
  }

  function startRandomLesson() {
    const words = getRandomLearnedWords(10);
    if (!words.length) {
      showToast('先学几个新词吧');
      return;
    }
    startQuizLesson('random', words);
  }

  function startQuizLesson(type, words) {
    if (!words || !words.length) {
      showToast('没有可以练习的词');
      return;
    }
    lesson = {
      type: type,
      words: words.slice(),
      phase: 'quiz',
      learnIndex: 0,
      qIndex: 0,
      questions: buildQuestions(words, type),
      answered: false,
      selected: null,
      lastCorrect: false,
      correct: 0,
      wrong: 0,
      firstCorrect: 0,
      firstWrong: 0,
      xp: 0,
      newCount: 0,
      introduced: new Set(),
      mistakes: [],
      lastSpoken: -1,
      startedAt: Date.now()
    };
    navigate('lesson');
  }

  function startDay(day) {
    const stateName = getDayState(day);
    if (stateName === 'locked') {
      showToast('先完成前面的关卡，这一天还没解锁');
      return;
    }
    if (stateName === 'completed') {
      openDayModal(day);
      return;
    }
    if (day !== getCurrentDay()) {
      openDayModal(day);
      return;
    }
    if (getNewToday() >= getGoal()) {
      showToast('今天的新词目标已完成，明天继续这一天');
      return;
    }
    startNewLesson();
  }

  function handleLearnNext() {
    if (!lesson || lesson.phase !== 'learn') return;
    if (lesson.learnIndex < lesson.words.length - 1) {
      lesson.learnIndex += 1;
      const word = lesson.words[lesson.learnIndex];
      if (lesson.type === 'new' && !lesson.introduced.has(word)) {
        if (introduceWord(word)) {
          lesson.newCount += 1;
          lesson.xp += 5;
        }
        lesson.introduced.add(word);
      }
      saveState();
      ui.lessonHint = false;
      render();
      if (state.profile.autoPlay) speak(word);
    } else {
      lesson.phase = 'quiz';
      lesson.qIndex = 0;
      lesson.answered = false;
      lesson.selected = null;
      lesson.lastCorrect = false;
      lesson.questions = buildQuestions(lesson.words, lesson.type);
      render();
    }
  }

  function buildQuestions(words, type) {
    const cycle = ['en2cn', 'cn2en', 'listen', 'spell', 'cloze'];
    const canSpeak = canSpeakEnglish();
    const questions = [];
    words.forEach((word, index) => {
      const w = getWord(word);
      if (!w) return;
      let qtype = cycle[index % cycle.length];
      if (qtype === 'listen' && !canSpeak) qtype = 'en2cn';
      if (qtype === 'cloze') {
        const hasExample = !!w.e;
        const containsWord = hasExample && new RegExp('\\b' + escapeRegExp(w.w) + '\\b', 'i').test(w.e);
        if (!containsWord) qtype = 'en2cn';
      }
      const question = makeQuestion(word, qtype, words);
      if (question) questions.push(question);
    });
    return shuffle(questions);
  }

  function makeQuestion(word, type, pool) {
    const w = getWord(word);
    if (!w) return null;
    const kind = type === 'en2cn' ? 'meaning' : 'word';
    const answer = type === 'en2cn' ? (w.s || w.d) : w.w;
    let options = [];
    if (type !== 'spell') {
      const distractors = getDistractors(w, pool || [], 3, kind);
      const seen = new Set();
      options = [answer].concat(distractors.map((item) => kind === 'meaning' ? (item.s || item.d) : item.w));
      options = options.filter((option) => {
        if (!option || seen.has(option)) return false;
        seen.add(option);
        return true;
      });
      if (options.length < 4) {
        for (let i = 0; i < WORDS.length && options.length < 4; i += 1) {
          const candidate = WORDS[(i * 37 + word.length) % WORDS.length];
          const text = kind === 'meaning' ? (candidate.s || candidate.d) : candidate.w;
          if (text && !seen.has(text) && normalizeWord(candidate.w) !== normalizeWord(w.w)) {
            seen.add(text);
            options.push(text);
          }
        }
      }
      options = shuffle(options);
    }
    const question = {
      word: w.w,
      type: type,
      options: options,
      answer: answer,
      hint: makeSpellHint(w.w),
      retry: false,
      retryCount: 0
    };
    return question;
  }

  function getDistractors(target, pool, count, kind) {
    const targetKey = normalizeWord(target.w);
    const seen = new Set([kind === 'meaning' ? (target.s || target.d) : target.w]);
    const poolKeys = new Set();
    (pool || []).forEach((word) => poolKeys.add(normalizeWord(word)));
    Object.keys(state.words).forEach((word) => poolKeys.add(word));
    const candidates = [];
    poolKeys.forEach((key) => {
      const w = WORD_MAP.get(key);
      if (w) candidates.push(w);
    });
    if (candidates.length < 60) {
      sample(WORDS, 120).forEach((w) => {
        const key = normalizeWord(w.w);
        if (!poolKeys.has(key)) {
          poolKeys.add(key);
          candidates.push(w);
        }
      });
    }
    const targetPos = String(target.pos || '').split(/[\/,，]/).map((part) => part.trim()).filter(Boolean);
    const scored = candidates.filter((w) => normalizeWord(w.w) !== targetKey).map((w) => {
      let score = 0;
      const pos = String(w.pos || '');
      if (targetPos.some((part) => pos.includes(part))) score += 4;
      if (target.ct && w.ct === target.ct) score += 2;
      if (Math.abs(w.w.length - target.w.length) <= 2) score += 1;
      if (state.words[normalizeWord(w.w)]) score += 1;
      return { w: w, score: score };
    });
    scored.sort((a, b) => b.score - a.score);
    const picked = [];
    const top = scored.slice(0, 90);
    for (let i = 0; i < top.length && picked.length < count; i += 1) {
      const item = top[i];
      const text = kind === 'meaning' ? (item.w.s || item.w.d) : item.w.w;
      if (!text || seen.has(text)) continue;
      seen.add(text);
      picked.push(item.w);
    }
    if (picked.length < count) {
      for (let i = 0; i < WORDS.length && picked.length < count; i += 1) {
        const item = WORDS[i];
        const text = kind === 'meaning' ? (item.s || item.d) : item.w;
        if (!text || seen.has(text) || normalizeWord(item.w) === targetKey) continue;
        seen.add(text);
        picked.push(item);
      }
    }
    return picked;
  }

  function makeSpellHint(word) {
    return String(word).split('').map((char, index) => {
      if (index === 0) return char;
      if (char === ' ' || char === '-') return char;
      return '_';
    }).join(' ');
  }

  function submitAnswer(value) {
    if (!lesson || lesson.phase !== 'quiz' || lesson.answered) return;
    const q = lesson.questions[lesson.qIndex];
    if (!q) return;
    const correct = q.type === 'spell'
      ? normalizeWord(value) === normalizeWord(q.answer)
      : String(value) === String(q.answer);
    lesson.answered = true;
    lesson.selected = value;
    lesson.lastCorrect = correct;
    if (!q.retry) {
      if (correct) lesson.firstCorrect += 1;
      else lesson.firstWrong += 1;
    }
    if (correct) lesson.correct += 1;
    else lesson.wrong += 1;
    if (!correct && !lesson.mistakes.includes(q.word)) lesson.mistakes.push(q.word);
    const mode = lesson.type === 'new' ? 'new' : 'review';
    const gained = recordAnswer(q.word, correct, mode, !!q.retry);
    lesson.xp += gained;
    if (!correct && (q.retryCount || 0) < 2) {
      lesson.questions.push(Object.assign({}, q, {
        retry: true,
        retryCount: (q.retryCount || 0) + 1
      }));
    }
    render();
    playTone(correct ? 'good' : 'bad');
  }

  function submitSpell() {
    if (!lesson || lesson.phase !== 'quiz' || lesson.answered) return;
    const input = $('#spell-input');
    if (!input) return;
    submitAnswer(input.value);
  }

  function nextQuestion() {
    if (!lesson || lesson.phase !== 'quiz' || !lesson.answered) return;
    lesson.answered = false;
    lesson.selected = null;
    lesson.lastCorrect = false;
    lesson.qIndex += 1;
    if (lesson.qIndex >= lesson.questions.length) {
      finishLesson();
      return;
    }
    render();
  }

  function finishLesson() {
    if (!lesson) return;
    const totalFirst = lesson.firstCorrect + lesson.firstWrong;
    const accuracy = totalFirst ? Math.round((lesson.firstCorrect / totalFirst) * 100) : 100;
    let bonus = 5;
    if (lesson.firstWrong === 0 && totalFirst > 0) {
      bonus += 10;
      state.badges.perfect = true;
    }
    state.xp += bonus;
    const day = ensureDay(todayStr());
    day.xp = (Number(day.xp) || 0) + bonus;
    lesson.xp += bonus;
    updateBestStreak();
    saveState();
    result = {
      type: lesson.type,
      correct: lesson.firstCorrect,
      wrong: lesson.firstWrong,
      accuracy: accuracy,
      xp: lesson.xp,
      newCount: lesson.newCount,
      words: lesson.words.slice(),
      goalMet: isGoalMet(todayStr()),
      streak: computeStreak(),
      perfect: lesson.firstWrong === 0 && totalFirst > 0,
      confettiShown: false,
      duration: Math.max(0, Math.round((Date.now() - lesson.startedAt) / 1000))
    };
    lesson = null;
    playTone('complete');
    navigate('result');
  }

  function closeLesson() {
    if (!lesson) {
      navigate('home');
      return;
    }
    const wasNew = lesson.type === 'new';
    const saved = saveState();
    lesson = null;
    navigate('home');
    if (saved) {
      showToast(wasNew ? '已退出本关，学过的词会保留' : '已退出本关，答题记录已保存');
    } else {
      showToast('已退出本关，但进度保存失败，请导出 JSON 备份。', 'bad', 6000);
    }
  }

  function continueNext() {
    if (!result) {
      navigate('home');
      return;
    }
    if (result.type === 'new' && getRemainingNewCount() > 0 && getNewToday() < getGoal()) {
      startNewLesson();
    } else {
      navigate('home');
    }
  }

  function formatDuration(seconds) {
    const total = Math.max(0, Math.round(seconds));
    if (total < 60) return total + ' 秒';
    return Math.floor(total / 60) + ' 分 ' + (total % 60) + ' 秒';
  }

  /* ---------------------------------------------------------
     lesson rendering
     --------------------------------------------------------- */
  function lessonLabel(type) {
    return {
      new: '新词关卡',
      review: '到期复习',
      wrong: '错词练习',
      random: '自由复习'
    }[type] || '学习关卡';
  }

  function renderLesson() {
    if (!lesson) return '';
    if (lesson.phase === 'learn') return renderLearnPhase();
    return renderQuizPhase();
  }

  function renderLearnPhase() {
    const word = lesson.words[lesson.learnIndex];
    const w = getWord(word);
    if (!w) return '';
    const total = lesson.words.length;
    const index = lesson.learnIndex;
    const percent = Math.round((index / total) * 100);
    const isLast = index === total - 1;
    const phonetic = getPhonetic(w);
    const example = w.e
      ? '<div class="learn-example"><div class="ex-label">例句</div><div class="ex-en">' + highlightExample(w.e, w.w) + '</div><div class="ex-zh">' + escapeHtml(w.z || '') + '</div></div>'
      : '<div class="learn-example empty">这个词暂时没有例句，先记住它的发音和意思。</div>';

    return '<div class="lesson-view">' +
      '<div class="lesson-top">' +
        '<button class="icon-btn" data-action="close-lesson" aria-label="退出本关">✕</button>' +
        '<div class="lesson-progress"><i style="width:' + percent + '%"></i></div>' +
        '<div class="lesson-count">' + (index + 1) + ' / ' + total + '</div>' +
      '</div>' +
      '<div class="lesson-kicker"><span class="eyebrow">' + lessonLabel(lesson.type) + '</span><span class="small muted">先认识，再小测</span></div>' +
      '<div class="lesson-title">' + (isLast ? '认识最后一个词，就开始小测' : '先认识这几个词') + '</div>' +
      '<div class="lesson-sub">点喇叭听发音，读一读例句，再点“下一个”。</div>' +
      '<div class="learn-card">' +
        '<div class="learn-scene">' +
          '<div class="learn-emoji">' + escapeHtml(w.ic || '📘') + '</div>' +
          '<div><div class="learn-cat">' + escapeHtml(w.ct || '词汇') + '</div><div class="learn-word">' + escapeHtml(w.w) + '</div></div>' +
        '</div>' +
        '<div class="learn-ph">' +
          (phonetic ? '/' + escapeHtml(phonetic) + '/' : '') +
          ' <button class="speak-btn" data-action="play" data-word="' + escapeHtml(w.w) + '" aria-label="播放发音">🔊</button>' +
        '</div>' +
        (w.pos ? '<span class="learn-pos">' + escapeHtml(w.pos) + '</span>' : '') +
        '<div class="learn-def">' + escapeHtml(w.d) + '</div>' +
        example +
        (w.s ? '<div class="learn-actions"><span class="learn-hint">核心意思：' + escapeHtml(w.s) + '</span></div>' : '') +
      '</div>' +
      '<div class="lesson-footer">' +
        '<span class="footer-note">记住发音和意思，比一次背很多更重要。</span>' +
        '<button class="btn btn-primary btn-lg" data-action="learn-next">' + (isLast ? '开始小测验' : '下一个') + '</button>' +
      '</div>' +
    '</div>';
  }

  function renderQuizPhase() {
    if (!lesson) return '';
    const q = lesson.questions[lesson.qIndex];
    if (!q) return '';
    const total = lesson.questions.length;
    const percent = Math.round((lesson.qIndex / total) * 100);
    const quizTitle = lesson.type === 'new' ? '小测验' : '复习检测';
    const sub = lesson.type === 'new'
      ? '答错的词会再出现一次，帮你当场记住。'
      : '凭记忆作答，答错也没关系，系统会安排它明天再来。';

    return '<div class="lesson-view">' +
      '<div class="lesson-top">' +
        '<button class="icon-btn" data-action="close-lesson" aria-label="退出本关">✕</button>' +
        '<div class="lesson-progress"><i style="width:' + percent + '%"></i></div>' +
        '<div class="lesson-count">' + (lesson.qIndex + 1) + ' / ' + total + '</div>' +
      '</div>' +
      '<div class="lesson-kicker"><span class="eyebrow">' + lessonLabel(lesson.type) + '</span><span class="small muted">' + quizTitle + '</span></div>' +
      '<div class="lesson-title">' + quizTitle + '</div>' +
      '<div class="lesson-sub">' + sub + '</div>' +
      '<div class="quiz-panel">' + renderQuestion(q) + '</div>' +
      '<div class="lesson-footer">' +
        (lesson.answered
          ? '<span class="footer-note">' + (lesson.lastCorrect ? '很好，继续下一个。' : '记住正确答案，下一题再见。') + '</span>' +
            '<button class="btn btn-primary btn-lg" data-action="next-question">继续</button>'
          : '<span class="footer-note">' + (q.type === 'spell' ? '输入后按回车，或点“检查”。' : '选择后会自动判断。') + '</span>') +
      '</div>' +
    '</div>';
  }

  function renderQuestion(q) {
    const w = getWord(q.word);
    if (!w) return '';
    const phonetic = getPhonetic(w);
    const answered = lesson.answered;
    const isSpell = q.type === 'spell';
    let prompt = '';
    let optionsHtml = '';
    let spellHtml = '';

    if (q.type === 'en2cn') {
      prompt = '<div class="question-prompt-label">选择正确的中文意思</div>' +
        '<div class="question-prompt"><span class="q-word">' + escapeHtml(w.w) + '</span></div>' +
        '<div class="question-ph">' + (phonetic ? '/' + escapeHtml(phonetic) + '/' : '') +
          ' <button class="speak-btn" data-action="play" data-word="' + escapeHtml(w.w) + '" aria-label="播放发音">🔊</button>' +
        '</div>';
    } else if (q.type === 'cn2en') {
      prompt = '<div class="question-prompt-label">选择正确的英文单词</div>' +
        '<div class="question-prompt"><span class="q-meaning">' + escapeHtml(w.d) + '</span></div>' +
        (w.pos ? '<div class="question-ph">' + escapeHtml(w.pos) + '</div>' : '');
    } else if (q.type === 'listen') {
      prompt = '<div class="question-prompt-label">听发音，选出单词</div>' +
        '<div class="question-audio"><button class="speak-btn large" data-action="play" data-word="' + escapeHtml(w.w) + '" aria-label="播放发音">🔊</button><span class="audio-hint">可以反复听</span></div>';
    } else if (q.type === 'spell') {
      prompt = '<div class="question-prompt-label">根据中文和音标拼写单词</div>' +
        '<div class="question-prompt"><span class="q-meaning">' + escapeHtml(w.d) + '</span></div>' +
        '<div class="question-ph">' + (phonetic ? '/' + escapeHtml(phonetic) + '/' : '') + '</div>';
      spellHtml = '<div class="spell-row">' +
          '<input id="spell-input" class="spell-input ' + (answered ? (lesson.lastCorrect ? 'correct' : 'wrong') : '') + '" type="text" data-input="spell" value="' + (answered ? escapeHtml(lesson.selected || '') : '') + '" placeholder="输入英文单词" autocomplete="off" autocapitalize="none" spellcheck="false" ' + (answered ? 'disabled' : '') + '>' +
          '<button class="btn btn-primary" data-action="submit-spell" ' + (answered ? 'disabled' : '') + '>检查</button>' +
        '</div>' +
        '<div class="spell-hint">提示：<b>' + escapeHtml(q.hint) + '</b></div>';
    } else if (q.type === 'cloze') {
      prompt = '<div class="question-prompt-label">选出例句中缺失的单词</div>' +
        '<div class="question-example">' + blankExample(w.e, w.w) + '</div>' +
        '<div class="question-ph">' + escapeHtml(w.z || '') + '</div>';
    }

    if (!isSpell) {
      optionsHtml = '<div class="option-list">' + q.options.map((option, index) => {
        let cls = '';
        if (answered) {
          if (option === q.answer) cls = 'correct';
          else if (option === lesson.selected) cls = 'wrong';
          else cls = 'dimmed';
        }
        return '<button class="option-btn ' + cls + '" data-action="answer" data-value="' + escapeHtml(option) + '" ' + (answered ? 'disabled' : '') + '>' +
          '<span class="option-key">' + (index + 1) + '</span>' +
          '<span class="option-text ' + (q.type === 'en2cn' ? 'option-def' : 'option-word') + '">' + escapeHtml(option) + '</span>' +
        '</button>';
      }).join('') + '</div>';
    }

    let feedback = '';
    if (answered) {
      const body = lesson.lastCorrect
        ? '答对了！' + (w.e ? '再看看例句，把词放回句子里。' : '保持这个节奏。')
        : '正确答案是 <span class="fb-answer">' + escapeHtml(q.answer) + '</span>。' + escapeHtml(w.d);
      const example = w.e ? '<div class="fb-example">' + highlightExample(w.e, w.w) + '<small>' + escapeHtml(w.z || '') + '</small></div>' : '';
      feedback = '<div class="feedback ' + (lesson.lastCorrect ? 'good' : 'bad') + '">' +
        '<div class="feedback-title">' + (lesson.lastCorrect ? '✓ 答对了！' : '✕ 再记一下') + '</div>' +
        '<div class="feedback-body">' + body + example + '</div>' +
      '</div>';
    }

    return '<div class="question-card">' + prompt + optionsHtml + spellHtml + feedback + '</div>';
  }

  /* ---------------------------------------------------------
     result
     --------------------------------------------------------- */
  function renderResult() {
    if (!result) return '';
    if (!result.confettiShown && result.goalMet) {
      result.confettiShown = true;
      setTimeout(launchConfetti, 180);
    }
    const remaining = getRemainingNewCount();
    const dueCount = getDueCount();
    const title = result.perfect ? '全对！太厉害了' : result.accuracy >= 80 ? '完成啦，手感不错' : '完成啦，再巩固一下';
    const reviewNote = result.wrong > 0 ? '答错的词已经回到明天的队列。' : '全部答对，复习间隔已经拉长。';
    let sub;
    if (result.type === 'new') {
      if (remaining === 0) {
        sub = '新学了 ' + result.newCount + ' 个词。3500 个词已全部学完，接下来用复习把它们牢牢记住。';
      } else {
        sub = '新学了 ' + result.newCount + ' 个词。' + (result.goalMet ? '今天的新词目标已经完成。' : '今天的 ' + getGoal() + ' 个新词还在前面等你。');
      }
    } else {
      sub = '复习了 ' + result.words.length + ' 个词。' + reviewNote;
    }
    const thirdLabel = result.type === 'new' ? '新学单词' : '复习词数';
    const thirdValue = result.type === 'new' ? result.newCount : result.words.length;

    return '<div class="result-view">' +
      '<div class="result-mascot">' + mascotSvg() + '</div>' +
      '<h1 class="result-title">' + title + '</h1>' +
      '<p class="result-sub">' + sub + '</p>' +
      (result.goalMet ? '<div class="result-goal">🎉 今日目标达成 · 连续 ' + result.streak + ' 天</div>' : '') +
      '<div class="result-stats">' +
        '<div class="result-stat"><div class="k">正确率</div><div class="v">' + result.accuracy + '<small>%</small></div></div>' +
        '<div class="result-stat"><div class="k">获得 XP</div><div class="v">+' + result.xp + '</div></div>' +
        '<div class="result-stat"><div class="k">' + thirdLabel + '</div><div class="v">' + thirdValue + '<small> 词</small></div></div>' +
      '</div>' +
      '<div class="result-actions">' +
        (result.type === 'new' && remaining > 0 && !result.goalMet
          ? '<button class="btn btn-primary btn-lg" data-action="continue-next">继续下一关</button>'
          : '') +
        (dueCount > 0
          ? '<button class="btn btn-yellow btn-lg" data-action="start-review">去复习 ' + Math.min(10, dueCount) + ' 词</button>'
          : '') +
        '<button class="btn btn-lg" data-action="nav" data-route="home">回到首页</button>' +
      '</div>' +
      '<div class="small muted" style="margin-top:14px">本关用时 ' + formatDuration(result.duration) + ' · 错词 ' + result.wrong + ' 个</div>' +
    '</div>';
  }

  /* ---------------------------------------------------------
     modal
     --------------------------------------------------------- */
  function openWordModal(word) {
    modal = { type: 'word', word: normalizeWord(word) };
    renderModal();
  }

  function openDayModal(day) {
    modal = { type: 'day', day: day };
    renderModal();
  }

  function closeModal() {
    modal = null;
    renderModal();
  }

  function renderModal() {
    const root = document.getElementById('modal-root');
    if (!root) return;
    if (!modal) {
      root.innerHTML = '';
      return;
    }
    if (modal.type === 'word') {
      const w = getWord(modal.word);
      if (!w) {
        modal = null;
        root.innerHTML = '';
        return;
      }
      const ws = getWS(modal.word);
      const status = wordStatus(modal.word);
      const phonetic = getPhonetic(w);
      const example = w.e
        ? '<div class="modal-example"><div class="ex-en">' + highlightExample(w.e, w.w) + '</div><div class="ex-zh">' + escapeHtml(w.z || '') + '</div></div>'
        : '';
      root.innerHTML = '<div class="modal-overlay" data-action="modal-overlay">' +
        '<div class="modal" role="dialog" aria-modal="true" aria-label="' + escapeHtml(w.w) + ' 的单词详情">' +
          '<div class="modal-head">' +
            '<div><div class="modal-title">单词详情</div><div class="modal-sub">' + escapeHtml(w.pos || '词汇') + '</div></div>' +
            '<button class="icon-btn" data-action="close-modal" aria-label="关闭">✕</button>' +
          '</div>' +
          '<div class="modal-word">' + escapeHtml(w.w) + '</div>' +
          '<div class="modal-ph">' + (phonetic ? '/' + escapeHtml(phonetic) + '/' : '') +
            ' <button class="speak-btn" data-action="play" data-word="' + escapeHtml(w.w) + '" aria-label="播放发音">🔊</button>' +
          '</div>' +
          '<div class="modal-def">' + escapeHtml(w.d) + '</div>' +
          example +
          '<div class="modal-actions">' +
            '<button class="btn btn-sm btn-soft" data-action="mark-review" data-word="' + escapeHtml(w.w) + '">加入今日复习</button>' +
            '<button class="btn btn-sm btn-blue" data-action="mark-mastered" data-word="' + escapeHtml(w.w) + '">标记已掌握</button>' +
            '<button class="btn btn-sm" data-action="reset-word" data-word="' + escapeHtml(w.w) + '">重新学习</button>' +
            '<button class="btn btn-sm btn-ghost modal-close" data-action="close-modal">关闭</button>' +
          '</div>' +
          '<div class="small muted" style="margin-top:12px">' + statusBadgeHtml(status) + (ws ? ' · 下次复习 ' + fmtDate(ws.d) : ' · 还没开始学') + '</div>' +
        '</div>' +
      '</div>';
      return;
    }
    if (modal.type === 'day') {
      const day = modal.day;
      const words = getDayWords(day);
      const learned = getDayLearned(day);
      const stateName = getDayState(day);
      const canStart = day === getCurrentDay() && getNewToday() < getGoal() && getRemainingNewCount() > 0;
      root.innerHTML = '<div class="modal-overlay" data-action="modal-overlay">' +
        '<div class="modal" role="dialog" aria-modal="true" aria-label="第 ' + day + ' 天单词列表">' +
          '<div class="modal-head">' +
            '<div><div class="modal-title">第 ' + day + ' 天</div><div class="modal-sub">' + words.length + ' 个词 · 已学 ' + learned + ' 个 · ' + (stateName === 'completed' ? '已完成' : stateName === 'current' ? '进行中' : '未解锁') + '</div></div>' +
            '<button class="icon-btn" data-action="close-modal" aria-label="关闭">✕</button>' +
          '</div>' +
          '<div class="day-word-list">' + words.map((word) => {
            const w = getWord(word);
            if (!w) return '';
            return '<button class="day-word" data-action="open-word" data-word="' + escapeHtml(w.w) + '">' +
              '<span class="dw-word">' + escapeHtml(w.w) + '</span>' +
              '<span class="dw-def">' + escapeHtml(w.s || w.d) + '</span>' +
            '</button>';
          }).join('') + '</div>' +
          '<div class="modal-actions">' +
            (canStart ? '<button class="btn btn-primary" data-action="start-day" data-day="' + day + '">开始这一天</button>' : '') +
            '<button class="btn btn-ghost modal-close" data-action="close-modal">关闭</button>' +
          '</div>' +
        '</div>' +
      '</div>';
    }
  }

  /* ---------------------------------------------------------
     router / render root
     --------------------------------------------------------- */
  function parseRoute() {
    const hash = location.hash.replace(/^#\/?/, '').trim();
    const allowed = ['home', 'review', 'wordbook', 'profile', 'plan', 'lesson', 'result'];
    return allowed.includes(hash) ? hash : 'home';
  }

  function navigate(path) {
    if (path !== 'result') result = null;
    if (path !== 'lesson') lesson = null;
    const hash = '#/' + path;
    if (location.hash === hash) {
      route = path;
      render();
    } else {
      location.hash = hash;
    }
    window.scrollTo(0, 0);
  }

  function render() {
    const app = document.getElementById('app');
    if (!app) return;
    document.body.classList.toggle('in-lesson', route === 'lesson' || route === 'result');
    if (route === 'lesson') {
      if (!lesson) {
        route = 'home';
        location.hash = '#/home';
        return;
      }
      app.innerHTML = renderLesson();
    } else if (route === 'result') {
      if (!result) {
        route = 'home';
        location.hash = '#/home';
        return;
      }
      app.innerHTML = renderResult();
    } else {
      let content = '';
      if (route === 'home') content = renderHome();
      else if (route === 'review') content = renderReview();
      else if (route === 'wordbook') content = renderWordbook();
      else if (route === 'profile') content = renderProfile();
      else if (route === 'plan') content = renderPlan();
      else {
        route = 'home';
        content = renderHome();
      }
      app.innerHTML = renderTopbar() + content + renderBottomNav();
    }
    renderModal();
    afterRender();
  }

  function afterRender() {
    if (ui.focusWordbook) {
      const input = $('[data-input="wordbook-search"]');
      if (input) {
        input.focus();
        const pos = ui.wordbookCaret == null ? input.value.length : ui.wordbookCaret;
        try { input.setSelectionRange(pos, pos); } catch (error) {}
      }
      ui.focusWordbook = false;
      ui.wordbookCaret = null;
    }
    if (route === 'lesson' && lesson && lesson.phase === 'quiz' && !lesson.answered) {
      const q = lesson.questions[lesson.qIndex];
      if (!q) return;
      if (q.type === 'spell') {
        const input = $('#spell-input');
        if (input) input.focus({ preventScroll: true });
      } else if (q.type === 'listen' && state.profile.autoPlay && lesson.lastSpoken !== lesson.qIndex) {
        lesson.lastSpoken = lesson.qIndex;
        speak(q.word);
      }
    }
  }

  /* ---------------------------------------------------------
     audio / toast / confetti
     --------------------------------------------------------- */
  function canSpeakEnglish() {
    if (!('speechSynthesis' in window)) return false;
    try {
      const voices = window.speechSynthesis.getVoices();
      if (!voices || !voices.length) return true;
      return voices.some((voice) => /^en(?:-|_|$)/i.test(String(voice.lang || '')));
    } catch (error) {
      return false;
    }
  }

  function speak(word) {
    if (!word) return;
    if (!('speechSynthesis' in window)) {
      showToast('当前浏览器不支持语音朗读');
      return;
    }
    try {
      window.speechSynthesis.cancel();
      const utterance = new SpeechSynthesisUtterance(word);
      utterance.lang = state.profile.accent || 'en-US';
      utterance.rate = clamp(Number(state.profile.rate) || 0.9, 0.6, 1.2);
      utterance.pitch = 1.05;
      window.speechSynthesis.speak(utterance);
    } catch (error) {
      showToast('语音播放失败，请检查浏览器设置');
    }
  }

  function playTone(kind) {
    if (!state.profile.sound) return;
    try {
      const Ctx = window.AudioContext || window.webkitAudioContext;
      if (!Ctx) return;
      if (!audioCtx) audioCtx = new Ctx();
      if (audioCtx.state === 'suspended') audioCtx.resume();
      const osc = audioCtx.createOscillator();
      const gain = audioCtx.createGain();
      osc.connect(gain);
      gain.connect(audioCtx.destination);
      const now = audioCtx.currentTime;
      if (kind === 'good') {
        osc.frequency.setValueAtTime(660, now);
        osc.frequency.setValueAtTime(880, now + 0.08);
      } else if (kind === 'bad') {
        osc.frequency.setValueAtTime(220, now);
        osc.frequency.setValueAtTime(180, now + 0.12);
      } else {
        osc.frequency.setValueAtTime(523, now);
        osc.frequency.setValueAtTime(659, now + 0.1);
        osc.frequency.setValueAtTime(784, now + 0.2);
      }
      gain.gain.setValueAtTime(0.001, now);
      gain.gain.exponentialRampToValueAtTime(0.07, now + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.32);
      osc.start(now);
      osc.stop(now + 0.35);
    } catch (error) {
      // audio is an enhancement; ignore failures
    }
  }

  function showToast(message, kind, duration) {
    const el = document.getElementById('toast');
    if (!el) return;
    el.textContent = message;
    el.className = 'toast show ' + (kind || '');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { el.className = 'toast'; }, duration || 2400);
  }

  function launchConfetti() {
    const colors = ['#2f9e6f', '#ffc94a', '#ff8a65', '#5aa9e6', '#8d7ae6', '#b8e986'];
    for (let i = 0; i < 36; i += 1) {
      const piece = document.createElement('i');
      piece.className = 'confetti-piece';
      piece.style.left = Math.random() * 100 + 'vw';
      piece.style.background = colors[i % colors.length];
      piece.style.width = (6 + Math.random() * 7) + 'px';
      piece.style.height = (8 + Math.random() * 8) + 'px';
      piece.style.setProperty('--dur', (1.6 + Math.random() * 1.2) + 's');
      piece.style.setProperty('--delay', (Math.random() * 0.3) + 's');
      document.body.appendChild(piece);
      setTimeout(() => piece.remove(), 3300);
    }
  }

  /* ---------------------------------------------------------
     word actions
     --------------------------------------------------------- */
  function markForReview(word) {
    const w = getWord(word);
    if (!w) return;
    if (!getWS(w.w)) introduceWord(w.w);
    const ws = getWS(w.w);
    ws.d = todayStr();
    const saved = saveState();
    closeModal();
    render();
    if (saved) {
      showToast('已加入今日复习');
    } else {
      showToast('已加入今日复习，但保存失败，请导出 JSON 备份。', 'bad', 6000);
    }
  }

  function markMastered(word) {
    const w = getWord(word);
    if (!w) return;
    if (!getWS(w.w)) introduceWord(w.w);
    const ws = getWS(w.w);
    ws.b = 5;
    ws.d = addDays(todayStr(), 30);
    ws.q = false;
    const saved = saveState();
    closeModal();
    render();
    if (saved) {
      showToast('已标记为掌握');
    } else {
      showToast('已标记为掌握，但保存失败，请导出 JSON 备份。', 'bad', 6000);
    }
  }

  function resetWord(word) {
    const w = getWord(word);
    if (!w) return;
    if (!getWS(w.w)) {
      showToast('这个词还没开始学');
      return;
    }
    const ws = getWS(w.w);
    ws.b = 1;
    ws.d = addDays(todayStr(), 1);
    ws.q = false;
    const saved = saveState();
    closeModal();
    render();
    if (saved) {
      showToast('已重置为学习中');
    } else {
      showToast('已重置为学习中，但保存失败，请导出 JSON 备份。', 'bad', 6000);
    }
  }

  function clearWordbookSearch() {
    ui.wordbookQuery = '';
    ui.wordbookFilter = 'all';
    ui.wordbookLimit = 60;
    ui.focusWordbook = true;
    ui.wordbookCaret = 0;
    render();
  }

  /* ---------------------------------------------------------
     import / export
     --------------------------------------------------------- */
  function downloadBlob(filename, blob) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1500);
  }

  function exportJSON() {
    const data = Object.assign({}, state, { exportedAt: new Date().toISOString(), app: '词芽 3500' });
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
    downloadBlob('词芽3500-进度-' + todayStr().replace(/-/g, '') + '.json', blob);
    showToast('已导出进度备份');
  }

  function exportCSV() {
    const lines = ['日期,新词,复习,首答对,首答错,经验值'];
    Object.keys(state.days).sort().forEach((date) => {
      const day = state.days[date];
      lines.push([date, day.n || 0, day.r || 0, day.c || 0, day.w || 0, day.xp || 0].join(','));
    });
    const blob = new Blob(['\ufeff' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8' });
    downloadBlob('词芽3500-学习报告-' + todayStr().replace(/-/g, '') + '.csv', blob);
    showToast('已导出学习报告');
  }

  function triggerImport() {
    const input = $('#import-file');
    if (input) {
      input.value = '';
      input.click();
    }
  }

  function importFile(file) {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const data = JSON.parse(String(reader.result));
        if (!data || typeof data !== 'object' || Array.isArray(data) || !data.words || typeof data.words !== 'object' || Array.isArray(data.words)) {
          throw new Error('bad file');
        }
        if (!window.confirm('导入备份会覆盖当前的学习进度和设置' + (cloud.session ? '，并覆盖云端进度' : '') + '，确定继续吗？')) return;
        writeLocalBackup('import');
        if (cloud.session) markOverwritePending();
        state = sanitizeState(data);
        const saved = saveState();
        modal = null;
        renderModal();
        render();
        if (saved) {
          showToast('进度已导入');
        } else {
          showToast('进度已导入当前页面，但保存失败，请导出 JSON 备份。', 'bad', 6000);
        }
      } catch (error) {
        showToast('文件格式不对，导入失败', 'bad');
      }
    };
    reader.onerror = () => showToast('读取文件失败，请重试', 'bad');
    reader.readAsText(file);
  }

  async function resetData() {
    const cloudNote = cloud.session ? '本机和云端都会清空' : '本机进度会清空';
    if (!window.confirm('确定要重置全部学习进度吗？' + cloudNote + '。')) return;
    writeLocalBackup('reset');
    if (cloud.session) markOverwritePending();
    try { localStorage.removeItem(STORAGE_KEY); } catch (error) { /* ignore */ }
    state = defaultState();
    state.resetAt = new Date().toISOString();
    state.updatedAt = state.resetAt;
    const saved = persistState();
    lesson = null;
    result = null;
    modal = null;
    renderModal();
    ui.reviewTab = 'due';
    ui.wordbookFilter = 'all';
    ui.wordbookQuery = '';
    ui.wordbookLimit = 60;
    route = 'home';
    if (location.hash !== '#/home') location.hash = '#/home';
    else render();
    if (cloud.session) {
      await syncToCloud({ silent: true });
      if (cloud.status !== 'synced') {
        showToast('本机已重置，但云端清除失败，请检查网络后重新点“重置全部”。', 'bad', 6000);
        return;
      }
      clearOverwritePending();
    }
    if (saved) {
      showToast('已重置全部进度');
    } else {
      showToast('已重置当前页面，但浏览器存储无法清除，请手动清除站点数据。', 'bad', 6000);
    }
  }

  /* ---------------------------------------------------------
     events
     --------------------------------------------------------- */
  document.addEventListener('click', (event) => {
    const actionEl = event.target.closest ? event.target.closest('[data-action]') : null;
    if (!actionEl) return;
    const action = actionEl.dataset.action;
    if (action === 'modal-overlay') {
      if (event.target === actionEl) closeModal();
      return;
    }
    switch (action) {
      case 'nav':
        navigate(actionEl.dataset.route);
        break;
      case 'start-new':
        startNewLesson();
        break;
      case 'start-review':
        startReviewLesson();
        break;
      case 'start-wrong':
        startWrongLesson();
        break;
      case 'start-random':
        startRandomLesson();
        break;
      case 'day':
        startDay(Number(actionEl.dataset.day));
        break;
      case 'start-day':
        closeModal();
        startDay(Number(actionEl.dataset.day));
        break;
      case 'open-word':
        openWordModal(actionEl.dataset.word);
        break;
      case 'close-modal':
        closeModal();
        break;
      case 'mark-review':
        markForReview(actionEl.dataset.word);
        break;
      case 'mark-mastered':
        markMastered(actionEl.dataset.word);
        break;
      case 'reset-word':
        resetWord(actionEl.dataset.word);
        break;
      case 'play':
        speak(actionEl.dataset.word);
        break;
      case 'learn-next':
        handleLearnNext();
        break;
      case 'answer':
        submitAnswer(actionEl.dataset.value);
        break;
      case 'submit-spell':
        submitSpell();
        break;
      case 'next-question':
        nextQuestion();
        break;
      case 'close-lesson':
        closeLesson();
        break;
      case 'continue-next':
        continueNext();
        break;
      case 'review-tab':
        ui.reviewTab = actionEl.dataset.tab;
        render();
        break;
      case 'wordbook-filter':
        ui.wordbookFilter = actionEl.dataset.filter;
        ui.wordbookLimit = 60;
        render();
        break;
      case 'wordbook-more':
        ui.wordbookLimit += 60;
        render();
        break;
      case 'clear-search':
        clearWordbookSearch();
        break;
      case 'export-json':
        exportJSON();
        break;
      case 'export-csv':
        exportCSV();
        break;
      case 'import-json':
        triggerImport();
        break;
      case 'cloud-sign-in':
        handleCloudSignIn();
        break;
      case 'cloud-sign-up':
        handleCloudSignUp();
        break;
      case 'cloud-sign-out':
        handleCloudSignOut();
        break;
      case 'cloud-sync':
        handleCloudSync();
        break;
      case 'restore-backup':
        restoreLocalBackup();
        break;
      case 'reset-data':
        resetData();
        break;
      default:
        break;
    }
  });

  document.addEventListener('input', (event) => {
    const target = event.target;
    if (!target || !target.matches) return;
    if (composing) return;
    if (target.matches('[data-input="wordbook-search"]')) {
      ui.wordbookQuery = target.value;
      ui.wordbookLimit = 60;
      ui.wordbookCaret = target.selectionStart;
      ui.focusWordbook = true;
      render();
    } else if (target.matches('[data-input="name"]')) {
      state.profile.name = target.value.slice(0, 20);
      saveState();
    }
  });

  document.addEventListener('change', (event) => {
    const target = event.target;
    if (!target || !target.matches) return;
    if (target.matches('[data-change="goal"]')) {
      const goal = Number(target.value);
      if (GOAL_OPTIONS.includes(goal)) {
        state.profile.dailyGoal = goal;
        const saved = saveState();
        render();
        if (saved) {
          showToast('每日新词已调整为 ' + goal + ' 个');
        } else {
          showToast('每日新词已调整为 ' + goal + ' 个，但保存失败，请导出 JSON 备份。', 'bad', 6000);
        }
      }
    } else if (target.matches('[data-change="accent"]')) {
      state.profile.accent = target.value === 'en-GB' ? 'en-GB' : 'en-US';
      saveState();
      render();
    } else if (target.matches('[data-change="rate"]')) {
      state.profile.rate = clamp(Number(target.value) || 0.9, 0.6, 1.2);
      saveState();
    } else if (target.matches('[data-change="sound"]')) {
      state.profile.sound = target.checked;
      saveState();
      if (state.profile.sound) playTone('good');
    } else if (target.matches('[data-change="autoplay"]')) {
      state.profile.autoPlay = target.checked;
      saveState();
    } else if (target.matches('[data-input="name"]')) {
      render();
    } else if (target.matches('[data-input="import-file"]')) {
      const file = target.files && target.files[0];
      importFile(file);
      target.value = '';
    }
  });

  document.addEventListener('compositionstart', () => {
    composing = true;
  });
  document.addEventListener('compositionend', (event) => {
    composing = false;
    const target = event.target;
    if (!target || !target.matches) return;
    if (target.matches('[data-input="wordbook-search"]')) {
      ui.wordbookQuery = target.value;
      ui.wordbookLimit = 60;
      ui.wordbookCaret = target.value.length;
      ui.focusWordbook = true;
      render();
    } else if (target.matches('[data-input="name"]')) {
      state.profile.name = target.value.slice(0, 20);
      saveState();
    }
  });

  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
      if (modal) {
        closeModal();
        return;
      }
    }
    if (modal) return;
    if (route === 'lesson' && lesson) {
      if (event.key === 'Enter' && event.target.closest && event.target.closest('button')) return;
      if (lesson.phase === 'learn') {
        if (event.key === 'Enter') {
          event.preventDefault();
          handleLearnNext();
        }
        return;
      }
      const q = lesson.questions[lesson.qIndex];
      if (!q) return;
      if (event.key === 'Enter') {
        if (lesson.answered) {
          event.preventDefault();
          nextQuestion();
        } else if (q.type === 'spell') {
          event.preventDefault();
          submitSpell();
        }
        return;
      }
      if (!lesson.answered && q.type !== 'spell' && /^[1-4]$/.test(event.key) && !(event.target.closest && event.target.closest('input'))) {
        const option = q.options[Number(event.key) - 1];
        if (option) {
          event.preventDefault();
          submitAnswer(option);
        }
      }
      return;
    }
    if (route === 'profile' && event.key === 'Enter' && event.target && (event.target.id === 'cloud-email' || event.target.id === 'cloud-password')) {
      event.preventDefault();
      handleCloudSignIn();
      return;
    }
    if ((event.key === 'Enter' || event.key === ' ') && event.target.closest) {
      if (event.target.closest('button')) return;
      const row = event.target.closest('[data-action="open-word"]');
      if (row) {
        event.preventDefault();
        openWordModal(row.dataset.word);
      }
    }
  });

  window.addEventListener('hashchange', () => {
    route = parseRoute();
    if (route === 'lesson' && !lesson) {
      route = 'home';
      location.hash = '#/home';
      return;
    }
    if (route === 'result' && !result) {
      route = 'home';
      location.hash = '#/home';
      return;
    }
    if (route !== 'lesson' && route !== 'result') {
      if (lesson) saveState();
      lesson = null;
      result = null;
    }
    render();
  });

  window.addEventListener('beforeunload', () => { persistState(); });

  window.addEventListener('online', () => {
    if (!cloud.session) return;
    cloud.status = 'signed-in';
    syncAfterLogin({ silent: true });
  });

  document.addEventListener('visibilitychange', () => {
    if (!cloud.session) return;
    if (document.visibilityState === 'hidden') {
      if (cloud.syncTimer) {
        clearTimeout(cloud.syncTimer);
        cloud.syncTimer = null;
      }
      syncToCloud({ silent: true });
    } else if (document.visibilityState === 'visible') {
      syncAfterLogin({ silent: true });
    }
  });

  window.addEventListener('storage', (event) => {
    if (event.key === CLOUD_SESSION_KEY) {
      const session = readCloudSession();
      cloud.session = session;
      cloud.user = session ? session.user : null;
      cloud.status = session ? 'signed-in' : 'signed-out';
      cloud.error = '';
      refreshCloudUI(true);
      return;
    }
    if (event.key !== STORAGE_KEY) return;
    if (route === 'lesson' || route === 'result' || modal) return;
    try {
      state = event.newValue === null ? defaultState() : sanitizeState(JSON.parse(event.newValue));
      render();
    } catch (error) {
      // ignore malformed updates from other tabs
    }
  });

  /* ---------------------------------------------------------
     boot
     --------------------------------------------------------- */
  async function init() {
    if (!WORDS.length) {
      const app = document.getElementById('app');
      if (app) {
        app.innerHTML = '<div class="panel"><h1>词表加载失败</h1><p>请确认 assets/words.js 存在，并重新打开页面。</p></div>';
      }
      return;
    }
    const verified = await consumeAuthHash();
    if (!location.hash) location.hash = '#/home';
    route = parseRoute();
    render();
    if (verified) {
      showToast('邮箱验证成功，已自动登录');
    } else if (cloud.error) {
      showToast(cloud.error, 'bad', 5000);
    }
    if (!storageAvailable()) {
      storageWarningShown = true;
      showToast('浏览器本地存储不可用或已满，关闭页面后进度可能丢失，请及时导出 JSON 备份', 'bad', 6000);
    }
    if ('serviceWorker' in navigator && /^https?:/.test(location.protocol)) {
      navigator.serviceWorker.register('sw.js').catch(() => {});
    }
    initCloud();
  }

  init();
})();
