// Shared by the Angular desk, HDMI window and the lightweight TV page.
(function () {
  'use strict';
  function node(parent, name, attrs, text) {
    var n = document.createElementNS('http://www.w3.org/2000/svg',name);
    for (var key in attrs) if (Object.prototype.hasOwnProperty.call(attrs,key)) n.setAttribute(key,attrs[key]);
    if (text != null) n.textContent = String(text);
    parent.appendChild(n);
    return n;
  }
  // If a TV substitutes a wider face,
  // reduce only the affected line. Never compress glyphs horizontally.
  function fit(text, limit, size, justify) {
    function measure() {
      text.removeAttribute('word-spacing');
      text.setAttribute('font-size',size);
      var width = text.getComputedTextLength ? text.getComputedTextLength() : 0;
      if (width > limit) text.setAttribute('font-size',size*limit/width);
      else if (justify && width > limit*.76) {
        var gaps = (text.textContent.match(/ /g) || []).length;
        if (gaps >= 3) text.setAttribute('word-spacing',Math.min(size*.32,(limit-width)/gaps)+'px');
      }
      return width > 0;
    }
    var measured = measure();
    if (document.fonts && document.fonts.status === 'loading') {
      document.fonts.ready.then(function () {
        if (document.documentElement.contains(text)) measure();
      });
    }
    return measured;
  }
  function box(parent, css) {
    var div = document.createElement('div');
    div.style.cssText = css;
    parent.appendChild(div);
    return div;
  }
  function place(line, y) {
    line.y = y;
    line.node.setAttribute('transform','translate(0 '+y+')');
  }
  window.musifyScripture = function(host,frame,layout,background) {
    var sub = layout === 'subtitles', light = background === 'light';
    var rows = frame.lines.slice(0,sub ? 2 : 9);
    // Early controller builds labelled the first visible line, including
    // continuations. Their Bible row IDs still encode verseIndex:lineIndex.
    if (!frame.message && rows.length && rows[0].verse && /^\d+:[1-9]\d*$/.test(rows[0].id)) {
      rows[0] = {id:rows[0].id, verse:0, text:rows[0].text};
    }
    var signature = JSON.stringify([frame.title,frame.message,rows,layout,background]);
    var old = host._previous;
    if (old && old.signature === signature) return;
    var ink = light ? '#111317' : '#fff';
    var top = sub ? 760 : 162, tall = sub ? 290 : 898;
    // Keep the page while its look is the same. Only the lines then change.
    var kept = old && old.layout === layout && old.background === background &&
      old.message === !!frame.message && old.page.parentNode === host;
    // Preserve the current on-screen position during short bursts of keypresses.
    var carry = 0;
    if (kept && old.animation && old.animation.playState === 'running') {
      var timing = old.animation.effect && old.animation.effect.getComputedTiming;
      var progress = timing ? old.animation.effect.getComputedTiming().progress : null;
      if (progress != null) carry = old.offset * (1 - progress);
    }
    var page = kept ? old.page : null, head, body;
    var look = {viewBox:'0 0 1920 1080',width:'100%',height:'100%',fill:ink,
      'font-family':'Arial,Helvetica,"Liberation Sans",sans-serif','font-weight':400,
      style:'display:block;position:absolute;top:0;left:0;font-kerning:none;font-variant-ligatures:none'};
    if (kept) { head = old.head; body = old.body; }
    else {
      host.textContent = '';
      page = box(host,'position:relative;width:100%;height:100%;overflow:hidden');
      head = node(page,'svg',look);
      var viewport = box(page,'position:absolute;left:0;width:100%;overflow:hidden;top:'+
        top/10.8+'%;height:'+tall/10.8+'%');
      // The lines sit on a layer of their own, so the browser can slide them
      // without drawing the letters again on every frame.
      look.viewBox = '0 0 1920 '+tall;
      look.style += ';overflow:visible;will-change:transform';
      body = node(viewport,'svg',look);
    }
    var heading = String(frame.title || '');
    if (frame.message) heading = frame.message.id + '  ·  ' + heading;
    if (!kept || old.heading !== heading) {
      head.textContent = '';
      if (sub) {
        fit(node(head,'text',{x:960,y:730,'text-anchor':'middle'},heading + (frame.message ? '' : ' · KJV')),1730,54);
      } else {
        fit(node(head,'text',{x:88,y:91,'letter-spacing':2},heading.toUpperCase()),frame.message?1744:1530,61);
        if (!frame.message) node(head,'text',{x:1832,y:89,'text-anchor':'end','font-size':43,'letter-spacing':4,opacity:.8},'KJV');
        node(head,'path',{d:'M88 130 H1832',stroke:ink,'stroke-width':2,opacity:.45});
      }
    }
    // Preserve frames from earlier controllers until the next navigation.
    var legacy = !sub && rows.length > 6;
    var size = sub ? 84 : legacy ? (rows.length===7?84:64) : 99;
    var step = sub ? 116 : legacy ? Math.floor(850/rows.length) : 132;
    // A fixed gap: lines never move against each other as verses or paragraphs
    // come and go. 22 still fits six paragraphs that start on one screen.
    var gap = sub || legacy ? 0 : frame.message ? 22 : 15;
    var y = sub ? 100 : legacy ? size : 104;
    var before = kept ? old.lines : {}, lines = {}, shift = null;
    rows.forEach(function (row,i) {
      if (i) y += step + (row.verse ? gap : 0);
      var id = 'line:' + row.id;
      var justify = !sub && i+1<rows.length && !rows[i+1].verse;
      var key = JSON.stringify([row.verse,row.text,size,justify]);
      var was = before[id];
      if (was && shift === null) shift = was.y - y;
      // A line that is still on screen moves. It isn't built or measured again.
      if (was && was.key === key && was.measured) {
        delete before[id];
        lines[id] = was;
        place(was,y);
        return;
      }
      if (was) { body.removeChild(was.node); delete before[id]; }
      var group = node(body,'g',{}), x = 88, measured = true;
      if (row.verse && !sub) {
        // Opening lines are indented. Continuation lines return to the margin.
        x = String(row.verse).length >= 4 ? 362 : 292;
        measured = fit(node(group,'text',{x:x-42,y:0,'text-anchor':'end',
          'font-weight':500,style:'font-variant-numeric:tabular-nums'},row.verse),x-144,legacy?45:78);
      }
      var text = node(group,'text',{x:sub?960:x,y:0,'text-anchor':sub?'middle':'start'});
      if (row.verse && sub) node(text,'tspan',{'font-size':48,opacity:.8},row.verse+'\u2002');
      var red = false;
      if(frame.message)node(text,'tspan',{},row.text);
      else String(row.text).split(/([{}])/).forEach(function (part) {
        if (part==='{') red=true;
        else if (part==='}') red=false;
        else if (part) node(text,'tspan',{fill:red?(light?'#ad101e':'#ff6469'):ink},part);
      });
      measured = fit(text,sub?1728:1832-x,size,justify) && measured;
      place(lines[id] = {node:group,key:key,measured:measured},y);
    });
    var offset = (shift || 0) + carry;
    // For fast jumps, catch up to the latest frame instead of queuing animations.
    var smooth = shift !== null && Math.abs(offset) >= 1 && Math.abs(offset) <= 900 && !!body.animate &&
      !(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
    // Lines that left the page slide off with the rest.
    Object.keys(before).forEach(function (id) {
      var gone = before[id], at = gone.y - (shift || 0);
      if (smooth && at + offset > -step && at + offset < tall + step) place(lines[id] = gone,at);
      else body.removeChild(gone.node);
    });
    var current = host._previous = {signature:signature, layout:layout, background:background,
      message:!!frame.message, page:page, head:head, body:body, heading:heading, lines:lines, offset:offset};
    if (kept && old.animation) { old.animation.onfinish = null; old.animation.cancel(); }
    function tidy() {
      Object.keys(lines).forEach(function (id) {
        if (rows.some(function (row) { return 'line:' + row.id === id; })) return;
        if (lines[id].node.parentNode === body) body.removeChild(lines[id].node);
        delete lines[id];
      });
    }
    if (!smooth) return;
    current.animation = body.animate([
      {transform:'translateY('+offset/tall*100+'%)'},
      {transform:'translateY(0%)'}
    ], {duration: Math.min(740, 410 + Math.abs(offset)*0.53),
        easing:'cubic-bezier(0.22,0.61,0.36,1)'});
    current.animation.onfinish = tidy;
  };
}());
