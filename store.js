/* 규집수집 — 구글 시트 저장소 연결
   앱 코드가 쓰는 claude.use('db'|'user') 모양을 그대로 흉내 내서,
   읽기·쓰기를 Apps Script(구글 시트)로 보냅니다. */
(function () {
  var API = window.GJ_API;
  var LS = { key: 'gj-key', dev: 'gj-dev', cache: 'gj-cache' };
  var ls = {
    get: function (k) { try { return localStorage.getItem(k); } catch (e) { return null; } },
    set: function (k, v) { try { localStorage.setItem(k, v); } catch (e) {} },
    del: function (k) { try { localStorage.removeItem(k); } catch (e) {} }
  };
  var KEY = ls.get(LS.key);
  // 사람별 전용 주소: ?t=토큰&u=a|b
  try {
    var qp = new URLSearchParams(location.search);
    var qt = qp.get('t'), qu = qp.get('u');
    if (qt) { KEY = qt; ls.set(LS.key, qt); }
    if (qu === 'a' || qu === 'b') { ls.set('home-me', qu); window.GJ_WHO = qu; }
  } catch (e) {}
  var dev = ls.get(LS.dev);
  if (!dev) { dev = 'd' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8); ls.set(LS.dev, dev); }

  var cache = null;          // {coll:{id:doc}}
  var pend = {};             // "coll/id" -> doc | null (내가 방금 쓴 것, 확인 전)
  var colSubs = {}, docSubs = {};
  var fresh = false;

  function call(body) {
    body.key = KEY;
    return fetch(API, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify(body) })
      .then(function (r) { return r.json(); })
      .then(function (j) {
        if (!j.ok) {
          if (j.error === 'wrong_key') { ls.del(LS.key); KEY = null; showGate('비밀번호가 바뀌었어요. 다시 넣어 주세요.'); }
          throw { code: j.error === 'wrong_key' ? 'invalid_argument' : 'unavailable', message: j.error };
        }
        return j;
      }, function (e) { throw { code: 'unavailable', message: String(e) }; });
  }

  function view(coll) {
    var base = (cache && cache[coll]) || {};
    var out = {};
    Object.keys(base).forEach(function (id) { out[id] = base[id]; });
    Object.keys(pend).forEach(function (p) {
      var i = p.indexOf('/'); if (p.slice(0, i) !== coll) return;
      var id = p.slice(i + 1);
      if (pend[p] === null) delete out[id]; else out[id] = pend[p];
    });
    return out;
  }
  function docSnap(id, d) { return { id: id, exists: !!d, data: function () { return d || undefined; }, metadata: { fromCache: !fresh, hasPendingWrites: false } }; }
  function emitColl(coll) {
    var subs = colSubs[coll]; if (!subs || !subs.length || !cache) return;
    var v = view(coll);
    var docs = Object.keys(v).sort().map(function (id) { return docSnap(id, v[id]); });
    var snap = { docs: docs, size: docs.length, empty: !docs.length, docChanges: function () { return []; }, metadata: { fromCache: !fresh, hasPendingWrites: false } };
    subs.slice().forEach(function (s) { try { s(snap); } catch (e) { console.error(e); } });
  }
  function emitDoc(path) {
    var subs = docSubs[path]; if (!subs || !subs.length || !cache) return;
    var i = path.indexOf('/'); var v = view(path.slice(0, i));
    var snap = docSnap(path.slice(i + 1), v[path.slice(i + 1)]);
    subs.slice().forEach(function (s) { try { s(snap); } catch (e) { console.error(e); } });
  }
  function emitAll() {
    Object.keys(colSubs).forEach(emitColl);
    Object.keys(docSubs).forEach(emitDoc);
  }

  var loading = null;
  function refresh() {
    if (!KEY) return Promise.resolve();
    if (loading) return loading;
    loading = call({ op: 'all' }).then(function (j) {
      cache = j.data || {}; fresh = true;
      ls.set(LS.cache, JSON.stringify(cache));
      emitAll();
    }, function () {}).then(function () { loading = null; });
    return loading;
  }

  var queues = {};
  function write(coll, id, data) {
    var p = coll + '/' + id;
    pend[p] = data;
    emitColl(coll); emitDoc(p);
    queues[p] = (queues[p] || Promise.resolve()).then(function () {
      return call(data === null ? { op: 'del', coll: coll, id: id } : { op: 'set', coll: coll, id: id, data: data });
    }).then(function () {
      if (!cache) cache = {};
      cache[coll] = cache[coll] || {};
      if (pend[p] === data) {
        if (data === null) delete cache[coll][id]; else cache[coll][id] = data;
        delete pend[p];
      }
    }, function (e) { delete pend[p]; emitColl(coll); emitDoc(p); throw e; });
    return queues[p];
  }

  function docRef(coll, id) {
    var path = coll + '/' + id;
    return {
      id: id, path: path,
      get: function () { return refresh().then(function () { return docSnap(id, view(coll)[id]); }); },
      set: function (d) { return write(coll, id, JSON.parse(JSON.stringify(d))); },
      update: function (d) { var cur = view(coll)[id]; return write(coll, id, Object.assign({}, cur || {}, JSON.parse(JSON.stringify(d)))); },
      delete: function () { return write(coll, id, null); },
      onSnapshot: function (next) {
        (docSubs[path] = docSubs[path] || []).push(next);
        if (cache) setTimeout(function () { emitDoc(path); }, 0);
        return function () { docSubs[path] = (docSubs[path] || []).filter(function (x) { return x !== next; }); };
      }
    };
  }
  var db = {
    collection: function (coll) {
      return {
        path: coll,
        doc: function (id) { return docRef(coll, id || ('x' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7))); },
        onSnapshot: function (next) {
          (colSubs[coll] = colSubs[coll] || []).push(next);
          if (cache) setTimeout(function () { emitColl(coll); }, 0);
          return function () { colSubs[coll] = (colSubs[coll] || []).filter(function (x) { return x !== next; }); };
        }
      };
    },
    doc: function (path) { var i = path.indexOf('/'); return docRef(path.slice(0, i), path.slice(i + 1)); }
  };
  var user = { id: function () { return Promise.resolve(dev); }, can: function () { return Promise.resolve(null); }, isOwner: function () { return Promise.resolve(false); }, canEdit: function () { return Promise.resolve(false); } };

  // 가족 비밀번호 화면
  var ready, setReady; ready = new Promise(function (r) { setReady = r; });
  function showGate(msg) {
    var g = document.getElementById('gj-gate');
    if (!g) {
      g = document.createElement('div'); g.id = 'gj-gate';
      g.style.cssText = 'position:fixed;inset:0;z-index:100;background:#F3F0EA;display:grid;place-items:center;padding:24px;font-family:inherit;color:#1c1c1c';
      g.innerHTML = '<form style="width:100%;max-width:340px;display:grid;gap:14px;text-align:center"><img src="icon-192.png" alt="" width="96" height="96" style="justify-self:center;border-radius:22px"><h1 style="margin:0;font-size:28px">규집수집</h1><p id="gj-msg" style="margin:0;color:#555">가족 비밀번호를 넣어 주세요.<br><small>처음이라면 앞으로 쓸 비밀번호(4자 이상)를 정해서 넣으면 그게 가족 비밀번호가 돼요.</small></p><input id="gj-pw" type="password" autocomplete="current-password" style="font:inherit;font-size:18px;min-height:52px;padding:8px 14px;border:1px solid #cfcac0;border-radius:12px;text-align:center" required><button style="font:inherit;font-size:17px;font-weight:700;min-height:52px;border:0;border-radius:12px;background:#1c1c1c;color:#fff">들어가기</button></form>';
      document.body.appendChild(g);
      g.querySelector('form').addEventListener('submit', function (e) {
        e.preventDefault();
        var v = g.querySelector('#gj-pw').value.trim(); if (!v) return;
        var btn = g.querySelector('button'); btn.disabled = true; btn.textContent = '확인 중…';
        KEY = v;
        call({ op: 'ping' }).then(function () {
          ls.set(LS.key, v); g.remove(); refresh().then(function () { setReady(); });
        }, function (err) {
          KEY = null; btn.disabled = false; btn.textContent = '들어가기';
          g.querySelector('#gj-msg').textContent = err && err.message === 'wrong_key' ? '비밀번호가 맞지 않아요.' : '연결이 안 돼요. 인터넷을 확인해 주세요.';
        });
      });
    }
    if (msg) g.querySelector('#gj-msg').textContent = msg;
  }

  // 빠른 첫 화면: 지난번에 본 내용 먼저
  try { var c = ls.get(LS.cache); if (c && KEY) cache = JSON.parse(c); } catch (e) {}
  function start() {
    if (KEY) { setReady(); refresh(); } else showGate();
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start); else start();
  setInterval(function () { if (document.visibilityState === 'visible' && Object.keys(pend).length === 0) refresh(); }, 20000);
  document.addEventListener('visibilitychange', function () { if (document.visibilityState === 'visible') refresh(); });
  window.addEventListener('focus', function () { refresh(); });

  window.GJ_CALL = function (body) { return call(body); };
  window.claude = {
    use: function (name) {
      if (name === 'db') return ready.then(function () { return db; });
      if (name === 'user') return Promise.resolve(user);
      return Promise.resolve(null);
    }
  };
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(function () {});
})();
