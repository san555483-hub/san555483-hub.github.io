/*
 * uni-shop-auth.js ── 🔵 購物｜店家會話鑰 ssk 前台共用檔 v1.0（2026-12-11，D-154 B2，規格 v0.1.9 R10 §七-1）
 *
 * 做什麼：店家 Google（Firebase uni-hair-shop）登入 → POST shopAuthLogin 換 ssk → 存 sessionStorage →
 *        包裝 window.fetch：只對「🔵 網址＋店家級 action（A1／A2）」自動附 ssk 與 pg。
 * 不做什麼：客人端請求（下單、listShopCredits、deductShopCredit、公開讀取）一律原樣送出、不附 ssk；
 *          收到 error:'auth' 只清 ssk＋提示，不自動重送任何請求。
 * 用法：  頁面已有 Firebase 登入（admin.html、index.html）→ UNIShopAuth.init({pg, getIdToken})
 *        頁面沒有 Firebase（vip-admin、shop_carousel_admin、shop-credit-sign）→ UNIShopAuth.init({pg, own:true})
 *        再以 UNIShopAuth.googleLogin()／googleLogout() 登入登出。
 * 回滾：  頁面移除 <script src="uni-shop-auth.js"> 與 init 呼叫即恢復原狀；伺服器 MODE＝off／observe 時本檔單獨存在也無害。
 */
(function () {
  'use strict';
  if (window.UNIShopAuth) return;

  var SHOP = 'https://script.google.com/macros/s/AKfycbwFLBUwkVoxXOccvgUWdsbaMt4TmAorHHIQOEsWlek9rEGi1YzoMnZi2-JnBEOG56xmxw/exec';
  var KEY = 'uni_shop_ssk';
  var PAGES = ['admin', 'index-owner', 'vip-admin', 'carousel', 'credit-sign'];
  // 與 m_shop_auth.gs SHA_GRADE 的 A1＋A2 一致（只有這些 action 附 ssk）
  var ADMIN = {
    GET: ['getOrdersV2', 'updateOrderStatus', 'listCoupons', 'addCoupon', 'editCoupon', 'deleteCoupon',
      'getCarousel', 'saveCarousel', 'pushTest', 'saveProduct', 'deleteProduct', 'saveSettings',
      'saveVideo', 'saveMarquee', 'deleteMarquee', 'saveCouponType', 'deleteCouponType', 'bindLineUid'],
    POST: ['addShopCredit', 'deleteShopCredit', 'getOrder', 'updateOrder', 'addCoupon', 'editCoupon', 'deleteCoupon',
      'saveProduct', 'deleteProduct', 'saveSettings', 'saveVideo', 'saveMarquee', 'deleteMarquee']
  };
  var FB_CFG = {
    apiKey: 'AIzaSyBIjbjkdA7h-rzZK4RKMBEwMNUg9R3kMqY', authDomain: 'uni-hair-shop.firebaseapp.com', projectId: 'uni-hair-shop',
    storageBucket: 'uni-hair-shop.firebasestorage.app', messagingSenderId: '643874710249', appId: '1:643874710249:web:9910edcffda00c9d53c678'
  };
  var FB_VER = '10.12.2';
  var MSG_EXPIRED = '🔒 店家登入已過期，請重新登入';
  var MSG_NEED = '🔒 需要店家登入，請先按「店家登入」';

  var cfg = { pg: '', getIdToken: null, toast: null, own: false };
  var rawFetch = window.fetch.bind(window);
  var minting = null, fb = null, fbLoading = null;

  function now() { return Date.now(); }
  function ssGet(k) { try { return sessionStorage.getItem(k); } catch (_) { return null; } }
  function ssSet(k, v) { try { sessionStorage.setItem(k, v); } catch (_) {} }
  function ssDel(k) { try { sessionStorage.removeItem(k); } catch (_) {} }

  function toast(msg) {
    try { if (typeof cfg.toast === 'function') return cfg.toast(msg); } catch (_) {}
    try { if (typeof window.showToast === 'function') return window.showToast(msg); } catch (_) {}
    try {
      var el = document.getElementById('usa-banner');
      if (!el) {
        el = document.createElement('div'); el.id = 'usa-banner';
        el.style.cssText = 'position:fixed;left:12px;right:12px;bottom:16px;z-index:99999;background:#3d2b1f;color:#fff;padding:10px 14px;border-radius:8px;font-size:13px;line-height:1.5;text-align:center;box-shadow:0 4px 16px rgba(0,0,0,.3)';
        document.body.appendChild(el);
      }
      el.textContent = msg; el.style.display = 'block';
      clearTimeout(el._t); el._t = setTimeout(function () { el.style.display = 'none'; }, 3000);
    } catch (_) {}
  }

  // ── 會話鑰存取 ──
  function stored() {
    try { var o = JSON.parse(ssGet(KEY) || 'null'); if (o && o.ssk && Number(o.exp) > now() + 60000) return o.ssk; } catch (_) {}
    return '';
  }
  function clear() { ssDel(KEY); }

  // ── 自帶 Firebase（只給沒有 Firebase 的頁面用；具名 app，不與頁面既有 app 衝突） ──
  function loadFb() {
    if (fb) return Promise.resolve(fb);
    if (fbLoading) return fbLoading;
    var base = 'https://www.gstatic.com/firebasejs/' + FB_VER + '/';
    fbLoading = Promise.all([import(base + 'firebase-app.js'), import(base + 'firebase-auth.js')]).then(function (m) {
      var app = m[0].initializeApp(FB_CFG, 'uni-shop-auth');
      var auth = m[1].getAuth(app);
      fb = { m: m[1], auth: auth };
      return (auth.authStateReady ? auth.authStateReady() : Promise.resolve()).then(function () { return fb; });
    }).catch(function (e) { fbLoading = null; throw e; });
    return fbLoading;
  }
  function ownIdToken() {
    return loadFb().then(function (f) { return f.auth.currentUser ? f.auth.currentUser.getIdToken() : ''; }).catch(function () { return ''; });
  }

  // ── 換發 ssk（同時只會有一個換發中的請求） ──
  function mint() {
    if (minting) return minting;
    minting = (async function () {
      try {
        var get = cfg.getIdToken || (cfg.own ? ownIdToken : null);
        var tok = get ? String(await get() || '') : '';
        if (!tok) return '';
        var r = await rawFetch(SHOP, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify({ action: 'shopAuthLogin', idToken: tok }) });
        var j = await r.json();
        if (j && j.ok && j.ssk) { ssSet(KEY, JSON.stringify({ ssk: String(j.ssk), exp: Number(j.exp) || (now() + 11 * 3600000) })); return String(j.ssk); }
        return '';
      } catch (_) { return ''; } finally { minting = null; }
    })();
    return minting;
  }
  async function ensure() { return stored() || await mint(); }

  // ── 判斷請求的 action ──
  function actionOf(url, init, method) {
    var a = '';
    try { a = new URL(url).searchParams.get('action') || ''; } catch (_) {}
    if (a || method === 'GET') return a;
    var b = init && init.body;
    if (b instanceof URLSearchParams) return b.get('action') || '';
    if (typeof b === 'string') {
      if (b.charAt(0) === '{') { try { var o = JSON.parse(b); return (o && o.action) ? String(o.action) : ''; } catch (_) { return ''; } }
      try { return new URLSearchParams(b).get('action') || ''; } catch (_) { return ''; }
    }
    return '';
  }
  function isAdmin(method, action) { return !!action && (ADMIN[method] || []).indexOf(action) >= 0; }

  // ── 附上 ssk 與 pg（GET＝網址參數；POST＝JSON 欄位或表單欄位） ──
  function attach(url, init, method, k) {
    var pg = cfg.pg;
    if (method === 'GET') {
      var u = new URL(url);
      if (!u.searchParams.has('ssk')) u.searchParams.set('ssk', k);
      if (pg && !u.searchParams.has('pg')) u.searchParams.set('pg', pg);
      return [u.toString(), init];
    }
    var i2 = Object.assign({}, init), b = init.body;
    if (b instanceof URLSearchParams) {
      var p = new URLSearchParams(b.toString());
      if (!p.has('ssk')) p.set('ssk', k);
      if (pg && !p.has('pg')) p.set('pg', pg);
      i2.body = p; return [url, i2];
    }
    if (typeof b === 'string' && b.charAt(0) === '{') {
      try {
        var o = JSON.parse(b);
        if (o && typeof o === 'object' && !Array.isArray(o)) {
          if (!('ssk' in o)) o.ssk = k;
          if (pg && !('pg' in o)) o.pg = pg;
          i2.body = JSON.stringify(o);
          // Apps Script 不回應 CORS 預檢：JSON 一律以 text/plain 送（伺服器端 SHA_parse_ 照樣解析 JSON）
          i2.headers = { 'Content-Type': 'text/plain;charset=utf-8' };
          return [url, i2];
        }
      } catch (_) {}
      return [url, init];
    }
    if (typeof b === 'string') {
      var f = new URLSearchParams(b);
      if (!f.has('ssk')) f.set('ssk', k);
      if (pg && !f.has('pg')) f.set('pg', pg);
      i2.body = f.toString(); return [url, i2];
    }
    return [url, init];
  }

  async function peek(r) {
    try { var t = await r.clone().text(); if (t.length > 2000 || t.indexOf('"error"') < 0) return null; return JSON.parse(t); } catch (_) { return null; }
  }

  window.fetch = async function (input, init) {
    var url = typeof input === 'string' ? input : '';
    if (!url || url.indexOf(SHOP) !== 0) return rawFetch(input, init);
    var base = init || {};
    var method = String(base.method || 'GET').toUpperCase();
    var action = actionOf(url, base, method);
    if (!isAdmin(method, action)) return rawFetch(input, init);   // 客人端／公開請求：原樣
    var k = await ensure();
    var ui = k ? attach(url, base, method, k) : [url, base];
    var r = await rawFetch(ui[0], ui[1]);
    var j = await peek(r);
    if (j && j.error === 'auth') { clear(); toast(k ? MSG_EXPIRED : MSG_NEED); }   // 不自動重送
    return r;
  };

  window.UNIShopAuth = {
    SHOP: SHOP,
    init: function (o) {
      o = o || {};
      if (o.pg && PAGES.indexOf(o.pg) >= 0) cfg.pg = o.pg;
      if (typeof o.getIdToken === 'function') cfg.getIdToken = o.getIdToken;
      if (typeof o.toast === 'function') cfg.toast = o.toast;
      if (o.own) { cfg.own = true; loadFb().then(function () { if (typeof o.onReady === 'function') o.onReady(!!(fb && fb.auth.currentUser)); }).catch(function () { if (typeof o.onReady === 'function') o.onReady(false); }); }
    },
    // 登入後立即換發一次，失敗（帳號不在允許名單等）當場提示
    ready: async function () { var k = await ensure(); if (!k) toast('🔒 店家驗證失敗，請確認登入的 Google 帳號'); return !!k; },
    hasSession: function () { return !!stored(); },
    clear: clear,
    email: function () { return (fb && fb.auth.currentUser && fb.auth.currentUser.email) || ''; },
    googleLogin: async function () {
      var f = await loadFb();
      var prov = new f.m.GoogleAuthProvider();
      await f.m.signInWithPopup(f.auth, prov);
      clear();
      return window.UNIShopAuth.ready();
    },
    googleLogout: async function () { clear(); try { var f = await loadFb(); await f.m.signOut(f.auth); } catch (_) {} },
    // 取得（必要時換發）會話鑰，不提示；回傳 ssk 或 ''
    session: function () { return ensure(); },
    // 沒有 Firebase 的頁面：在 el 內放一列「店家登入」狀態列；onChange(已登入) 於登入／登出後呼叫
    mountBar: function (el, onChange) {
      if (!el) return;
      el.style.cssText = 'display:flex;align-items:center;gap:8px;flex-wrap:wrap;padding:8px 12px;margin:0 0 12px;border:1px solid #d8c8b0;border-radius:8px;background:#fffaf2;color:#3d2b1f;font-size:13px;line-height:1.5';
      el.innerHTML = '<span data-usa="st">🔒 店家登入確認中…</span>' +
        '<button type="button" data-usa="in" style="display:none;padding:6px 12px;border:1px solid #3d2b1f;border-radius:6px;background:#3d2b1f;color:#fff;font-size:13px;cursor:pointer">店家 Google 登入</button>' +
        '<button type="button" data-usa="out" style="display:none;padding:6px 12px;border:1px solid #bbb;border-radius:6px;background:#fff;color:#555;font-size:13px;cursor:pointer">登出</button>';
      var st = el.querySelector('[data-usa="st"]'), bi = el.querySelector('[data-usa="in"]'), bo = el.querySelector('[data-usa="out"]');
      function render() {
        var mail = window.UNIShopAuth.email();
        st.textContent = mail ? ('✅ 店家已登入：' + mail) : '🔒 請先店家登入（Google）';
        bi.style.display = mail ? 'none' : ''; bo.style.display = mail ? '' : 'none';
      }
      bi.onclick = async function () {
        try { var ok = await window.UNIShopAuth.googleLogin(); render(); if (typeof onChange === 'function') onChange(ok); }
        catch (e) { toast('登入失敗：' + ((e && e.message) || '')); render(); }
      };
      bo.onclick = async function () { await window.UNIShopAuth.googleLogout(); render(); if (typeof onChange === 'function') onChange(false); };
      loadFb().then(render).catch(function () { st.textContent = '⚠️ 登入元件載入失敗，請重新整理'; });
    },
    _test: { actionOf: actionOf, isAdmin: isAdmin, attach: attach, ADMIN: ADMIN }
  };
})();
