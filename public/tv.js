// No framework, promises, build step or external fonts. Keep ES5 syntax.
(function () {
  'use strict';
  function el(id) { return document.getElementById(id); }
  function put(id, value) { el(id).textContent = value || ''; }
  function show(id, yes) { el(id).style.display = yes ? 'block' : 'none'; }
  function note(s) { put('note', s); }
  function on(id, fn) { el(id).onclick = fn; }
  function roomValue() { return el('room').value.replace(/^\s+|\s+$/g, ''); }
  function check() {
    if (/^[A-Za-z0-9_-]{1,80}$/.test(roomValue())) return true;
    note('Enter the room name, for example moha-kikuyu.'); el('room').focus(); return false;
  }
  var cfg, user, room, epoch, grant, pairing, renewal, countdown, flash, view = {};
  var enabled = false, busy = false, sequence = 0, streams = [], timers = [], storage = 'musify.tv.v1';
  var clock = 0, failures = {}, lastSeen = {}, currentCue, level = 0;
  function now() { return new Date().getTime(); }
  function later(fn, ms) {
    var seq = sequence, timer = setTimeout(function () {
      var i = timers.indexOf(timer);
      if (i >= 0) timers.splice(i, 1);
      if (seq === sequence) fn();
    }, ms);
    timers.push(timer); return timer;
  }
  function remember(value) {
    try {
      if (value === null) localStorage.removeItem(storage);
      else if (value) localStorage.setItem(storage, JSON.stringify(value));
      else return JSON.parse(localStorage.getItem(storage) || 'null');
    } catch (e) { return null; }
    return value;
  }
  function stop() {
    sequence++;
    while (streams.length) streams.pop()();
    while (timers.length) clearTimeout(timers.pop());
    clearInterval(countdown); clearTimeout(flash); clearTimeout(renewal);
    busy = false; enabled = false; failures = {}; lastSeen = {}; currentCue = null; level = 0;
    el('stage').className = ''; el('room').disabled = false; el('code').value = '';
    view = {}; show('stage', false); show('home', true); show('pin', false); show('cancel', false);
    show('forget', !!remember()); put('pin',''); show('network',false);
  }
  function choose(band, message) {
    stop();
    show('choices', !band); show('access', band);
    put('heading', band ? 'Musicians' : 'Choose a display');
    note(message || '');
  }
  function fail(reason) { choose(true, reason); }
  function request(method, url, body, done, type) {
    var seq = sequence, req = new XMLHttpRequest(), finished = false;
    function end(status) {
      if (finished || seq !== sequence) return;
      finished = true; var data = null;
      try { if (req.responseText) data = JSON.parse(req.responseText); } catch (e) { status = 0; }
      if (status >= 200 && status < 300 && url.indexOf(cfg && cfg.firebaseDatabaseUrl || 'no-db') === 0) {
        var server = Date.parse(req.getResponseHeader('Date') || '');
        if (isFinite(server)) clock = server + 500 - now();
      }
      done(status, data);
    }
    try {
      req.open(method,url,true);
      req.timeout = 12000;
      if (body) req.setRequestHeader('Content-Type', type || 'application/json');
      req.onreadystatechange = function () { if (req.readyState === 4) end(req.status); };
      req.onerror = req.ontimeout = function () { end(0); };
      req.send(body ? (type ? body : JSON.stringify(body)) : null);
    } catch (e) { end(0); }
  }
  function endpoint(path) {
    return cfg.firebaseDatabaseUrl.replace(/\/$/, '') + '/' + path + '.json?auth=' + encodeURIComponent(user.token);
  }
  function db(method, path, value, done) {
    request(method,endpoint(path),value,done);
  }
  function authenticate(saved, next) {
    var refresh = saved && saved.refresh;
    var url = refresh ? 'https://securetoken.googleapis.com/v1/token' :
      'https://identitytoolkit.googleapis.com/v1/accounts:signUp';
    var data = refresh ? 'grant_type=refresh_token&refresh_token=' + encodeURIComponent(refresh) : {returnSecureToken:true};
    request('POST', url + '?key=' + encodeURIComponent(cfg.apiKey), data, function (status, result) {
      if (status !== 200 || !result || !(result.idToken || result.id_token)) {
        if (refresh && status === 400) { remember(null); user = null; }
        fail(status ? 'Sign-in failed. Try joining again.' : 'Unable to reach Firebase sign-in. Check the connection.'); return;
      }
      user = {uid:result.localId || result.user_id, token:result.idToken || result.id_token,
        refresh:result.refreshToken || result.refresh_token, until:now()+3000000};
      if (!/^[a-zA-Z0-9_-]{1,128}$/.test(user.uid) || !user.refresh) { fail('Sign-in unavailable.'); return; }
      next();
    }, refresh ? 'application/x-www-form-urlencoded' : '');
  }
  function join(pair) {
    if (busy || !check()) return;
    if (location.protocol !== 'https:' && !/^(localhost|127\.0\.0\.1)$/.test(location.hostname)) {
      note('Open Musify using HTTPS to join the musicians display.'); return;
    }
    var proof = el('code').value.toUpperCase().replace(/[\s-]/g,'');
    if (proof && !/^[A-HJ-NP-Z2-9]{12}$/.test(proof) && !pair) { note('Check the 12-character access code.'); return; }
    var saved = remember();
    room = roomValue(); busy = true; el('room').disabled = true; el('code').value = '';
    note('Connecting…'); show('cancel',true); show('access',false);
    function lookup() {
      grant = 'musifySpark/devices/' + room + '/' + user.uid;
      db('GET','musifySpark/registry/' + room + '/epoch', null, function (status, value) {
        if (status !== 200 || !value) { fail(status ? 'Check the room name.' : 'Unable to contact the room.'); return; }
        epoch = value;
        db('GET',grant + '/epoch',null,function (code, previous) {
          if (code !== 200) { fail('Unable to check access to the room.'); return; }
          if (epoch === previous) { start(); return; }
          if (pair) { pairDevice(); return; }
          if (!proof) { fail('Enter the room code or pair with an authorised phone.'); return; }
          db('PUT',grant,{epoch:epoch, label:'Musify TV', at:{'.sv':'timestamp'},via:'code',proof:proof},
            function (ok) {
              proof = '';
              if (ok === 200) start();
              else fail('Check your access code or ask if the room is paused.');
            });
        });
      });
    }
    request('GET','/config.json?ngsw-bypass=1',null,function (status, data) {
      cfg = data && data.realtime;
      if (!cfg || !cfg.apiKey || !/^https:\/\/[\w.-]+\/?$/.test(cfg.firebaseDatabaseUrl)) {
        fail('Musify could not load the room settings.'); return;
      }
      if (user && now() < user.until) lookup(); else authenticate(user || saved,lookup);
    });
  }
  function pairDevice() {
    var random = window.crypto || window.msCrypto;
    if (!random || !random.getRandomValues || !window.Uint32Array) {
      fail('Use the room access code on this browser.'); return;
    }
    var pin = ('000000' + (random.getRandomValues(new Uint32Array(1))[0] % 1000000)).slice(-6);
    var patch = {}, at = {'.sv':'timestamp'};
    patch['tickets/' + user.uid] = {at:at,room:room,code:pin};
    patch['pairs/' + room + '/' + pin] = {at:at,uid:user.uid,label:'Musify TV',epoch:epoch};
    db('PATCH','musifySpark',patch,function(status) {
      if (status !== 200) { fail('Pairing unavailable. Wait five seconds or use the access code.'); return; }
      pairing = now() + 120000; put('pin',pin); show('pin',true);
      note('Approve this number from a device in the room within two minutes.');
      function poll() {
        if (now() >= pairing) { fail('Pairing expired. Try again.'); return; }
        db('GET',grant + '/epoch',null,function (status, val) {
          if (status === 200 && val === epoch) start(); else later(poll,2000);
        });
      }
      poll();
    });
  }
  function connection(name, failed) {
    failures[name] = failed;
    var offline = failures.state || failures.cue;
    put('network',offline ? 'Reconnecting…' : ''); show('network',offline);
  }
  function denied() { fail('Room access ended. Rejoin or check whether the room is paused.'); }
  function watch(path, name, apply) {
    var source, timer, response = 0, dead = false, delay = 1500, initial = true, seen = '';
    var url = endpoint('musifyV2/rooms/' + room + '/' + path);
    function closeStream() {
      clearTimeout(timer);
      if (source) { source.close(); source = null; }
    }
    streams.push(function () { dead = true; closeStream(); });
    function receive(value) {
      if (dead) return;
      connection(name,false);
      var key = JSON.stringify(value);
      if (seen !== key) { seen = key; apply(value || {},initial); }
      initial = false;
    }
    function poll() {
      if (dead) return;
      closeStream();
      request('GET',url + '&t=' + now(),null,function (status,value) {
        if (dead) return;
        if (status === 401 || status === 403) { denied(); return; }
        if (status === 200) {
          receive(value); delay = 1500; response++;
        } else { connection(name,true); delay = Math.min(15000,delay*2); }
        timer = setTimeout(response && response % 60 === 0 && window.EventSource ? stream : poll, delay);
      });
    }
    function stream() {
      if (dead) return;
      closeStream();
      if (!window.EventSource) { poll(); return; }
      var feed;
      try { feed = new EventSource(url); } catch (e) { poll(); return; }
      source = feed;
      function fallback() { if (feed === source) poll(); }
      timer = setTimeout(fallback,8500);
      function event(e) {
        if (source !== feed) return;
        var packet;
        try { packet = JSON.parse(e.data); } catch (e) { fallback(); return; }
        clearTimeout(timer);
        // Re-read this small, protected node on partial writes.
        if (packet.path !== '/' || e.type !== 'put') { fallback(); return; }
        receive(packet.data);
      }
      feed.addEventListener('put',event);
      feed.addEventListener('patch',event);
      feed.addEventListener('cancel',function () { if (source === feed) denied(); });
      feed.addEventListener('auth_revoked',function () { if (source === feed) denied(); });
      feed.onerror = fallback;
    }
    stream();
  }
  function start() {
    stop();
    if (el('remember').checked) remember({refresh:user.refresh,room:room});
    else remember(null);
    enabled = true;
    show('home',false); show('stage',true);
    put('title','Connecting…'); put('section','Musicians');
    show('keyBox',false); show('nextBox',false); show('cue',false);
    put('notes',''); put('direction',''); put('part','');
    watch('live/bandDisplay','state',function (data,initial) {
      view = data; render();
      var list = data.cues || [];
      for (var i=0; i<list.length; i++) cue(list[i],initial);
    });
    watch('bandCue','cue',cue);
    countdown = setInterval(function () { if (view.endingAt) instruction(); },1000);
    renewal = setTimeout(function () {
      stop(); show('choices',false); show('access',false); busy = true; note('Refreshing connection…');
      authenticate(user, start);
    }, Math.max(5000,user.until-now()));
  }
  function fit(box, text, limit) {
    var node = el(text), parent = el(box), size = Math.max(12, Math.floor(limit));
    node.style.fontSize = size + 'px';
    for (var i=0;i<35 && size>12;i++) {
      if (node.scrollWidth <= parent.clientWidth && node.scrollHeight <= parent.clientHeight) break;
      size = Math.floor(size*.9); node.style.fontSize = size + 'px';
    }
  }
  function render() {
    var h = document.documentElement.clientHeight, w = document.documentElement.clientWidth;
    var size = Math.min(h,w), key = view.key || '';
    put('section',view.prayer ? 'Prayer' : view.section || 'Musicians');
    el('keyBox').style.display = key ? 'table' : 'none';
    el('details').style.width = key ? '70%' : '100%';
    put('key',key);
    if (key) el('key').style.fontSize = Math.floor(Math.min(h*.35,w*.255 / Math.max(.7,key.length*.72))) + 'px';
    put('title',view.title || (view.ended ? 'Service ended' : view.prayer ? 'Prayer' : key ? '' : 'Ready'));
    put('part',view.position); put('notes',view.notes); put('direction',view.prayer ? '' : view.direction);
    var info = el('details').firstElementChild, font = size*.047;
    info.style.fontSize = font+'px';
    for (var i=0;i<30 && font>12 && (el('details').offsetHeight > el('body').clientHeight*(h >= w ? .61 : 1) || el('details').offsetWidth > w*(key && w > h ? .69 : 1));i++) {
      font = Math.floor(font*.9); info.style.fontSize = font + 'px';
    }
    put('nextBox',(view.prayer ? 'After prayer' : 'Up next') + '  ·  ' + (view.next || '') + (view.nextKey ? '   ·   ' + view.nextKey : ''));
    show('nextBox',!!view.next); if (view.next) fit('nextBox','nextBox',size*.047);
    instruction();
  }
  function instruction() {
    var seconds = Math.max(0,Math.ceil((view.endingAt - now() - clock)/1000));
    var msg = currentCue ? currentCue.text : view.endingAt ? 'Play groove at your discretion until done · ' + seconds + 's' :
      view.prayer ? view.direction || 'Play softly during prayer' : '';
    put('cue',msg); show('cue',!!msg);
    if (msg) fit('cue','cue',document.documentElement.clientHeight*.075);
  }
  function cue(m,initial) {
    if (!m || !m.id || !m.text || !m.at || lastSeen[m.id]) return;
    lastSeen[m.id] = now();
    for (var id in lastSeen) if (lastSeen[id]<now()-60000) delete lastSeen[id];
    var age = Math.max(0,now()+clock-m.at);
    if (initial || age >= 4000) return;
    var overrides = currentCue && currentCue.sender === 'SONG_LEADER' && m.sender === currentCue.sender &&
      /^(KEY_CHANGE|MUSICAL_INSTRUCTION|TEMPO_CHANGE)$/.test(m.type);
    if (currentCue && !overrides && currentCue.priority > m.priority) return;
    currentCue = m; level = Math.min(level+1,7);
    el('stage').className = level<4?'flash':level<7?'warm':'hot';
    el('cue').className = 'signal';
    el('cue').style.backgroundColor=['','#1769bd','#0052be','#3833c7','#bc5200','#b63b00','#bd2600','#bb0715'][level];
    instruction(); clearTimeout(flash);
    flash = setTimeout(function () {
      currentCue = null; level = 0; el('stage').className = ''; el('cue').className = '';
      el('cue').style.backgroundColor = ''; instruction();
    },4000-age);
  }
  function fullscreen() {
    var root = document.documentElement, fn = root.requestFullscreen || root.webkitRequestFullscreen || root.webkitRequestFullScreen || root.mozRequestFullScreen || root.msRequestFullscreen;
    function unavailable() { put('full','Use TV menu'); }
    try {
      if (!fn) { unavailable(); return; }
      var result = fn.call(root); if (result && result['catch']) result['catch'](unavailable);
    } catch (e) { unavailable(); }
  }
  if (!window.XMLHttpRequest || !window.JSON || !window.addEventListener || !Array.prototype.indexOf) {
    note('This browser cannot receive live updates. Use a newer browser or connect a device via HDMI.'); return;
  }
  on('lyrics',function () { if (check()) location.href = '/display.html?room=' + encodeURIComponent(roomValue()); });
  on('band',function () { choose(true); el(roomValue() ? 'code' : 'room').focus(); });
  on('pair',function () { join(true); });
  on('cancel',function () { choose(true); });
  on('back',function () { choose(false); });
  on('leave',function () { if (!el('remember').checked) user = null; choose(false); });
  on('forget',function () { remember(null); user = null; el('remember').checked = false; choose(false,'Saved sign-in removed from this browser.'); });
  on('full',fullscreen);
  el('form').onsubmit = function (e) {
    e.preventDefault(); if (el('access').style.display === 'block') join(false); else el('lyrics').focus();
  };
  window.addEventListener('resize',function () { if (enabled) render(); });
  document.addEventListener('keydown',function (e) {
    if (enabled && e.target.tagName !== 'BUTTON' && (e.keyCode === 13 || e.key === 'OK')) fullscreen();
  });
  var saved = remember(), match = /[?&]room=([A-Za-z0-9_-]{1,80})(?:&|$)/.exec(location.search);
  el('room').value = match ? match[1] : saved && saved.room || '';
  el('remember').checked = !!saved;
  choose(/[?&]band=1/.test(location.search));
}());
