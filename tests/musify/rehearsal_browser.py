"""Browser side of rehearse.py. Test-only hooks are in a disposable Angular build."""
import asyncio, json, os, math
from pathlib import Path
from threading import Thread
from http.server import SimpleHTTPRequestHandler,ThreadingHTTPServer
from playwright.async_api import async_playwright, expect

if (os.getenv("FIREBASE_DATABASE_EMULATOR_HOST")!="127.0.0.1:9000" or
    os.getenv("FIREBASE_AUTH_EMULATOR_HOST")!="127.0.0.1:9099"):
    raise SystemExit('Run via rehearse.py with both loopback emulators.')
root=Path.cwd()/'dist/moha-singphony/browser'
copies=int(os.environ['MUSIFY_COPIES'])
rounds=int(os.environ['MUSIFY_ROUNDS'])
engine=os.environ['MUSIFY_ENGINE']
roles=['song-leader','musician','sound-team','pianist','pastor','deacon','interpreter','projection-team']
views=[(390,844),(1366,768),(768,1024),(360,800),(1920,1080),(412,915)]
pages={}
traffic={}
checks=[]
issues=[]
styles=[]
palette=['rgb(16, 75, 204)','rgb(0, 54, 184)','rgb(0, 38, 144)','rgb(255, 176, 46)',
         'rgb(255, 137, 22)','rgb(255, 112, 31)','rgb(197, 17, 38)']
probe="""() => {
  const now=()=>performance.timeOrigin+performance.now();
  const lab=window.lab={sent:[],received:{},shown:{},click:0};
  document.addEventListener('click',()=>{lab.click=now()},true);
  new MutationObserver(()=>{
    const el=document.querySelector('[data-lab-id]');
    if(!el || el.getClientRects().length===0)return;
    const id=el.getAttribute('data-lab-id');
    if(!id || lab.shown[id])return;
    const level=el.closest('[data-urgency]');
    const card=el.querySelector('.alert-card')||el;
    const style=getComputedStyle(card);
    const data=lab.shown[id]={dom:now(),level:level?.dataset.urgency,
      text:card.innerText, color:style.backgroundColor, radius:style.borderRadius,
      motion:getComputedStyle(level).animationName};
    requestAnimationFrame(()=>requestAnimationFrame(()=>{
      if(el.getAttribute('data-lab-id')===id && el.isConnected)data.frame=now();
    }));
  }).observe(document,{subtree:true,childList:true,attributes:true,attributeFilter:['data-lab-id']});
}"""
class Handler(SimpleHTTPRequestHandler):
    def __init__(self,*a,**kw):super().__init__(*a,directory=str(root),**kw)
    def log_message(self,*args): pass
    def do_GET(self):
        if not os.path.isfile(self.translate_path(self.path)): self.path='/index.html'
        super().do_GET()

def button(page,name):return page.get_by_role('button',name=name,exact=True).first
async def main(browser,base):
    async def newpage(name,view):
        ctx=await browser.new_context(service_workers='block',viewport=dict(width=view[0],height=view[1]),
            has_touch=view[0]<900, reduced_motion='reduce' if name=='musician-2' else 'no-preference')
        await ctx.add_init_script('('+probe+')()')
        await ctx.route('https://**',lambda route:route.abort())
        p=await ctx.new_page()
        p.set_default_timeout(18000)
        p.on('pageerror',lambda msg:issues.append(name+' script error: '+str(msg)[:180]))
        traffic[name]={'in':0,'out':0}
        def monitor(ws):
            def add(side,msg):
                traffic[name][side]+=len(msg.encode() if isinstance(msg,str) else msg)
            ws.on('framereceived',lambda msg:add('in',msg))
            ws.on('framesent',lambda msg:add('out',msg))
        p.on('websocket',monitor)
        return p
    manager=await newpage('owner',views[0])
    await manager.goto(base+'/role-selection?manage=1')
    await button(manager,'Continue with Google').click()
    await manager.locator('input[name=room]').fill('rehearsal')
    await button(manager,'Create room').click()
    await manager.locator('img[alt="Room QR code"]').wait_for()
    link=await manager.get_by_label('Room link').input_value()
    assert link.startswith(base+'/')
    await manager.context.close()
    del traffic['owner']
    leader='song-leader-1'
    async def join(role,k):
        name=f'{role}-{k+1}'
        view=views[(k+roles.index(role))%len(views)]
        p=await newpage(name,view)
        pages[name]=p
        await p.goto(link)
        await p.locator('.role-card').first.wait_for()
        if role=='song-leader':
            await p.locator('.role-card').first.click()
            await p.get_by_placeholder('Name',exact=True).fill('Leader '+str(k+1))
            if not k:await button(p,'Start leading →').click()
            else:
                await button(p,'Request shared control').click()
                await button(pages[leader],'Allow').click()
            await expect(button(p,'FASTER')).to_be_enabled(timeout=15000)
            await expect(p.locator('.repeat-command')).to_be_disabled()
        else:
            await p.goto(base+'/'+role+'?room=rehearsal')
        await p.locator('.connection-strip strong').filter(has_text='Connected').wait_for()
        if role=='musician':await p.locator('.musician-screen').wait_for()
        if role=='projection-team':await p.locator('.projection-desk').wait_for()
        if role not in ('musician','song-leader','projection-team'):
            await p.locator('.team-page, app-pastor').first.wait_for()
        print('Ready',name,view,flush=True)
    for k in range(copies):
        await join('song-leader',k)
        for start in range(1,len(roles),3):
            await asyncio.gather(*(join(role,k) for role in roles[start:start+3]))
    a=pages[leader]
    sound='sound-team-1'
    await expect(button(pages[sound],'All ready')).to_be_enabled()
    for item in traffic.values(): item.update({'in':0,'out':0})
    async def waitclear():
        await asyncio.gather(*(p.locator('[data-lab-id]').wait_for(state='detached',timeout=12500)
                               for p in pages.values()))
    async def measure(sender,control,label,targets,level=1,takeover=False):
        p=pages[sender]
        before=await p.evaluate('lab.sent.length')
        await control.click()
        await p.wait_for_function('n=>lab.sent.length>n',arg=before,timeout=4000)
        mid,at=await p.evaluate('[lab.sent.at(-1),lab.click]')
        async def one(name,client):
            expected=name.rsplit('-',1)[0] in targets
            if expected:
                try:
                    await client.wait_for_function('id=>!!window.lab.shown[id]?.frame',arg=mid,timeout=10000)
                except Exception: pass
            received,shown=await client.evaluate('id=>[lab.received[id],lab.shown[id]]',mid)
            if not expected:return
            rec={'event':label,'from':sender,'device':name,'takeover_test':takeover,
                 'received_ms':round(received-at,1) if received else None,'dom_ms':None,'frame_ms':None}
            if shown:
                rec.update(dom_ms=round(shown['dom']-at,1),level=shown['level'])
                if 'frame' in shown:rec['frame_ms']=round(shown['frame']-at,1)
                if str(level)!=shown['level']: issues.append(f'{name}: wrong level for {label}')
                if shown['radius']=='0px':issues.append(name+': square corners')
                if shown['color'] != palette[level-1]:
                    issues.append(name+': unexpected fill '+shown['color'])
                rec.update(color=shown['color'],radius=shown['radius'],motion=shown['motion'])
                if name=='musician-2' and shown['motion']!='none':issues.append('Reduced motion ignored')
                if takeover and received and shown['dom']-received>1500:issues.append(name+': takeover queued')
                styles.append((level,shown['color']))
            if not received or not rec['frame_ms']:issues.append(f'{name}: missing {label}')
            checks.append(rec)
        await asyncio.gather(*(one(n,page) for n,page in pages.items()))
        sent.append((mid,targets,label))
        print('Measured',label,flush=True)
    audience=set(roles)-{'song-leader'}
    sent=[]
    for i in range(rounds):
        await measure(leader,button(a,'FASTER'),'Faster',{'musician'})
        await measure(leader,a.locator('.repeat-command'),'Repeat Faster',{'musician'},2)
        for step in range(3,8):
            await measure(leader,a.locator('.repeat-command'),f'Faster level {step}',{'musician'},step)
        await waitclear()
        await measure(leader,button(a,'Set key to C'),'Key C',audience)
        await waitclear()
        await measure(leader,button(a,'Transpose up one semitone'),'Transpose',audience)
        await measure(leader,a.locator('.repeat-command'),'Repeat key',audience,2)
        await expect(button(a,'Set key to C#')).to_have_attribute('aria-pressed','true')
        await waitclear()
        await measure(sound,button(pages[sound],'All ready'),'All ready',set(roles)-{'sound-team'})
        await measure(leader,button(a,'BUILD'),'Build replaces All ready',{'musician'},2,takeover=True)
        await waitclear()
    for n,p in pages.items():
        shown=await p.evaluate('Object.keys(lab.shown)')
        for mid,targets,label in sent:
            if n.rsplit('-',1)[0] not in targets and mid in shown:
                issues.append(n+': unexpected alert '+label)
    if len(set(color for _,color in styles))<7:issues.append('Missing distinct cue colors')
    return len(sent)

def stats(records):
    def summarize(name):
        values=sorted(r[name] for r in records if r[name] is not None)
        if not values:return None
        return {'p50':values[math.ceil(.5*len(values))-1],'p95':values[math.ceil(.95*len(values))-1],'max':max(values)}
    return {'expected':len(records),'missed':sum(r['frame_ms'] is None for r in records),
            **{key:summarize(key) for key in ['received_ms','dom_ms','frame_ms']}}

async def start():
    http=ThreadingHTTPServer(('127.0.0.1',0),Handler)
    Thread(target=http.serve_forever,daemon=True).start()
    try:
        async with async_playwright() as pw:
            opts={}
            if os.getenv('MUSIFY_BROWSER_PATH'):opts['executable_path']=os.environ['MUSIFY_BROWSER_PATH']
            b=await getattr(pw,engine).launch(**opts)
            try:
                count=await main(b,'http://127.0.0.1:'+str(http.server_port))
            finally: await b.close()
    finally: http.shutdown()
    clear=[r for r in checks if not r['takeover_test']]
    report={'engine':engine,'sessions':copies*len(roles),'commands':count,
            'normal':stats(clear),'takeover':stats([r for r in checks if r['takeover_test']]),
            'by_role_normal':{role:stats([r for r in clear if r['device'].rsplit('-',1)[0]==role]) for role in roles},
            'issues':issues,'ws_payload_bytes':traffic,'checks':checks}
    Path('report.json').write_text(json.dumps(report,indent=2))
    print('Normal:',report['normal'],'Takeover:',report['takeover'],'Issues:',issues)
    if issues:raise SystemExit(1)
asyncio.run(start())

