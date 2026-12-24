"""Run Musify's actual Angular screens against disposable local Auth + RTDB emulators."""
from pathlib import Path
from tempfile import TemporaryDirectory
import os, json, shutil, subprocess, sys, argparse

BASE = Path(__file__).resolve().parents[2]
def edit(folder, name, pairs):
    path = folder / 'src/app' / name
    text = path.read_text()
    for before, after in pairs:
        if text.count(before) != 1:
            raise RuntimeError(f"Check lab instrumentation against {name}: {before}")
        text = text.replace(before, after)
    path.write_text(text)

def build(folder):
    for name in ['angular.json','tsconfig.app.json','tsconfig.json','package.json','ngsw-config.json']:
        shutil.copy(BASE/name,folder/name)
    for sub in ['src','public']:
        shutil.copytree(BASE/sub, folder/sub)
    (folder/'scripts').mkdir()
    for name in ['spark-rules.mjs','display-validation.json']:
        shutil.copy(BASE/'scripts'/name,folder/'scripts'/name)
    # The temp copy lives under this project to resolve npm packages.
    if os.name == 'nt':
        subprocess.run(['cmd','/c','mklink','/J',str(folder/'node_modules'),str(BASE/'node_modules')],check=True)
    else:
        (folder/'node_modules').symlink_to((BASE/'node_modules').resolve(),target_is_directory=True)
    (folder/'public/config.json').write_text(json.dumps({"realtime":{
        "projectId":"demo-musify","apiKey":"demo-key","appId":"demo",
        "authDomain":"demo-musify.firebaseapp.com",
        "firebaseDatabaseUrl":"https://demo-musify-default-rtdb.firebaseio.com"}}))
    (folder/'firebase.json').write_text(json.dumps({
        "database":{"rules":"database.spark.rules.json"},
        "emulators":{"database":{"host":"127.0.0.1","port":9000},
        "auth":{"host":"127.0.0.1","port":9099},"ui":{"enabled":False}}}))
    edit(folder,'access/room-access.service.ts',[
        ("this.admin = getAuth(manager);", """this.admin = getAuth(manager);
        connectAuthEmulator(this.admin,'http://127.0.0.1:9099',{disableWarnings:true});
        connectDatabaseEmulator(getDatabase(manager),'127.0.0.1',9000);"""),
        ("this.auth = getAuth(app);","""this.auth = getAuth(app);
        connectAuthEmulator(this.auth,'http://127.0.0.1:9099',{disableWarnings:true});
        connectDatabaseEmulator(db,'127.0.0.1',9000);"""),
        ("await signInWithPopup(this.admin, provider);","""await signInWithCredential(this.admin,
        GoogleAuthProvider.credential(JSON.stringify({
          sub:'manager',email:'manager@example.com',email_verified:true
        })));"""),
        ("import { Injectable,", """import {connectAuthEmulator,signInWithCredential} from 'firebase/auth';
import {connectDatabaseEmulator} from 'firebase/database';
import { Injectable,""")])
    edit(folder,'services/message.service.ts',[
        ('this.rememberMessage(completeMessage);',"""(window as any).lab.sent.push(completeMessage.id);
    this.rememberMessage(completeMessage);"""),
        ('this.rememberMessage(receivedMessage);',"""(window as any).lab.received[receivedMessage.id] = performance.timeOrigin + performance.now();
    this.rememberMessage(receivedMessage);""")])
    edit(folder,'app.component.html',[('class="service-alert"', 'class="service-alert" [attr.data-lab-id]="alert.id"')])
    edit(folder,'pages/musicians/musicians.component.html',[
        ('class="instruction"', 'class="instruction" [attr.data-lab-id]="inbox.active()?.id"')])
    subprocess.run(['node','scripts/spark-rules.mjs','demoOwner1234567890'],cwd=folder,check=True)
    subprocess.run(['node','node_modules/@angular/cli/bin/ng.js','build','--configuration','production'],
                   cwd=folder,check=True,env=dict(os.environ,NG_CLI_ANALYTICS='false'))

def run():
    parser=argparse.ArgumentParser()
    parser.add_argument('--copies',type=int,default=1,choices=range(1,7))
    parser.add_argument('--rounds',type=int,default=1,choices=range(1,21))
    parser.add_argument('--report',default='musify-rehearsal.json')
    parser.add_argument('--browser',choices=['chromium','firefox','webkit'],default='chromium')
    args=parser.parse_args()
    dest=Path(args.report).resolve()
    if dest.exists(): raise SystemExit('Report already exists; use --report with a different name.')
    with TemporaryDirectory(dir=BASE/'tests',prefix='musify-lab-') as tmp:
        folder=Path(tmp)
        build(folder)
        shutil.copy(Path(__file__).with_name('rehearsal_browser.py'),folder/'rehearsal_browser.py')
        env=dict(os.environ, MUSIFY_COPIES=str(args.copies),MUSIFY_ROUNDS=str(args.rounds),
                 MUSIFY_ENGINE=args.browser)
        res=subprocess.run(['node','node_modules/firebase-tools/lib/bin/firebase.js',
          'emulators:exec','--only','auth,database','--project','demo-musify',
          'python rehearsal_browser.py'],cwd=folder,env=env)
        if (folder/'report.json').exists():
            with dest.open('x') as f: f.write((folder/'report.json').read_text())
            print('Report:',dest)
        raise SystemExit(res.returncode)
if __name__=='__main__': run()

