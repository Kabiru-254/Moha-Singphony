import '@angular/compiler';
import assert from 'node:assert/strict';
import { mock } from 'node:test';
import { Subject } from 'rxjs';
import { CueInboxService } from '../../src/app/services/cue-inbox.service';
import { MessageService, MessageType as T, RecipientRole as R } from '../../src/app/services/message.service';
import { checkLyrics } from '../../src/app/catalogue/lyric-check';
import { readSourceSong } from '../../src/app/catalogue/catalogue-model';

mock.timers.enable({apis:['Date','setTimeout'],now:1700000000000});
const bus = new MessageService();
const make = (url:string) => new CueInboxService({url, events:new Subject()} as any, bus);
const band = make('/musician');
const leader = make('/song-leader');
const send = (type:T, text:string, sender=R.SONG_LEADER) =>
  bus.sendMessage({type, content:{text}, sender, recipients:[R.ALL]});
try {
  send(T.GENERAL_COMMUNICATION,'All ready',R.SOUND_TEAM);
  assert.equal(band.urgency(),1);
  mock.timers.tick(3000);
  send(T.KEY_CHANGE,'KEY D');
  assert.equal(band.urgency(),2);
  assert.equal(band.repeated(),false);
  mock.timers.tick(3999);
  send(T.ACKNOWLEDGMENT,'Received',R.SOUND_TEAM);
  assert.equal(band.active()?.content.text,'KEY D');
  assert.equal(band.recent()[0].content.text,'Received');
  assert.equal(band.urgency(),2);
  mock.timers.tick(1);
  assert.equal(band.active(),null);
  assert.equal(band.urgency(),1);
  console.log('PASS replacement restarts the four-second timer; lower priority stays in history');
  for (let i=1; i<=9; i++) {
    send(T.KEY_CHANGE,'KEY D');
    assert.equal(band.urgency(),Math.min(7,i));
    assert.equal(band.repeated(),i>1);
  }
  mock.timers.tick(4000);
  send(T.SERVICE_COORDINATION,'TECHNICAL HITCH · Please wait',R.SOUND_TEAM);
  send(T.CUSTOM_MESSAGE,'Please continue',R.DEACON);
  assert.match(leader.active()?.content.text,/TECHNICAL HITCH/);
  assert.equal(leader.urgency(),1);
  assert.equal(band.active()?.content.text,'Please continue');
  mock.timers.tick(4000);
  assert.equal(leader.active(),null);
  assert.equal(band.active(),null);
  console.log('PASS seven colours, role-specific technical holds and no queued replay');
} finally {
  band.ngOnDestroy();
  leader.ngOnDestroy();
  mock.timers.reset();
}
const hymn=readSourceSong({book:1,songId:7074,songNo:74,title:'Fixture',
  content:'Verse 1#Opening##Chorus#Response'});
const scan = (lyrics:string) => checkLyrics({...hymn,lyrics});
assert.deepEqual(checkLyrics(hymn),{status:'ready',reason:'Ready',full:2,subtitles:2});
assert.equal(scan('###  ').status,'missing');
assert.equal(scan('Verse 1##Chorus').status,'blocked');
assert.equal(scan('Verse 1#Line##Chorus').status,'review');
assert.match(scan('x'.repeat(50001)).reason,/limit/);
assert.match(checkLyrics({...hymn,lyrics:''},hymn).reason,/local edit/);
assert.equal(checkLyrics({...hymn,title:''}).status,'blocked');
console.log('PASS catalogue checks full slides and subtitles, empty overrides, headings and limits');
