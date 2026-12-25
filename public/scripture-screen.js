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
  // Use the bundled font where possible. If a TV substitutes a wider face,
  // reduce only the affected line. Never compress glyphs horizontally.
  function fit(text, limit, size) {
    function measure() {
      text.setAttribute('font-size',size);
      var width = text.getComputedTextLength ? text.getComputedTextLength() : 0;
      if (width > limit) text.setAttribute('font-size',size*limit/width);
    }
    measure();
    if (document.fonts && document.fonts.status === 'loading') {
      document.fonts.ready.then(function () {
        if (document.documentElement.contains(text)) measure();
      });
    }
  }
  window.musifyScripture = function(host,frame,layout,background) {
    var sub = layout === 'subtitles', light = background === 'light';
    var rows = frame.lines.slice(0,sub ? 2 : 9);
    var signature = JSON.stringify([frame.title,frame.message,rows,layout,background]);
    var old = host._previous;
    if (old && old.signature === signature) return;
    host.textContent = '';
    var ink = light ? '#111317' : '#fff';
    var root = node(host,'svg',{viewBox:'0 0 1920 1080',width:'100%',height:'100%',fill:ink,
      'font-family':'"Musify Inter", Inter, Arial, Helvetica, sans-serif','font-weight':500,
      style:'display:block;font-kerning:none;font-variant-ligatures:none'});
    if(frame.message){
      fit(node(root,'text',{x:960,y:sub?676:60,'text-anchor':'middle'},frame.title),1710,sub?49:56);
      var ref=frame.message.reference;
      fit(node(root,'text',{x:960,y:sub?735:114,'text-anchor':'middle',opacity:.9},ref),1710,39);
    }else{
    var heading = node(root,'text',{x:960,y:sub?744:92,'text-anchor':'middle'},frame.title);
    node(heading,'tspan',{dx:sub?19:26,opacity:.58},'·');
    node(heading,'tspan',{dx:sub?19:26,opacity:.78,'font-size':'0.78em','letter-spacing':4},'KJV');
    fit(heading,1690,sub?54:64);
    }
    if (!sub) node(root,'path',{d:'M100 136 H1820',stroke:ink,'stroke-width':2,opacity:.32});
    var viewport = node(root,'svg',{y:sub?760:162,width:1920,height:sub?290:898,overflow:'hidden'});
    var body = node(viewport,'g',{});
    // Preserve frames from earlier controllers until the next navigation.
    var legacy = !sub && rows.length > 6;
    var size = sub ? 84 : legacy ? (rows.length===7?84:64) : 96;
    var step = sub ? 116 : legacy ? Math.floor(850/rows.length) : 136;
    var boundaries = rows.filter(function(row,i){return i>0 && row.verse;}).length;
    var gap = sub || legacy ? 0 : Math.min(38, Math.floor(76/Math.max(1,boundaries)));
    var y = sub ? 100 : legacy ? size : 104;
    var shift = 0, positions = {};
    rows.forEach(function (row,i) {
      if (i) y += step + (row.verse ? gap : 0);
      var id = 'line:' + row.id;
      positions[id] = y;
      if (old && old.layout===layout && old.positions && old.positions[id] != null && !shift)
        shift = old.positions[id]-y;
      if (row.verse && !sub) {
        fit(node(body,'text',{x:132,y:y-22,'text-anchor':'end','font-size':legacy?34:43,
          opacity:.72,style:'font-variant-numeric:tabular-nums'},row.verse),116,legacy?34:43);
      }
      var text = node(body,'text',{x:sub?960:168,y:y,'text-anchor':sub?'middle':'start'});
      if (row.verse && sub) node(text,'tspan',{'font-size':48,opacity:.8},row.verse+'\u2002');
      var red = false;
      if(frame.message)node(text,'tspan',{},row.text);
      else String(row.text).split(/([{}])/).forEach(function (part) {
        if (part==='{') red=true;
        else if (part==='}') red=false;
        else if (part) node(text,'tspan',{fill:red?(light?'#ad101e':'#ff6469'):ink},part);
      });
      fit(text,sub?1728:1660,size);
    });
    host._previous = {signature:signature,positions:positions,layout:layout};
    if (shift && body.animate && !(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches)) {
      body.animate([{transform:'translateY('+shift+'px)'},{transform:'translateY(0)'}],
        {duration:Math.abs(shift)>220?460:340,easing:'ease-out'});
    }
  };
}());
