var __defProp = Object.defineProperty;
var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
var __decorateClass = (decorators, target, key, kind) => {
  var result = kind > 1 ? void 0 : kind ? __getOwnPropDesc(target, key) : target;
  for (var i = decorators.length - 1, decorator; i >= 0; i--)
    if (decorator = decorators[i])
      result = (kind ? decorator(target, key, result) : decorator(result)) || result;
  if (kind && result) __defProp(target, key, result);
  return result;
};

// tests/service-regression.ts
import "@angular/compiler";
import assert from "node:assert/strict";

// src/app/services/message.service.ts
import { Injectable } from "@angular/core";
import { BehaviorSubject, Observable, Subject } from "rxjs";
var MessageService = class {
  cueDurationMs = 4e3;
  historyLimit = 200;
  // All messages received by this device, including its own messages.
  messagesSubject = new Subject();
  // Only messages created on this device. Firebase subscribes to this.
  messagesLocalSubject = new Subject();
  currentSongSubject = new BehaviorSubject({
    song: null,
    currentKey: "",
    tempo: 0,
    isPlaying: false
  });
  // Only state changes initiated on this device.
  currentSongLocalSubject = new Subject();
  messages$ = this.messagesSubject.asObservable();
  messagesLocal$ = this.messagesLocalSubject.asObservable();
  currentSong$ = this.currentSongSubject.asObservable();
  currentSongLocal$ = this.currentSongLocalSubject.asObservable();
  messageHistory = [];
  getCurrentSongState() {
    return this.currentSongSubject.getValue();
  }
  sendMessage(message) {
    const now = Date.now();
    const completeMessage = {
      ...message,
      id: this.generateId(),
      timestamp: new Date(now),
      acknowledged: false,
      expiresAt: now + this.cueDurationMs
    };
    this.rememberMessage(completeMessage);
    this.messagesSubject.next(completeMessage);
    this.messagesLocalSubject.next(completeMessage);
  }
  receiveExternalMessage(message) {
    if (!message?.id || !Array.isArray(message.recipients) || !message.content) {
      return;
    }
    const alreadyReceived = this.messageHistory.some(
      (existing) => existing.id === message.id
    );
    if (alreadyReceived) {
      return;
    }
    const timestamp = message.timestamp instanceof Date ? message.timestamp : new Date(message.timestamp);
    if (!Number.isFinite(timestamp.getTime())) {
      return;
    }
    const receivedMessage = {
      ...message,
      timestamp
    };
    this.rememberMessage(receivedMessage);
    this.messagesSubject.next(receivedMessage);
  }
  updateCurrentSong(songState, sender = "SONG_LEADER" /* SONG_LEADER */, announce = true) {
    const currentState = this.currentSongSubject.getValue();
    const nextState = {
      ...currentState,
      ...songState
    };
    this.currentSongSubject.next(nextState);
    this.currentSongLocalSubject.next(nextState);
    if (announce && songState.currentKey) {
      this.sendMessage({
        type: "KEY_CHANGE" /* KEY_CHANGE */,
        content: {
          key: songState.currentKey
        },
        sender,
        recipients: ["ALL" /* ALL */]
      });
    }
    if (announce && songState.song && songState.song !== currentState.song && !songState.currentKey) {
      this.sendMessage({
        type: "GENERAL_COMMUNICATION" /* GENERAL_COMMUNICATION */,
        content: {
          text: `Now playing: ${songState.song.title}`
        },
        sender,
        recipients: ["MUSICIAN" /* MUSICIAN */]
      });
    }
  }
  setCurrentSongStateFromRemote(state) {
    this.currentSongSubject.next(state);
  }
  getMessagesForRole(role) {
    return new Observable((observer) => {
      const subscription = this.messages$.subscribe((message) => {
        const recipients = message.recipients;
        if (!Array.isArray(recipients)) {
          return;
        }
        const intendedForRole = recipients.includes(role) || recipients.includes("ALL" /* ALL */);
        if (!intendedForRole) {
          return;
        }
        const timestamp = message.timestamp instanceof Date ? message.timestamp.getTime() : new Date(message.timestamp).getTime();
        const expiresAt = message.expiresAt ?? timestamp + this.cueDurationMs;
        if (!Number.isFinite(expiresAt) || expiresAt <= Date.now()) {
          return;
        }
        observer.next(message);
      });
      return () => subscription.unsubscribe();
    });
  }
  acknowledgeMessage(messageId, role) {
    const message = this.messageHistory.find(
      (existing) => existing.id === messageId
    );
    if (!message) {
      return;
    }
    message.acknowledged = true;
    this.messagesSubject.next({ ...message });
  }
  getMessageHistory() {
    return [...this.messageHistory];
  }
  rememberMessage(message) {
    this.messageHistory = [...this.messageHistory, message].slice(
      -this.historyLimit
    );
  }
  generateId() {
    return Date.now().toString(36) + Math.random().toString(36).slice(2);
  }
};
MessageService = __decorateClass([
  Injectable({
    providedIn: "root"
  })
], MessageService);

// src/app/projection/projection-state.ts
function activeProjectionSelection(live) {
  const selection = live.projectionSelection;
  return selection && (selection.basePlaybackId || null) === (live.current.playbackId || null) && !live.ended && !live.current.isPrayer ? selection : null;
}

// src/app/catalogue/catalogue-model.ts
function parseLyrics(content) {
  let verse = 0, chorus = 0;
  return content.replace(/\r\n?/g, "\n").split(/#{2,}|\n\s*\n/).map((s) => s.replace(/#/g, "\n").trim()).filter(Boolean).map((text, i) => {
    const lines = text.split("\n");
    const heading = lines[0].trim();
    let label;
    if (/^(chorus|refrain|kiitikio)\s*[:.]?$/i.test(heading)) {
      label = ++chorus === 1 ? "Chorus" : `Chorus ${chorus}`;
      lines.shift();
      text = lines.join("\n").trim();
    } else if (/^(verse\s+\d+|bridge|intro|outro)\s*[:.]?$/i.test(heading)) {
      label = heading.replace(/[:.]$/, "");
      lines.shift();
      text = lines.join("\n").trim();
    } else label = `Verse ${++verse}`;
    return { id: `lyric_${i}`, label, text };
  });
}

// src/app/projection/subtitle-font.ts
var SUBTITLE_ADVANCES = {
  "32": 0.31787,
  "33": 0.40088,
  "34": 0.45996,
  "35": 0.83789,
  "36": 0.63623,
  "37": 0.9502,
  "38": 0.77979,
  "39": 0.2749,
  "40": 0.39014,
  "41": 0.39014,
  "42": 0.5,
  "43": 0.83789,
  "44": 0.31787,
  "45": 0.36084,
  "46": 0.31787,
  "47": 0.33691,
  "48": 0.63623,
  "49": 0.63623,
  "50": 0.63623,
  "51": 0.63623,
  "52": 0.63623,
  "53": 0.63623,
  "54": 0.63623,
  "55": 0.63623,
  "56": 0.63623,
  "57": 0.63623,
  "58": 0.33691,
  "59": 0.33691,
  "60": 0.83789,
  "61": 0.83789,
  "62": 0.83789,
  "63": 0.53076,
  "64": 1,
  "65": 0.68408,
  "66": 0.68604,
  "67": 0.69824,
  "68": 0.77002,
  "69": 0.63184,
  "70": 0.5752,
  "71": 0.7749,
  "72": 0.75195,
  "73": 0.29492,
  "74": 0.29492,
  "75": 0.65576,
  "76": 0.55713,
  "77": 0.86279,
  "78": 0.74805,
  "79": 0.78711,
  "80": 0.60303,
  "81": 0.78711,
  "82": 0.69482,
  "83": 0.63477,
  "84": 0.61084,
  "85": 0.73193,
  "86": 0.68408,
  "87": 0.98877,
  "88": 0.68506,
  "89": 0.61084,
  "90": 0.68506,
  "91": 0.39014,
  "92": 0.33691,
  "93": 0.39014,
  "94": 0.83789,
  "95": 0.5,
  "96": 0.5,
  "97": 0.61279,
  "98": 0.63477,
  "99": 0.5498,
  "100": 0.63477,
  "101": 0.61523,
  "102": 0.35205,
  "103": 0.63477,
  "104": 0.63379,
  "105": 0.27783,
  "106": 0.27783,
  "107": 0.5791,
  "108": 0.27783,
  "109": 0.97412,
  "110": 0.63379,
  "111": 0.61182,
  "112": 0.63477,
  "113": 0.63477,
  "114": 0.41113,
  "115": 0.521,
  "116": 0.39209,
  "117": 0.63379,
  "118": 0.5918,
  "119": 0.81787,
  "120": 0.5918,
  "121": 0.5918,
  "122": 0.5249,
  "123": 0.63623,
  "124": 0.33691,
  "125": 0.63623,
  "126": 0.83789,
  "160": 0.31787,
  "161": 0.40088,
  "162": 0.63623,
  "163": 0.63623,
  "164": 0.63623,
  "165": 0.63623,
  "166": 0.33691,
  "167": 0.5,
  "168": 0.5,
  "169": 1,
  "170": 0.47119,
  "171": 0.61182,
  "172": 0.83789,
  "173": 0.36084,
  "174": 1,
  "175": 0.5,
  "176": 0.5,
  "177": 0.83789,
  "178": 0.40088,
  "179": 0.40088,
  "180": 0.5,
  "181": 0.63623,
  "182": 0.63623,
  "183": 0.31787,
  "184": 0.5,
  "185": 0.40088,
  "186": 0.47119,
  "187": 0.61182,
  "188": 0.96924,
  "189": 0.96924,
  "190": 0.96924,
  "191": 0.53076,
  "192": 0.68408,
  "193": 0.68408,
  "194": 0.68408,
  "195": 0.68408,
  "196": 0.68408,
  "197": 0.68408,
  "198": 0.97412,
  "199": 0.69824,
  "200": 0.63184,
  "201": 0.63184,
  "202": 0.63184,
  "203": 0.63184,
  "204": 0.29492,
  "205": 0.29492,
  "206": 0.29492,
  "207": 0.29492,
  "208": 0.7749,
  "209": 0.74805,
  "210": 0.78711,
  "211": 0.78711,
  "212": 0.78711,
  "213": 0.78711,
  "214": 0.78711,
  "215": 0.83789,
  "216": 0.78711,
  "217": 0.73193,
  "218": 0.73193,
  "219": 0.73193,
  "220": 0.73193,
  "221": 0.61084,
  "222": 0.60498,
  "223": 0.62988,
  "224": 0.61279,
  "225": 0.61279,
  "226": 0.61279,
  "227": 0.61279,
  "228": 0.61279,
  "229": 0.61279,
  "230": 0.98193,
  "231": 0.5498,
  "232": 0.61523,
  "233": 0.61523,
  "234": 0.61523,
  "235": 0.61523,
  "236": 0.27783,
  "237": 0.27783,
  "238": 0.27783,
  "239": 0.27783,
  "240": 0.61182,
  "241": 0.63379,
  "242": 0.61182,
  "243": 0.61182,
  "244": 0.61182,
  "245": 0.61182,
  "246": 0.61182,
  "247": 0.83789,
  "248": 0.61182,
  "249": 0.63379,
  "250": 0.63379,
  "251": 0.63379,
  "252": 0.63379,
  "253": 0.5918,
  "254": 0.63477,
  "255": 0.5918,
  "256": 0.68408,
  "257": 0.61279,
  "258": 0.68408,
  "259": 0.61279,
  "260": 0.68408,
  "261": 0.61279,
  "262": 0.69824,
  "263": 0.5498,
  "264": 0.69824,
  "265": 0.5498,
  "266": 0.69824,
  "267": 0.5498,
  "268": 0.69824,
  "269": 0.5498,
  "270": 0.77002,
  "271": 0.63477,
  "272": 0.7749,
  "273": 0.63477,
  "274": 0.63184,
  "275": 0.61523,
  "276": 0.63184,
  "277": 0.61523,
  "278": 0.63184,
  "279": 0.61523,
  "280": 0.63184,
  "281": 0.61523,
  "282": 0.63184,
  "283": 0.61523,
  "284": 0.7749,
  "285": 0.63477,
  "286": 0.7749,
  "287": 0.63477,
  "288": 0.7749,
  "289": 0.63477,
  "290": 0.7749,
  "291": 0.63477,
  "292": 0.75195,
  "293": 0.63379,
  "294": 0.91602,
  "295": 0.69482,
  "296": 0.29492,
  "297": 0.27783,
  "298": 0.29492,
  "299": 0.27783,
  "300": 0.29492,
  "301": 0.27783,
  "302": 0.29492,
  "303": 0.27783,
  "304": 0.29492,
  "305": 0.27783,
  "306": 0.58984,
  "307": 0.55566,
  "308": 0.29492,
  "309": 0.27783,
  "310": 0.65576,
  "311": 0.5791,
  "312": 0.5791,
  "313": 0.55713,
  "314": 0.27783,
  "315": 0.55713,
  "316": 0.27783,
  "317": 0.55713,
  "318": 0.375,
  "319": 0.55713,
  "320": 0.3418,
  "321": 0.56201,
  "322": 0.28418,
  "323": 0.74805,
  "324": 0.63379,
  "325": 0.74805,
  "326": 0.63379,
  "327": 0.74805,
  "328": 0.63379,
  "329": 0.81348,
  "330": 0.74805,
  "331": 0.63379,
  "332": 0.78711,
  "333": 0.61182,
  "334": 0.78711,
  "335": 0.61182,
  "336": 0.78711,
  "337": 0.61182,
  "338": 1.06982,
  "339": 1.02295,
  "340": 0.69482,
  "341": 0.41113,
  "342": 0.69482,
  "343": 0.41113,
  "344": 0.69482,
  "345": 0.41113,
  "346": 0.63477,
  "347": 0.521,
  "348": 0.63477,
  "349": 0.521,
  "350": 0.63477,
  "351": 0.521,
  "352": 0.63477,
  "353": 0.521,
  "354": 0.61084,
  "355": 0.39209,
  "356": 0.61084,
  "357": 0.39209,
  "358": 0.61084,
  "359": 0.39209,
  "360": 0.73193,
  "361": 0.63379,
  "362": 0.73193,
  "363": 0.63379,
  "364": 0.73193,
  "365": 0.63379,
  "366": 0.73193,
  "367": 0.63379,
  "368": 0.73193,
  "369": 0.63379,
  "370": 0.73193,
  "371": 0.63379,
  "372": 0.98877,
  "373": 0.81787,
  "374": 0.61084,
  "375": 0.5918,
  "376": 0.61084,
  "377": 0.68506,
  "378": 0.5249,
  "379": 0.68506,
  "380": 0.5249,
  "381": 0.68506,
  "382": 0.5249,
  "383": 0.35205,
  "384": 0.63477,
  "385": 0.73486,
  "386": 0.68604,
  "387": 0.63477,
  "388": 0.68604,
  "389": 0.63477,
  "390": 0.70312,
  "391": 0.69824,
  "392": 0.5498,
  "393": 0.7749,
  "394": 0.81885,
  "395": 0.68604,
  "396": 0.63477,
  "397": 0.61182,
  "398": 0.63184,
  "399": 0.78711,
  "400": 0.61426,
  "401": 0.5752,
  "402": 0.35205,
  "403": 0.7749,
  "404": 0.68652,
  "405": 0.98389,
  "406": 0.35352,
  "407": 0.29492,
  "408": 0.74561,
  "409": 0.5791,
  "410": 0.27783,
  "411": 0.5918,
  "412": 0.97412,
  "413": 0.74805,
  "414": 0.63379,
  "415": 0.78711,
  "416": 0.91309,
  "417": 0.61182,
  "418": 0.94873,
  "419": 0.75928,
  "420": 0.65186,
  "421": 0.63477,
  "422": 0.69482,
  "423": 0.63477,
  "424": 0.521,
  "425": 0.63184,
  "426": 0.33594,
  "427": 0.39209,
  "428": 0.61084,
  "429": 0.39209,
  "430": 0.61084,
  "431": 0.85791,
  "432": 0.63379,
  "433": 0.76416,
  "434": 0.7207,
  "435": 0.74365,
  "436": 0.73047,
  "437": 0.68506,
  "438": 0.5249,
  "439": 0.66602,
  "440": 0.66602,
  "441": 0.57764,
  "442": 0.5249,
  "443": 0.63623,
  "444": 0.66602,
  "445": 0.57764,
  "446": 0.51025,
  "447": 0.63477,
  "448": 0.29492,
  "449": 0.49219,
  "450": 0.45898,
  "451": 0.29541,
  "452": 1.42188,
  "453": 1.29883,
  "454": 1.1543,
  "455": 0.83545,
  "456": 0.78662,
  "457": 0.45654,
  "458": 0.93115,
  "459": 0.92383,
  "460": 0.79736,
  "461": 0.68408,
  "462": 0.61279,
  "463": 0.29492,
  "464": 0.27783,
  "465": 0.78711,
  "466": 0.61182,
  "467": 0.73193,
  "468": 0.63379,
  "469": 0.73193,
  "470": 0.63379,
  "471": 0.73193,
  "472": 0.63379,
  "473": 0.73193,
  "474": 0.63379,
  "475": 0.73193,
  "476": 0.63379,
  "477": 0.61523,
  "478": 0.68408,
  "479": 0.61279,
  "480": 0.68408,
  "481": 0.61279,
  "482": 0.97412,
  "483": 0.98193,
  "484": 0.7749,
  "485": 0.63477,
  "486": 0.7749,
  "487": 0.63477,
  "488": 0.65576,
  "489": 0.5791,
  "490": 0.78711,
  "491": 0.61182,
  "492": 0.78711,
  "493": 0.61182,
  "494": 0.66602,
  "495": 0.57764,
  "496": 0.27783,
  "497": 1.42188,
  "498": 1.29883,
  "499": 1.1543,
  "500": 0.7749,
  "501": 0.63477,
  "502": 1.11279,
  "503": 0.68213,
  "504": 0.74805,
  "505": 0.63379,
  "506": 0.68408,
  "507": 0.61279,
  "508": 0.97412,
  "509": 0.98193,
  "510": 0.78711,
  "511": 0.61182,
  "512": 0.68408,
  "513": 0.61279,
  "514": 0.68408,
  "515": 0.61279,
  "516": 0.63184,
  "517": 0.61523,
  "518": 0.63184,
  "519": 0.61523,
  "520": 0.29492,
  "521": 0.27783,
  "522": 0.29492,
  "523": 0.27783,
  "524": 0.78711,
  "525": 0.61182,
  "526": 0.78711,
  "527": 0.61182,
  "528": 0.69482,
  "529": 0.41113,
  "530": 0.69482,
  "531": 0.41113,
  "532": 0.73193,
  "533": 0.63379,
  "534": 0.73193,
  "535": 0.63379,
  "536": 0.63477,
  "537": 0.521,
  "538": 0.61084,
  "539": 0.39209,
  "540": 0.62695,
  "541": 0.52148,
  "542": 0.75195,
  "543": 0.63379,
  "544": 0.73535,
  "545": 0.83789,
  "546": 0.69824,
  "547": 0.61035,
  "548": 0.68506,
  "549": 0.5249,
  "550": 0.68408,
  "551": 0.61279,
  "552": 0.63184,
  "553": 0.61523,
  "554": 0.78711,
  "555": 0.61182,
  "556": 0.78711,
  "557": 0.61182,
  "558": 0.78711,
  "559": 0.61182,
  "560": 0.78711,
  "561": 0.61182,
  "562": 0.61084,
  "563": 0.5918,
  "564": 0.47461,
  "565": 0.84277,
  "566": 0.47705,
  "567": 0.27783,
  "568": 0.99805,
  "569": 0.99805,
  "570": 0.68408,
  "571": 0.69824,
  "572": 0.5498,
  "573": 0.55713,
  "574": 0.61084,
  "575": 0.521,
  "576": 0.5249,
  "577": 0.60303,
  "578": 0.479,
  "579": 0.68604,
  "580": 0.73193,
  "581": 0.68408,
  "582": 0.63184,
  "583": 0.61523,
  "584": 0.29492,
  "585": 0.27783,
  "586": 0.78125,
  "587": 0.63477,
  "588": 0.69482,
  "589": 0.41113,
  "590": 0.61084,
  "8192": 0.5,
  "8193": 1,
  "8194": 0.5,
  "8195": 1,
  "8196": 0.32959,
  "8197": 0.25,
  "8198": 0.16699,
  "8199": 0.63623,
  "8200": 0.31787,
  "8201": 0.19971,
  "8202": 0.09961,
  "8203": 0,
  "8204": 0,
  "8205": 0,
  "8206": 0,
  "8207": 0,
  "8208": 0.36084,
  "8209": 0.36084,
  "8210": 0.63623,
  "8211": 0.5,
  "8212": 1,
  "8213": 1,
  "8214": 0.5,
  "8215": 0.5,
  "8216": 0.31787,
  "8217": 0.31787,
  "8218": 0.31787,
  "8219": 0.31787,
  "8220": 0.51807,
  "8221": 0.51807,
  "8222": 0.51807,
  "8223": 0.51807,
  "8224": 0.5,
  "8225": 0.5,
  "8226": 0.58984,
  "8227": 0.58984,
  "8228": 0.33447,
  "8229": 0.66748,
  "8230": 1,
  "8231": 0.31787,
  "8232": 0,
  "8233": 0,
  "8234": 0,
  "8235": 0,
  "8236": 0,
  "8237": 0,
  "8238": 0,
  "8239": 0.19971,
  "8240": 1.3418,
  "8241": 1.73535,
  "8242": 0.22705,
  "8243": 0.37354,
  "8244": 0.52002,
  "8245": 0.22705,
  "8246": 0.37354,
  "8247": 0.52002,
  "8248": 0.33887,
  "8249": 0.3999,
  "8250": 0.3999,
  "8251": 0.83789,
  "8252": 0.48535,
  "8253": 0.53076,
  "8254": 0.5,
  "8255": 0.80371,
  "8256": 0.80371,
  "8257": 0.25,
  "8258": 1,
  "8259": 0.5,
  "8260": 0.16699,
  "8261": 0.39014,
  "8262": 0.39014,
  "8263": 0.92188,
  "8264": 0.73291,
  "8265": 0.73291,
  "8266": 0.49707,
  "8267": 0.63623,
  "8268": 0.5,
  "8269": 0.5,
  "8270": 0.5,
  "8271": 0.33691,
  "8272": 0.80371,
  "8273": 0.5,
  "8274": 0.44971,
  "8275": 1,
  "8276": 0.80371,
  "8277": 0.83789,
  "8278": 0.58594,
  "8279": 0.66309,
  "8280": 0.83789,
  "8281": 0.83789,
  "8282": 0.31787,
  "8283": 0.79736,
  "8284": 0.83789,
  "8285": 0.31787,
  "8286": 0.31787,
  "8287": 0.22217,
  "8288": 0,
  "8289": 0,
  "8290": 0,
  "8291": 0,
  "8292": 0,
  "8298": 0,
  "8299": 0,
  "8300": 0,
  "8301": 0,
  "8302": 0,
  "8303": 0
};

// src/app/projection/projection-model.ts
var DEFAULT_PROJECTION = {
  layout: "full",
  background: "dark"
};
function projectionOptions(value) {
  return {
    layout: value?.layout === "subtitles" ? "subtitles" : "full",
    background: ["dark", "light", "green", "blue", "transparent"].includes(
      value?.background || ""
    ) ? value.background : "dark"
  };
}
function subtitleWidth(text) {
  return [...text].reduce(
    (sum, char) => sum + (SUBTITLE_ADVANCES[String(char.codePointAt(0))] ?? 1),
    0
  ) * 60;
}
function subtitlePages(text) {
  const lines = [];
  for (const original of text.split("\n").map((l) => l.trim()).filter(Boolean)) {
    const words = original.split(/\s+/);
    while (words.length) {
      let end = 1;
      while (end < words.length && subtitleWidth(words.slice(0, end + 1).join(" ")) <= 1728)
        end++;
      if (end < words.length) {
        for (let j = end; j >= Math.ceil(end * 0.65); j--) {
          if (/[,;:.!?]$/.test(words[j - 1])) {
            end = j;
            break;
          }
        }
      }
      lines.push(words.splice(0, end).join(" "));
    }
  }
  const pages = [];
  let wordOffset = 0;
  for (let i = 0; i < lines.length; i += 2) {
    const text2 = lines.slice(i, i + 2).join("\n");
    pages.push({ text: text2, wordOffset });
    wordOffset += text2.split(/\s+/).length;
  }
  return pages;
}
var normal = (text) => text.trim().toLowerCase().replace(/[:.]$/, "");
function songSequence(song) {
  if (!song?.lyrics) return [];
  const blocks = parseLyrics(song.lyrics);
  if (Array.isArray(song.arrangement)) {
    const byId = new Map(
      blocks.map((block) => [block.id, block])
    );
    const ids = /* @__PURE__ */ new Set();
    if (song.arrangement.some((entry) => {
      const invalid = !entry.id || ids.has(entry.id) || !byId.has(entry.blockId);
      ids.add(entry.id);
      return invalid;
    })) {
      return [];
    }
    return song.arrangement.map((entry) => ({
      id: entry.id,
      block: byId.get(entry.blockId)
    }));
  }
  const chorus = blocks.find(
    (block) => /^chorus\b/i.test(block.label)
  );
  const hasVerses = blocks.some(
    (block) => /^verse\b/i.test(block.label)
  );
  const ordered = chorus && hasVerses ? blocks.filter((block) => block.id !== chorus.id).flatMap(
    (block) => /^verse\b/i.test(block.label) ? [block, chorus] : [block]
  ) : blocks;
  return ordered.map((block, index) => ({
    id: `${index}_${block.id}`,
    block
  }));
}
function projectionSlides(song, layout = "full") {
  if (!song) return [];
  return songSequence(song).flatMap((entry) => {
    const block = entry.block;
    const step = song.steps?.find(
      (item) => normal(item.label) === normal(block.label)
    ) ?? song.steps?.find(
      (item) => item.id === `songlib_${song.catalogueId}_${block.id}` && !/^(verse|chorus)\b/i.test(item.label)
    );
    const pages = layout === "subtitles" ? subtitlePages(block.text) : [{ text: block.text, wordOffset: 0 }];
    return pages.map((page, index) => ({
      id: `${entry.id}_${layout === "full" ? "0" : "s" + index}`,
      stanzaId: entry.id,
      blockId: block.id,
      label: block.label,
      text: page.text,
      wordOffset: page.wordOffset,
      part: index + 1,
      parts: pages.length,
      stepId: step?.id ?? null
    }));
  });
}

// src/app/services/song.service.ts
import { Injectable as Injectable2 } from "@angular/core";
import { BehaviorSubject as BehaviorSubject2, Subject as Subject2 } from "rxjs";
var MUSICAL_KEYS = [
  "C",
  "C#",
  "D",
  "D#",
  "E",
  "F",
  "F#",
  "G",
  "G#",
  "A",
  "Bb",
  "B"
];
var SongService = class {
  constructor(messageService) {
    this.messageService = messageService;
    this.messageService.currentSongLocal$.subscribe(() => {
      const selection = this.projectionSelection$.value;
      if (selection && (selection.basePlaybackId !== (this.currentState().playbackId || null) || this.currentState().isPrayer))
        this.projectionSelection$.next(null);
      this.liveLocal$.next();
    });
  }
  messageService;
  projectionSelection$ = new BehaviorSubject2(null);
  projectionOptions$ = new BehaviorSubject2({
    ...DEFAULT_PROJECTION
  });
  setlistsSubject = new BehaviorSubject2({});
  activeSetlistIdSubject = new BehaviorSubject2(
    null
  );
  activeSetlistSubject = new BehaviorSubject2(
    this.emptySetlist()
  );
  broadcastSetlistIdSubject = new BehaviorSubject2(null);
  broadcastSetlistSubject = new BehaviorSubject2(
    this.emptySetlist()
  );
  // Subjects deliberately have no initial value.
  // Opening a screen must not publish empty defaults to Firebase.
  setlistsLocalSubject = new Subject2();
  activeSetlistLocalSubject = new Subject2();
  broadcastSetlistLocalSubject = new Subject2();
  liveLocal$ = new Subject2();
  songStarted$ = new Subject2();
  endingAt$ = new BehaviorSubject2(null);
  ended$ = new BehaviorSubject2(false);
  setlists$ = this.setlistsSubject.asObservable();
  activeSetlistId$ = this.activeSetlistIdSubject.asObservable();
  broadcastSetlistId$ = this.broadcastSetlistIdSubject.asObservable();
  setlist$ = this.activeSetlistSubject.asObservable();
  broadcastSetlist$ = this.broadcastSetlistSubject.asObservable();
  setlistsLocal$ = this.setlistsLocalSubject.asObservable();
  // Retained while we replace the existing Firebase transport.
  activeSetlistLocal$ = this.activeSetlistLocalSubject.asObservable();
  broadcastSetlistLocal$ = this.broadcastSetlistLocalSubject.asObservable();
  projectionPreviewSubject = new BehaviorSubject2(null);
  projectionPreviewLocalSubject = new Subject2();
  projectionPreview$ = this.projectionPreviewSubject.asObservable();
  projectionPreviewLocal$ = this.projectionPreviewLocalSubject.asObservable();
  templates$ = new BehaviorSubject2(
    {}
  );
  templatesLocal$ = new Subject2();
  invitation$ = new BehaviorSubject2({
    stage: "waiting",
    hold: false,
    resolved: false
  });
  invitationLocal$ = new Subject2();
  activeEntryId = null;
  appliedSteps = [];
  suspended = null;
  nextOverride = null;
  // --------------------------------------------------
  // State exchanged with Firebase
  // --------------------------------------------------
  snapshot() {
    return {
      projectionOptions: this.projectionOptions$.value,
      projectionSelection: this.projectionSelection$.value,
      setlist: this.broadcastSetlistSubject.value,
      current: this.currentState(),
      nextOverride: this.nextOverride,
      endingAt: this.endingAt$.value,
      ended: this.ended$.value,
      activeEntryId: this.activeEntryId,
      appliedSteps: [...this.appliedSteps],
      suspended: this.suspended ?? null
    };
  }
  ingestLive(value) {
    this.projectionOptions$.next(projectionOptions(value?.projectionOptions));
    this.projectionSelection$.next(value ? activeProjectionSelection(value) : null);
    const setlist = value?.setlist ? this.normalize(value.setlist) : this.emptySetlist();
    this.activeEntryId = value?.activeEntryId ?? value?.current?.song?.entryId ?? null;
    this.appliedSteps = value?.appliedSteps ?? [];
    this.suspended = value?.suspended ? { ...value.suspended, setlist: this.normalize(value.suspended.setlist) } : null;
    this.nextOverride = value?.nextOverride ?? null;
    this.broadcastSetlistIdSubject.next(setlist.id || null);
    this.broadcastSetlistSubject.next(setlist);
    this.endingAt$.next(value?.endingAt ?? null);
    this.ended$.next(value?.ended ?? false);
    this.messageService.setCurrentSongStateFromRemote(
      value?.current ?? {
        song: null,
        currentKey: "",
        tempo: 0,
        isPlaying: false,
        isPrayer: false,
        activeStepId: null,
        stepInstruction: ""
      }
    );
  }
  setSetlistsFromRemote(remoteMap) {
    const normalized = {};
    Object.entries(remoteMap || {}).forEach(([id2, value]) => {
      normalized[id2] = this.normalize(value);
    });
    this.setlistsSubject.next(normalized);
    this.recomputeActiveSetlist();
  }
  setActiveSetlistFromRemote(id2) {
    this.setActiveSetlist(id2, true);
  }
  setBroadcastSetlistFromRemote(id2) {
    this.setBroadcastSetlist(id2, true);
  }
  shareSetlistWithProjection(setlistId) {
    const saved2 = this.setlistsSubject.value[setlistId];
    if (!saved2?.songs.length) {
      return false;
    }
    const preview = {
      setlist: this.normalize(structuredClone(saved2)),
      sharedAt: Date.now()
    };
    this.projectionPreviewSubject.next(preview);
    this.projectionPreviewLocalSubject.next(preview);
    this.messageService.sendMessage({
      type: "SERVICE_COORDINATION" /* SERVICE_COORDINATION */,
      content: {
        text: `Setlist shared for preparation: ${saved2.name}`
      },
      sender: "SONG_LEADER" /* SONG_LEADER */,
      recipients: ["projection_team" /* PROJECTION_TEAM */]
    });
    return true;
  }
  clearProjectionPreview() {
    this.projectionPreviewSubject.next(null);
    this.projectionPreviewLocalSubject.next(null);
  }
  ingestProjectionPreview(value) {
    if (!value?.setlist?.id) {
      this.projectionPreviewSubject.next(null);
      return;
    }
    this.projectionPreviewSubject.next({
      setlist: this.normalize(value.setlist),
      sharedAt: value.sharedAt
    });
  }
  // --------------------------------------------------
  // Setlist management
  // --------------------------------------------------
  createSetlist(input) {
    const id2 = this.generateId("setlist");
    const setlist = this.normalize({
      id: id2,
      name: input.name.trim(),
      date: input.date ?? /* @__PURE__ */ new Date(),
      sections: [],
      songs: [],
      lastUpdated: Date.now()
    });
    this.commit({
      ...this.setlistsSubject.value,
      [id2]: setlist
    });
    this.setActiveSetlist(id2);
    return id2;
  }
  updateSetlist(id2, patch) {
    const current = this.setlistsSubject.value[id2];
    if (!current) {
      return;
    }
    const updated = this.normalize({
      ...current,
      ...patch,
      lastUpdated: Date.now()
    });
    this.commit({
      ...this.setlistsSubject.value,
      [id2]: updated
    });
  }
  deleteSetlist(id2) {
    const map = { ...this.setlistsSubject.value };
    delete map[id2];
    this.commit(map);
    if (this.suspended?.setlist.id === id2) {
      this.suspended = null;
      this.liveLocal$.next();
    }
    if (this.activeSetlistIdSubject.value === id2) {
      this.setActiveSetlist(null);
    }
    if (this.broadcastSetlistIdSubject.value === id2) {
      this.setBroadcastSetlist(null);
    }
    if (this.projectionPreviewSubject.value?.setlist.id === id2) {
      this.clearProjectionPreview();
    }
  }
  setActiveSetlist(id2, silent = false) {
    this.activeSetlistIdSubject.next(id2);
    this.recomputeActiveSetlist();
    if (!silent) {
      this.activeSetlistLocalSubject.next(id2);
    }
  }
  // --------------------------------------------------
  // Broadcasting and applying structural edits
  // --------------------------------------------------
  setBroadcastSetlist(id2, silent = false) {
    const draft = id2 ? this.setlistsSubject.value[id2] : null;
    if (id2 && !draft?.songs.length) {
      return;
    }
    const previous = this.broadcastSetlistSubject.value;
    const applyingLiveChanges = !!id2 && previous.id === id2;
    const existingLiveKeys = new Map(
      previous.songs.map((song) => [song.entryId, song.liveKey])
    );
    const next = draft ? this.normalize(structuredClone(draft)) : this.emptySetlist();
    if (applyingLiveChanges) {
      next.sections.forEach((section) => {
        section.songs.forEach((song) => {
          const liveKey = existingLiveKeys.get(song.entryId);
          if (liveKey !== void 0) {
            song.liveKey = liveKey;
          }
          song.keys = [song.liveKey];
        });
      });
    }
    if (!applyingLiveChanges) {
      this.nextOverride = null;
      this.activeEntryId = null;
      this.appliedSteps = [];
      if (id2) {
        this.suspended = null;
        if (!silent) this.resetInvitation();
      }
    }
    if (this.nextOverride && !next.songs.some((song) => song.entryId === this.nextOverride)) {
      this.nextOverride = null;
    }
    this.broadcastSetlistIdSubject.next(id2);
    this.broadcastSetlistSubject.next(next);
    this.ended$.next(false);
    this.endingAt$.next(null);
    if (silent) {
      return;
    }
    const currentId = this.activeEntryId ?? this.currentState().song?.entryId;
    const retainedCurrentSong = applyingLiveChanges ? next.songs.find((song) => song.entryId === currentId) : null;
    if (next.songs.length) {
      this.selectEntry(
        retainedCurrentSong?.entryId ?? next.songs[0].entryId,
        false
      );
    } else {
      this.messageService.updateCurrentSong({
        song: null,
        playbackId: null,
        projection: null,
        currentSection: "",
        isPlaying: false,
        isPrayer: false,
        activeStepId: null,
        stepInstruction: ""
      });
    }
    this.liveLocal$.next();
  }
  // --------------------------------------------------
  // Sections
  // --------------------------------------------------
  addSection(setlistId, name) {
    const setlist = this.setlistsSubject.value[setlistId];
    if (!setlist || !name.trim()) {
      return;
    }
    this.updateSetlist(setlistId, {
      sections: [
        ...setlist.sections,
        {
          id: this.generateId("section"),
          name: name.trim(),
          songs: []
        }
      ]
    });
  }
  renameSection(setlistId, sectionId, name) {
    const setlist = this.setlistsSubject.value[setlistId];
    if (!setlist || !name.trim()) {
      return;
    }
    this.updateSetlist(setlistId, {
      sections: setlist.sections.map(
        (section) => section.id === sectionId ? { ...section, name: name.trim() } : section
      )
    });
  }
  removeSection(setlistId, sectionId) {
    const setlist = this.setlistsSubject.value[setlistId];
    if (!setlist) {
      return;
    }
    this.updateSetlist(setlistId, {
      sections: setlist.sections.filter((section) => section.id !== sectionId)
    });
  }
  moveSection(setlistId, sectionId, direction) {
    const setlist = this.setlistsSubject.value[setlistId];
    if (!setlist) {
      return;
    }
    const sections2 = [...setlist.sections];
    const from = sections2.findIndex((section) => section.id === sectionId);
    const to = from + direction;
    if (from < 0 || to < 0 || to >= sections2.length) {
      return;
    }
    [sections2[from], sections2[to]] = [sections2[to], sections2[from]];
    this.updateSetlist(setlistId, { sections: sections2 });
  }
  // --------------------------------------------------
  // Song entries
  // --------------------------------------------------
  addSong(setlistId, sectionId, input) {
    const setlist = this.setlistsSubject.value[setlistId];
    if (!setlist || !input.title.trim()) {
      return;
    }
    const song = {
      ...structuredClone(input.catalogueSong ?? {}),
      id: Date.now() + Math.floor(Math.random() * 1e3),
      entryId: this.generateId("song"),
      title: input.title.trim(),
      keys: [input.key],
      plannedKey: input.key,
      liveKey: input.key,
      tempo: 0,
      notes: input.notes?.trim() || void 0,
      structure: input.structure ?? []
    };
    this.updateSetlist(setlistId, {
      sections: setlist.sections.map(
        (section) => section.id === sectionId ? {
          ...section,
          songs: [...section.songs, song]
        } : section
      )
    });
  }
  updateSong(setlistId, entryId, patch) {
    const setlist = this.setlistsSubject.value[setlistId];
    if (!setlist) {
      return;
    }
    this.updateSetlist(setlistId, {
      sections: setlist.sections.map((section) => ({
        ...section,
        songs: section.songs.map(
          (song) => song.entryId === entryId ? {
            ...song,
            ...patch,
            keys: [patch.liveKey ?? song.liveKey]
          } : song
        )
      }))
    });
  }
  removeSong(setlistId, entryId) {
    const setlist = this.setlistsSubject.value[setlistId];
    if (!setlist) {
      return;
    }
    this.updateSetlist(setlistId, {
      sections: setlist.sections.map((section) => ({
        ...section,
        songs: section.songs.filter((song) => song.entryId !== entryId)
      }))
    });
  }
  moveSong(setlistId, sectionId, entryId, direction) {
    const setlist = this.setlistsSubject.value[setlistId];
    if (!setlist) {
      return;
    }
    const sections2 = setlist.sections.map((section) => {
      if (section.id !== sectionId) {
        return section;
      }
      const songs2 = [...section.songs];
      const from = songs2.findIndex((song) => song.entryId === entryId);
      const to = from + direction;
      if (from < 0 || to < 0 || to >= songs2.length) {
        return section;
      }
      [songs2[from], songs2[to]] = [songs2[to], songs2[from]];
      return { ...section, songs: songs2 };
    });
    this.updateSetlist(setlistId, { sections: sections2 });
  }
  moveSongToSection(setlistId, entryId, targetId) {
    const setlist = this.setlistsSubject.value[setlistId];
    const song = setlist?.songs.find((entry) => entry.entryId === entryId);
    if (!song || !setlist.sections.some((section) => section.id === targetId)) {
      return;
    }
    this.updateSetlist(setlistId, {
      sections: setlist.sections.map((section) => ({
        ...section,
        songs: [
          ...section.songs.filter((entry) => entry.entryId !== entryId),
          ...section.id === targetId ? [song] : []
        ]
      }))
    });
  }
  // --------------------------------------------------
  // Current song and up next
  // --------------------------------------------------
  selectEntry(entryId, clearOverride = true, projectionPlaybackId) {
    const found = this.findEntry(this.broadcastSetlistSubject.value, entryId);
    if (!found) {
      return;
    }
    if (clearOverride) {
      this.nextOverride = null;
    }
    const changedEntry = this.activeEntryId !== entryId || !!projectionPlaybackId && projectionPlaybackId !== this.currentState().playbackId;
    const retainStep = !changedEntry && !!found.song.steps?.some(
      (step) => step.id === this.currentState().activeStepId
    );
    this.activeEntryId = entryId;
    if (changedEntry) this.appliedSteps = [];
    const prayer2 = found.song.kind === "prayer";
    const entries = this.broadcastSetlistSubject.value.songs;
    const accompanimentStart = this.nextOverride ? entries.findIndex((item) => item.entryId === this.nextOverride) : entries.findIndex((item) => item.entryId === entryId) + 1;
    const accompaniment = prayer2 ? entries.slice(Math.max(0, accompanimentStart)).find((item) => item.kind !== "prayer") ?? null : found.song;
    const playbackId = projectionPlaybackId || (changedEntry || !this.currentState().playbackId ? this.generateId("playback") : this.currentState().playbackId);
    if (projectionPlaybackId || prayer2) {
      this.projectionSelection$.next(null);
    } else if (changedEntry) {
      this.holdOutputForLeaderSong(playbackId);
    }
    const key = accompaniment?.liveKey ?? this.currentState().currentKey;
    this.messageService.updateCurrentSong(
      {
        song: accompaniment,
        playbackId,
        projection: changedEntry || prayer2 ? null : this.currentState().projection ?? null,
        currentKey: key,
        currentSection: found.section.name,
        isPlaying: true,
        isPrayer: prayer2,
        activeStepId: retainStep ? this.currentState().activeStepId ?? null : null,
        stepInstruction: prayer2 ? found.song.notes ?? "" : retainStep ? this.currentState().stepInstruction ?? "" : ""
      },
      "SONG_LEADER" /* SONG_LEADER */,
      false
    );
    if (accompaniment)
      this.songStarted$.next({ ...accompaniment, keys: [key] });
    if (prayer2)
      this.announce(
        accompaniment ? `PRAYER \xB7 Play ${accompaniment.title} softly \xB7 KEY ${key}${found.song.notes ? " \xB7 " + found.song.notes : ""}` : `PRAYER \xB7 Play softly \xB7 KEY ${key}`
      );
    else if (changedEntry)
      this.announce(
        `${found.song.title} \xB7 KEY ${key}${found.song.notes ? " \xB7 " + found.song.notes : ""}`
      );
    if (found.section.purpose === "minister") {
      const stage = this.invitation$.value.stage;
      if (stage !== "come" && (!prayer2 || stage === "waiting")) {
        this.setInvitationStage(prayer2 ? "prepare" : "come");
      }
    }
  }
  setNext(entryId) {
    this.nextOverride = entryId;
    if (this.currentState().isPrayer && this.activeEntryId) {
      this.selectEntry(this.activeEntryId, false);
      return;
    }
    this.broadcastSetlistSubject.next(this.broadcastSetlistSubject.value);
    this.liveLocal$.next();
  }
  getNextSong() {
    const songs2 = this.broadcastSetlistSubject.value.songs;
    if (this.nextOverride) {
      return songs2.find((song) => song.entryId === this.nextOverride) ?? null;
    }
    const currentId = this.activeEntryId ?? this.currentState().song?.entryId;
    const currentIndex = songs2.findIndex((song) => song.entryId === currentId);
    return songs2[currentIndex + 1] ?? null;
  }
  nextEntry() {
    const next = this.getNextSong();
    if (next) {
      this.selectEntry(next.entryId);
    }
  }
  previousEntry() {
    const songs2 = this.broadcastSetlistSubject.value.songs;
    const currentId = this.activeEntryId ?? this.currentState().song?.entryId;
    const currentIndex = songs2.findIndex((song) => song.entryId === currentId);
    const previous = songs2[currentIndex - 1];
    if (previous) {
      this.selectEntry(previous.entryId);
    }
  }
  // --------------------------------------------------
  // Persistent key changes
  // --------------------------------------------------
  setDirectKey(key, sender = "SONG_LEADER" /* SONG_LEADER */) {
    this.rememberManualKeyOverride();
    this.ended$.next(false);
    const current = this.currentBroadcastEntry();
    if (current) {
      this.updateSong(
        this.broadcastSetlistIdSubject.value,
        current.song.entryId,
        { liveKey: key }
      );
      this.patchLiveSong(current.song.entryId, key);
    }
    const updatedSong = current ? {
      ...current.song,
      liveKey: key,
      keys: [key]
    } : null;
    this.messageService.updateCurrentSong(
      {
        currentKey: key,
        ...updatedSong ? { song: updatedSong } : {}
      },
      sender
    );
  }
  transposeCurrent(step) {
    const current = this.currentBroadcastEntry();
    const oldKey = this.currentState().currentKey;
    const newKey = this.transpose(oldKey, step);
    if (!newKey) {
      return;
    }
    this.rememberManualKeyOverride();
    if (current) {
      const setlistId = this.broadcastSetlistIdSubject.value;
      const section = current.section;
      const start = section.songs.findIndex(
        (song) => song.entryId === current.song.entryId
      );
      const songs2 = [...section.songs];
      const changedKeys = /* @__PURE__ */ new Map();
      for (let index = start; index < songs2.length; index++) {
        const song = songs2[index];
        if (song.kind === "prayer" || song.liveKey !== oldKey) {
          break;
        }
        songs2[index] = {
          ...song,
          liveKey: newKey,
          keys: [newKey]
        };
        changedKeys.set(song.entryId, newKey);
      }
      const draft = this.setlistsSubject.value[setlistId];
      if (draft) {
        this.updateSetlist(setlistId, {
          sections: draft.sections.map((draftSection) => ({
            ...draftSection,
            songs: draftSection.songs.map((song) => {
              const key = changedKeys.get(song.entryId);
              return key !== void 0 ? {
                ...song,
                liveKey: key,
                keys: [key]
              } : song;
            })
          }))
        });
      }
      const live = this.broadcastSetlistSubject.value;
      const sections2 = live.sections.map(
        (liveSection) => liveSection.id === section.id ? { ...liveSection, songs: songs2 } : liveSection
      );
      this.broadcastSetlistSubject.next(this.normalize({ ...live, sections: sections2 }));
    }
    const updatedSong = current ? {
      ...current.song,
      liveKey: newKey,
      keys: [newKey]
    } : null;
    this.messageService.updateCurrentSong({
      currentKey: newKey,
      ...updatedSong ? { song: updatedSong } : {}
    });
  }
  // --------------------------------------------------
  // Ending a service
  // --------------------------------------------------
  startEnding(seconds) {
    if (!Number.isFinite(seconds) || seconds < 1) {
      return;
    }
    this.endingAt$.next(Date.now() + seconds * 1e3);
    this.liveLocal$.next();
  }
  cancelEnding() {
    this.endingAt$.next(null);
    this.liveLocal$.next();
  }
  finishService() {
    this.setBroadcastSetlist(null);
    this.clearProjectionPreview();
    this.suspended = null;
    this.resetInvitation();
    this.endingAt$.next(null);
    this.ended$.next(true);
    this.messageService.updateCurrentSong({
      song: null,
      playbackId: null,
      projection: null,
      currentKey: "",
      currentSection: "",
      isPlaying: false,
      isPrayer: false,
      activeStepId: null,
      stepInstruction: ""
    });
  }
  // Service flow and reusable section templates.
  announce(text, sender = "SONG_LEADER" /* SONG_LEADER */, recipients = ["MUSICIAN" /* MUSICIAN */]) {
    this.messageService.sendMessage({
      type: "SERVICE_COORDINATION" /* SERVICE_COORDINATION */,
      content: { text },
      sender,
      recipients
    });
  }
  broadcastCatalogueSong(song, key) {
    const previousOutput = structuredClone(
      activeProjectionSelection(this.snapshot())?.state ?? this.currentState()
    );
    if (this.broadcastSetlistIdSubject.value) {
      this.leaveSetlist();
    }
    this.ended$.next(false);
    this.endingAt$.next(null);
    this.activeEntryId = null;
    this.appliedSteps = [];
    this.nextOverride = null;
    const playbackId = this.generateId("playback");
    this.holdOutputForLeaderSong(playbackId, previousOutput);
    this.messageService.updateCurrentSong(
      {
        song: structuredClone({ ...song, keys: [key] }),
        playbackId,
        projection: null,
        currentKey: key,
        tempo: 0,
        currentSection: "",
        isPlaying: true,
        isPrayer: false,
        activeStepId: null,
        stepInstruction: ""
      },
      "SONG_LEADER" /* SONG_LEADER */,
      false
    );
    this.announce(
      `${song.title} \xB7 KEY ${key}`,
      "SONG_LEADER" /* SONG_LEADER */,
      ["MUSICIAN" /* MUSICIAN */, "projection_team" /* PROJECTION_TEAM */]
    );
    this.songStarted$.next({ ...song, keys: [key] });
  }
  leaveSetlist() {
    const live = this.snapshot();
    if (!live.setlist.id) return;
    const saved2 = {
      setlist: structuredClone(live.setlist),
      activeEntryId: this.activeEntryId,
      nextOverride: this.nextOverride,
      appliedSteps: [...this.appliedSteps],
      current: structuredClone(live.current)
    };
    this.setBroadcastSetlist(null);
    this.suspended = saved2;
    this.liveLocal$.next();
  }
  resumeSetlist() {
    const saved2 = this.suspended;
    if (!saved2) return;
    this.broadcastSetlistIdSubject.next(saved2.setlist.id);
    this.broadcastSetlistSubject.next(this.normalize(saved2.setlist));
    this.nextOverride = saved2.nextOverride;
    this.appliedSteps = saved2.appliedSteps ?? [];
    this.activeEntryId = saved2.activeEntryId;
    this.suspended = null;
    this.messageService.setCurrentSongStateFromRemote(saved2.current);
    const id2 = saved2.activeEntryId ?? saved2.setlist.songs[0]?.entryId;
    if (id2) this.selectEntry(id2, false);
    this.liveLocal$.next();
  }
  prayerNow() {
    this.ended$.next(false);
    if (this.broadcastSetlistIdSubject.value) this.leaveSetlist();
    this.messageService.updateCurrentSong(
      { isPrayer: true, activeStepId: null, stepInstruction: "" },
      "SONG_LEADER" /* SONG_LEADER */,
      false
    );
    this.announce(
      `PRAYER \xB7 Play softly \xB7 KEY ${this.currentState().currentKey}`
    );
  }
  finishPrayer() {
    this.messageService.updateCurrentSong(
      { isPrayer: false },
      "SONG_LEADER" /* SONG_LEADER */,
      false
    );
    this.announce("Prayer finished");
  }
  setProjectionLyrics(playbackId, lyrics) {
    const state = this.currentState();
    if (!state.song || state.playbackId !== playbackId || lyrics.length > 5e4)
      return false;
    const blocks = parseLyrics(lyrics);
    const steps = state.song.steps?.length ? state.song.steps : blocks.map((b) => ({
      id: `lyrics_${b.id}`,
      label: b.label,
      instruction: "",
      keyAction: "keep"
    }));
    const patch = {
      lyrics,
      steps,
      structure: steps.map((step) => step.label),
      // Editing lyric blocks can invalidate their identifiers.
      // Restore automatic order when the lyrics actually change.
      arrangement: lyrics === state.song.lyrics ? state.song.arrangement ?? null : null
    };
    const current = this.currentBroadcastEntry();
    if (current) {
      this.updateSong(
        this.broadcastSetlistIdSubject.value,
        current.song.entryId,
        patch
      );
      const live = structuredClone(this.broadcastSetlistSubject.value);
      for (const section of live.sections)
        for (const song of section.songs)
          if (song.entryId === current.song.entryId) Object.assign(song, patch);
      this.broadcastSetlistSubject.next(this.normalize(live));
    }
    this.messageService.updateCurrentSong(
      {
        song: { ...state.song, ...patch },
        playbackId: this.generateId("playback"),
        projection: null,
        activeStepId: null
      },
      "projection_team" /* PROJECTION_TEAM */,
      false
    );
    return true;
  }
  requestProjection(stepId) {
    const step = this.currentState().song?.steps?.find((s) => s.id === stepId);
    if (!step) return;
    this.announce(
      `PROJECTION \xB7 ${/^chorus/i.test(step.label) ? "Chorus again" : "Go to " + step.label}`,
      "SONG_LEADER" /* SONG_LEADER */,
      ["projection_team" /* PROJECTION_TEAM */]
    );
  }
  stopSong() {
    if (this.broadcastSetlistIdSubject.value) this.leaveSetlist();
    this.endingAt$.next(null);
    this.appliedSteps = [];
    this.messageService.updateCurrentSong(
      {
        song: null,
        currentKey: "",
        currentSection: "",
        playbackId: null,
        projection: null,
        activeStepId: null,
        stepInstruction: "",
        isPrayer: false,
        isPlaying: false
      },
      "SONG_LEADER" /* SONG_LEADER */,
      false
    );
    this.announce("Song broadcast stopped", "SONG_LEADER" /* SONG_LEADER */, [
      "MUSICIAN" /* MUSICIAN */,
      "projection_team" /* PROJECTION_TEAM */
    ]);
  }
  projectSlide(playbackId, slideId, runCommands = true) {
    const state = this.currentState();
    if (!playbackId || state.playbackId !== playbackId || !state.song || state.isPrayer) {
      return false;
    }
    const slide = projectionSlides(
      state.song,
      this.projectionOptions$.value.layout
    ).find((item) => item.id === slideId);
    if (!slide) return false;
    const prior = state.projection;
    const stanzaIdentity = (frame) => frame.stanzaId || frame.id.replace(/_[^_]+$/, "");
    const enteredStanza = !prior || stanzaIdentity(prior) !== stanzaIdentity(slide);
    const repeatedPage = prior?.id === slide.id;
    const enteredOrRepeated = enteredStanza || repeatedPage;
    const whole = state.song.steps?.find(
      (step2) => /^(whole|entire) song$/i.test(step2.label.trim())
    );
    const step = state.song.steps?.find(
      (item) => item.id === slide.stepId
    );
    const keyBefore = state.currentKey;
    const directions = [];
    if (runCommands) {
      if (whole && !this.appliedSteps.includes(`whole:${whole.id}`)) {
        this.appliedSteps.push(`whole:${whole.id}`);
        this.activateStep(
          whole.id,
          "projection_team" /* PROJECTION_TEAM */,
          false
        );
        if (whole.instruction?.trim()) {
          directions.push(whole.instruction.trim());
        }
      }
      if (enteredOrRepeated && step) {
        this.activateStep(
          step.id,
          "projection_team" /* PROJECTION_TEAM */,
          false
        );
        if (step.instruction?.trim()) {
          directions.push(step.instruction.trim());
        }
      }
    }
    this.messageService.updateCurrentSong(
      {
        projection: { ...slide, blank: false },
        activeStepId: step?.id ?? null,
        stepInstruction: step?.instruction || whole?.instruction || ""
      },
      "projection_team" /* PROJECTION_TEAM */,
      false
    );
    const final = this.currentState();
    const keyChanged = final.currentKey !== keyBefore;
    const instructions = [...new Set(directions)];
    if (runCommands && (keyChanged || instructions.length)) {
      this.announce(
        [
          slide.label,
          keyChanged ? `KEY ${final.currentKey}` : "",
          ...instructions
        ].filter(Boolean).join(" \xB7 "),
        "projection_team" /* PROJECTION_TEAM */,
        ["MUSICIAN" /* MUSICIAN */, "SONG_LEADER" /* SONG_LEADER */]
      );
    }
    return true;
  }
  setProjectionOptions(options) {
    const next = projectionOptions(options);
    const priorOptions = this.projectionOptions$.value;
    const state = this.currentState();
    const prior = state.projection;
    this.projectionOptions$.next(next);
    if (prior && state.song && next.layout !== priorOptions.layout) {
      const stanzaId = prior.stanzaId || prior.id.replace(/_[^_]+$/, "");
      const offset = priorOptions.layout === "subtitles" ? prior.wordOffset || 0 : prior.resumeOffset || 0;
      const pages = projectionSlides(state.song, next.layout).filter(
        (p) => p.stanzaId === stanzaId
      );
      const page = next.layout === "full" ? pages[0] : [...pages].reverse().find((p) => (p.wordOffset || 0) <= offset) || pages[0];
      this.messageService.updateCurrentSong(
        {
          projection: page ? { ...page, blank: prior.blank, resumeOffset: offset } : null
        },
        "projection_team" /* PROJECTION_TEAM */,
        false
      );
    }
    this.liveLocal$.next();
    return true;
  }
  blankProjection(playbackId, blank) {
    const state = this.currentState();
    if (state.playbackId !== playbackId || !state.projection) return false;
    this.messageService.updateCurrentSong(
      { projection: { ...state.projection, blank } },
      "projection_team" /* PROJECTION_TEAM */,
      false
    );
    return true;
  }
  activateStep(stepId, sender = "SONG_LEADER" /* SONG_LEADER */, notify = true) {
    const state = this.currentState();
    const current = this.currentBroadcastEntry();
    const song = current?.song ?? state.song;
    if (!song || state.isPrayer) return;
    const step = song.steps?.find((item) => item.id === stepId);
    if (!step) return;
    let key = state.currentKey;
    const overridden = this.appliedSteps.includes(
      `key-override:${step.id}`
    );
    let appliedKey = false;
    if (!overridden) {
      if (step.keyAction === "set" && step.key && MUSICAL_KEYS.includes(
        step.key
      )) {
        key = step.key;
        appliedKey = true;
      }
      if ((step.keyAction === "up" || step.keyAction === "down") && !this.appliedSteps.includes(step.id)) {
        const transposed = this.transpose(
          key,
          step.keyAction === "up" ? 1 : -1
        );
        if (transposed !== null) {
          key = transposed;
          appliedKey = true;
        }
      }
    }
    if (appliedKey) {
      this.rememberAutomaticKey(step.id);
    }
    if (current && key !== current.song.liveKey) {
      this.updateSong(
        this.broadcastSetlistIdSubject.value,
        current.song.entryId,
        { liveKey: key }
      );
      this.patchLiveSong(current.song.entryId, key);
    }
    this.messageService.updateCurrentSong(
      {
        song: {
          ...song,
          liveKey: key,
          keys: key ? [key] : []
        },
        currentKey: key,
        activeStepId: step.id,
        stepInstruction: step.instruction || ""
      },
      sender,
      false
    );
    if (notify) {
      this.announce(
        `${step.label}${key ? " \xB7 KEY " + key : ""}${step.instruction ? " \xB7 " + step.instruction : ""}`,
        sender,
        ["MUSICIAN" /* MUSICIAN */, "SONG_LEADER" /* SONG_LEADER */]
      );
    }
  }
  saveTemplate(name, setlistId) {
    const list2 = this.setlistsSubject.value[setlistId];
    if (!list2 || !name.trim()) return;
    const id2 = this.generateId("template");
    const value = {
      id: id2,
      name: name.trim(),
      sections: list2.sections.map((s) => ({
        name: s.name,
        purpose: s.purpose ?? "normal"
      }))
    };
    this.templates$.next({ ...this.templates$.value, [id2]: value });
    this.templatesLocal$.next({ id: id2, value });
  }
  createFromTemplate(name, templateId) {
    const template2 = this.templates$.value[templateId];
    const id2 = this.createSetlist({ name });
    const sections2 = templateId === "sunday" ? ["Praise", "Worship", "Welcoming minister"].map((name2, i) => ({
      id: this.generateId("section"),
      name: name2,
      purpose: i === 2 ? "minister" : "normal",
      songs: []
    })) : (template2?.sections ?? []).map((s) => ({
      ...s,
      id: this.generateId("section"),
      songs: []
    }));
    sections2.forEach((section) => {
      if (section.purpose === "minister") section.songs.push(this.makePrayer());
    });
    this.updateSetlist(id2, { sections: sections2 });
    return id2;
  }
  makePrayer() {
    return {
      id: Date.now(),
      entryId: this.generateId("prayer"),
      kind: "prayer",
      title: "Prayer",
      plannedKey: "?",
      liveKey: "?",
      keys: ["?"],
      tempo: 0,
      structure: [],
      steps: [],
      notes: ""
    };
  }
  addPrayer(listId, sectionId) {
    const list2 = this.setlistsSubject.value[listId];
    if (!list2) return;
    this.updateSetlist(listId, {
      sections: list2.sections.map(
        (s) => s.id === sectionId ? { ...s, songs: [...s.songs, this.makePrayer()] } : s
      )
    });
  }
  setSectionPurpose(listId, sectionId, purpose) {
    const list2 = this.setlistsSubject.value[listId];
    if (!list2) return;
    this.updateSetlist(listId, {
      sections: list2.sections.map(
        (s) => s.id !== sectionId ? s : {
          ...s,
          purpose,
          songs: purpose === "minister" && s.purpose !== "minister" && !s.songs.some((x) => x.kind === "prayer") ? [this.makePrayer(), ...s.songs] : s.songs
        }
      )
    });
  }
  ingestInvitation(value) {
    this.invitation$.next({
      stage: value?.stage ?? "waiting",
      hold: value?.hold ?? false,
      resolved: value?.resolved ?? false
    });
  }
  patchInvitation(patch) {
    this.invitation$.next({ ...this.invitation$.value, ...patch });
    this.invitationLocal$.next(patch);
  }
  resetInvitation() {
    this.patchInvitation({ stage: "waiting", hold: false, resolved: false });
  }
  setInvitationStage(stage) {
    this.patchInvitation({ stage });
    this.announce(
      "Prepare the minister\u2019s microphone",
      "SONG_LEADER" /* SONG_LEADER */,
      ["SOUND_TEAM" /* SOUND_TEAM */]
    );
    this.announce(
      this.invitation$.value.hold ? "INVITATION ON HOLD \xB7 Please wait" : stage === "prepare" ? "PREPARE TO TAKE THE PULPIT" : "COME TO THE PULPIT",
      "SONG_LEADER" /* SONG_LEADER */,
      ["DEACON" /* DEACON */, "PASTOR" /* PASTOR */, "SOUND_TEAM" /* SOUND_TEAM */]
    );
  }
  holdInvitation() {
    this.patchInvitation({ hold: true, resolved: false });
    this.announce(
      "TECHNICAL HITCH \xB7 Song leader: buy a few minutes. Pastor and deacon: please wait.",
      "SOUND_TEAM" /* SOUND_TEAM */,
      ["ALL" /* ALL */]
    );
  }
  resolveInvitationIssue() {
    this.patchInvitation({ resolved: true });
    this.announce(
      "TECHNICAL ISSUE RESOLVED \xB7 Await song leader\u2019s signal to continue.",
      "SOUND_TEAM" /* SOUND_TEAM */,
      ["ALL" /* ALL */]
    );
  }
  continueInvitation() {
    if (!this.invitation$.value.hold || !this.invitation$.value.resolved)
      return;
    this.patchInvitation({ hold: false, resolved: false });
    const stage = this.invitation$.value.stage;
    this.announce(
      stage === "come" ? "COME TO THE PULPIT" : stage === "prepare" ? "PREPARE TO TAKE THE PULPIT" : "HOLD CLEARED \xB7 Not yet time to come",
      "SONG_LEADER" /* SONG_LEADER */,
      ["ALL" /* ALL */]
    );
  }
  // --------------------------------------------------
  // Internal helpers
  // --------------------------------------------------
  currentState() {
    return this.messageService.getCurrentSongState();
  }
  currentBroadcastEntry() {
    const entryId = this.currentState().song?.entryId;
    return entryId ? this.findEntry(this.broadcastSetlistSubject.value, entryId) : null;
  }
  findEntry(setlist, entryId) {
    for (const section of setlist.sections) {
      const song = section.songs.find((entry) => entry.entryId === entryId);
      if (song) {
        return { section, song };
      }
    }
    return null;
  }
  transpose(key, step) {
    const index = MUSICAL_KEYS.indexOf(key);
    if (index < 0) {
      return null;
    }
    return MUSICAL_KEYS[(index + step + MUSICAL_KEYS.length) % MUSICAL_KEYS.length];
  }
  patchLiveSong(entryId, liveKey) {
    const live = this.broadcastSetlistSubject.value;
    const sections2 = live.sections.map((section) => ({
      ...section,
      songs: section.songs.map(
        (song) => song.entryId === entryId ? {
          ...song,
          liveKey,
          keys: [liveKey]
        } : song
      )
    }));
    this.broadcastSetlistSubject.next(this.normalize({ ...live, sections: sections2 }));
  }
  commit(map) {
    this.setlistsSubject.next(map);
    this.recomputeActiveSetlist();
    this.setlistsLocalSubject.next(map);
  }
  recomputeActiveSetlist() {
    const activeId = this.activeSetlistIdSubject.value;
    const active = activeId ? this.setlistsSubject.value[activeId] : null;
    this.activeSetlistSubject.next(active ?? this.emptySetlist());
  }
  normalize(raw) {
    const sourceSections = raw.sections ?? (raw.songs?.length ? [
      {
        id: `${raw.id}_section`,
        name: "Setlist",
        songs: raw.songs
      }
    ] : []);
    const sections2 = sourceSections.map((section) => ({
      ...section,
      songs: (section.songs ?? []).map((song, index) => {
        const plannedKey = song.plannedKey ?? song.keys?.[0] ?? "C";
        const liveKey = song.liveKey ?? song.keys?.[0] ?? plannedKey;
        return {
          ...song,
          entryId: song.entryId ?? `${raw.id}_${section.id}_${song.id}_${index}`,
          plannedKey,
          liveKey,
          keys: [liveKey],
          kind: song.kind ?? "song",
          steps: song.steps ?? (song.structure ?? []).map((label, i) => ({
            id: `${song.entryId ?? song.id}_step_${i}`,
            label,
            instruction: "",
            keyAction: "keep"
          })),
          structure: song.structure ?? []
        };
      })
    }));
    return {
      ...raw,
      date: new Date(raw.date),
      sections: sections2,
      songs: sections2.flatMap((section) => section.songs)
    };
  }
  emptySetlist() {
    return {
      id: "",
      name: "",
      date: /* @__PURE__ */ new Date(),
      sections: [],
      songs: []
    };
  }
  generateId(prefix) {
    return `${prefix}_${Date.now().toString(36)}_` + Math.random().toString(36).slice(2, 8);
  }
  rememberManualKeyOverride() {
    const state = this.currentState();
    const activeStep = state.song?.steps?.find(
      (step) => step.id === state.activeStepId
    );
    const lastKeyMarker = this.appliedSteps.find(
      (value) => value.startsWith("last-key:")
    );
    const affectedIds = /* @__PURE__ */ new Set();
    if (lastKeyMarker) {
      affectedIds.add(lastKeyMarker.slice("last-key:".length));
    }
    if (activeStep && activeStep.keyAction !== "keep") {
      affectedIds.add(activeStep.id);
    }
    for (const id2 of affectedIds) {
      const marker = `key-override:${id2}`;
      if (!this.appliedSteps.includes(marker)) {
        this.appliedSteps.push(marker);
      }
    }
  }
  rememberAutomaticKey(stepId) {
    this.appliedSteps = this.appliedSteps.filter(
      (value) => !value.startsWith("last-key:")
    );
    this.appliedSteps.push(`last-key:${stepId}`);
    if (!this.appliedSteps.includes(stepId)) {
      this.appliedSteps.push(stepId);
    }
  }
  holdOutputForLeaderSong(nextPlaybackId, previousOutput) {
    const output = previousOutput ?? activeProjectionSelection(this.snapshot())?.state ?? this.currentState();
    if (output.song && output.projection && !output.isPrayer) {
      this.projectionSelection$.next({
        basePlaybackId: nextPlaybackId,
        state: structuredClone(output),
        awaitingLeader: true
      });
    } else {
      this.projectionSelection$.next(null);
    }
  }
};
SongService = __decorateClass([
  Injectable2({
    providedIn: "root"
  })
], SongService);

// tests/service-regression.ts
var checks = 0;
var check = (label, test) => {
  test();
  checks++;
  console.log("PASS", label);
};
var messages = new MessageService();
var songs = new SongService(messages);
var cues = [];
messages.messagesLocal$.subscribe((m) => cues.push(m));
var id = songs.createFromTemplate("Sunday", "sunday");
var list = songs.snapshot().setlist;
var saved;
songs.setlists$.subscribe((map) => saved = map);
var sections = saved[id].sections;
var worship = sections[1].id;
var minister = sections[2].id;
check(
  "Template has sections and exactly one minister prayer",
  () => assert.deepEqual(
    sections.map((s) => s.songs.length),
    [0, 0, 1]
  )
);
songs.addSong(id, worship, {
  title: "Opening",
  key: "C",
  notes: "Mellow throughout",
  structure: ["Verse 1", "Chorus"]
});
songs.addSong(id, worship, { title: "Second", key: "C" });
songs.addSong(id, worship, { title: "Different", key: "D" });
songs.addSong(id, minister, { title: "Invitation", key: "F" });
var opening = saved[id].songs[0].entryId;
songs.updateSong(id, opening, {
  steps: [
    { id: "v1", label: "Verse 1", instruction: "Build", keyAction: "up" },
    { id: "v2", label: "Chorus", instruction: "Mellow", keyAction: "keep" }
  ]
});
songs.setBroadcastSetlist(id);
check(
  "Broadcast starts first song",
  () => assert.equal(songs.activeEntryId, opening)
);
songs.transposeCurrent(1);
check(
  "Linked transpose stops at first different key",
  () => assert.deepEqual(
    songs.snapshot().setlist.songs.slice(0, 3).map((s) => s.liveKey),
    ["C#", "C#", "D"]
  )
);
songs.setDirectKey("C");
check(
  "Direct key only changes current entry",
  () => assert.equal(songs.snapshot().setlist.songs[1].liveKey, "C#")
);
var before = cues.length;
songs.setDirectKey("C");
check("Same key flashes again", () => assert.equal(cues.length, before + 1));
songs.activateStep("v1");
check("Step transposes and selects instruction", () => {
  assert.equal(messages.getCurrentSongState().currentKey, "C#");
  assert.equal(messages.getCurrentSongState().stepInstruction, "Build");
});
var stepCueCount = cues.length;
songs.activateStep("v1");
check("Repeat step flashes but does not transpose twice", () => {
  assert.equal(messages.getCurrentSongState().currentKey, "C#");
  assert.equal(cues.length, stepCueCount + 1);
});
songs.activateStep("v2");
songs.activateStep("v1");
check(
  "Returning to step in same song visit does not compound transpose",
  () => assert.equal(messages.getCurrentSongState().currentKey, "C#")
);
var remoteMessages = new MessageService();
var remoteSongs = new SongService(remoteMessages);
var outbound = 0;
remoteSongs.liveLocal$.subscribe(() => outbound++);
remoteMessages.messagesLocal$.subscribe(() => outbound++);
remoteSongs.setSetlistsFromRemote(JSON.parse(JSON.stringify(saved)));
remoteSongs.ingestLive(JSON.parse(JSON.stringify(songs.snapshot())));
check("Remote hydration never echoes changes", () => assert.equal(outbound, 0));
remoteSongs.activateStep("v1");
check(
  "Step deduplication survives reconnect",
  () => assert.equal(remoteMessages.getCurrentSongState().currentKey, "C#")
);
songs.updateSong(id, opening, { title: "Draft title", notes: "Draft notes" });
check(
  "Draft edits do not leak to broadcast",
  () => assert.equal(songs.snapshot().setlist.songs[0].title, "Opening")
);
songs.setBroadcastSetlist(id);
check("Apply changes retains current song and live key", () => {
  assert.equal(songs.activeEntryId, opening);
  assert.equal(messages.getCurrentSongState().currentKey, "C#");
  assert.equal(messages.getCurrentSongState().song?.title, "Draft title");
});
songs.leaveSetlist();
songs.setDirectKey("G");
check("Leave retains place; free key does not overwrite saved song", () => {
  assert.equal(songs.snapshot().setlist.id, "");
  assert.equal(saved[id].songs[0].liveKey, "C#");
  assert.ok(songs.suspended);
});
songs.resumeSetlist();
check("Resume restores last position and live snapshot", () => {
  assert.equal(songs.activeEntryId, opening);
  assert.equal(messages.getCurrentSongState().currentKey, "C#");
});
songs.activateStep("v1");
check(
  "Resume retains applied relative actions",
  () => assert.equal(messages.getCurrentSongState().currentKey, "C#")
);
var prayer = saved[id].sections[2].songs[0].entryId;
songs.selectEntry(prayer);
check("Prayer uses following song key without advancing service item", () => {
  assert.equal(songs.activeEntryId, prayer);
  assert.equal(messages.getCurrentSongState().currentKey, "F");
  assert.equal(messages.getCurrentSongState().isPrayer, true);
  assert.equal(songs.getNextSong()?.title, "Invitation");
});
songs.setNext(opening);
check("Prayer key follows a changed Up Next override", () => {
  assert.equal(messages.getCurrentSongState().currentKey, "C#");
});
songs.setNext(null);
check("Clearing the override restores the natural prayer accompaniment", () => {
  assert.equal(messages.getCurrentSongState().currentKey, "F");
});
check(
  "Minister prayer turns yellow",
  () => assert.equal(songs.invitation$.value.stage, "prepare")
);
songs.holdInvitation();
songs.nextEntry();
check("Technical hold masks come stage until explicit continuation", () => {
  assert.equal(songs.invitation$.value.stage, "come");
  assert.equal(songs.invitation$.value.hold, true);
});
songs.continueInvitation();
check(
  "Leader cannot continue unresolved hold",
  () => assert.equal(songs.invitation$.value.hold, true)
);
songs.resolveInvitationIssue();
check(
  "Resolved issue remains held",
  () => assert.equal(songs.invitation$.value.hold, true)
);
songs.continueInvitation();
check("Explicit continue restores come stage", () => {
  assert.equal(songs.invitation$.value.hold, false);
  assert.equal(songs.invitation$.value.stage, "come");
});
songs.previousEntry();
check(
  "Backward song navigation does not retract invitation",
  () => assert.equal(songs.invitation$.value.stage, "come")
);
songs.resetInvitation();
songs.removeSong(id, prayer);
songs.setBroadcastSetlist(id);
songs.selectEntry(saved[id].sections[2].songs[0].entryId);
check(
  "Removed prayer permits direct green invitation",
  () => assert.equal(songs.invitation$.value.stage, "come")
);
songs.saveTemplate("My outline", id);
var template = Object.values(songs.templates$.value)[0];
check(
  "Custom template stores sections only",
  () => assert.ok(template.sections.every((s) => !("songs" in s)))
);
var nextId = songs.createFromTemplate("Next week", template.id);
check(
  "New template instance inserts minister prayer",
  () => assert.equal(saved[nextId].sections[2].songs[0].kind, "prayer")
);
songs.shareSetlistWithProjection(id);
songs.finishService();
check("End clears live and suspended state; keeps saved setlists", () => {
  assert.equal(songs.snapshot().setlist.id, "");
  assert.equal(songs.suspended, null);
  assert.ok(saved[id]);
  assert.equal(songs.invitation$.value.stage, "waiting");
});
songs.prayerNow();
check("Unplanned prayer retains live key and has no pretend song", () => {
  assert.equal(messages.getCurrentSongState().isPrayer, true);
  assert.equal(messages.getCurrentSongState().song, null);
});
console.log(`${checks} regression checks passed`);
