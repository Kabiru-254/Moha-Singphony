// Generate the production RTDB rules locally. The UID is an identifier, never a credential.
import { readFileSync, writeFileSync } from 'node:fs';
const uid = process.argv[2] || process.env.MUSIFY_ADMIN_UID;
if (!uid || !/^[A-Za-z0-9_-]{16,128}$/.test(uid) || uid.includes('YOUR_'))
  throw Error('Pass your verified Google Firebase UID as argument 1.');
const google =
  "(auth != null && auth.token.firebase.sign_in_provider === 'google.com' && auth.token.email_verified === true)";
const platform = '(' + google + " && auth.uid === '" + uid + "')";
const base = "root.child('musifySpark')";
const reg = base + ".child('registry').child($room)";
const admin =
  '(' +
  google +
  ' && (' +
  platform +
  ' || ' +
  reg +
  ".child('owner').val() === auth.uid))";
const epoch = reg + ".child('epoch').val()";
const open =
  '(' + reg + ".child('paused').val() === false && " + epoch + ' != null)';
const devices = base + ".child('devices').child($room)";
const member =
  '(auth != null && ' +
  open +
  ' && ' +
  devices +
  ".child(auth.uid).child('epoch').val() === " +
  epoch +
  ')';
const roomName = '/^[a-zA-Z0-9_-]{1,80}$/';
const key = 'newData.val().matches(/^[A-Z2-9]{12}$/)';
const roomValid =
  'newData.isString() && newData.val().matches(' + roomName + ')';
const label =
  'newData.isString() && newData.val().length > 0 && newData.val().length <= 48';
const slot =
  'newData.parent().parent()' +
  ".child('slots').child(newData.child('owner').val()).child(newData.child('slot').val())";
const reserved =
  "$room === 'moha-kikuyu' || root.child('musifyV2/rooms').child($room).exists() || root.child('musifyV2/catalogues').child($room).exists()";
const exact = (keys, checks, guard = 'true') => ({
  '.validate':
    'newData.hasChildren(' +
    JSON.stringify(keys).replaceAll('"', "'") +
    ') && (' +
    guard +
    ')',
  ...Object.fromEntries(
    Object.entries(checks).map(([k, test]) => [k, { '.validate': test }]),
  ),
  $other: { '.validate': false },
});
const pairs = base + ".child('pairs').child($room)";
const pair = pairs + ".child(newData.child('pair').val())";
const ticket = base + ".child('tickets').child($uid)";
const nextRoot = 'newData.parent().parent().parent()';
const nextPair =
  nextRoot + ".child('pairs').child($room).child(newData.child('pair').val())";
const registered = "data.exists() && data.child('epoch').val() === " + epoch;
const ownJoin =
  "(auth.uid === $uid && newData.child('via').val() === 'code' && newData.child('proof').isString() && newData.child('proof').val() === " +
  reg +
  ".child('code').val() && !newData.child('pair').exists())";
const paired =
  '(' +
  member +
  " && auth.uid !== $uid && newData.child('via').val() === auth.uid && !newData.child('proof').exists() && newData.child('pair').isString() && " +
  pair +
  ".child('uid').val() === $uid && " +
  pair +
  ".child('at').val() > now-120000 && " +
  pair +
  ".child('epoch').val() === " +
  epoch +
  ' && ' +
  pair +
  ".child('at').val() === " +
  ticket +
  ".child('at').val() && " +
  ticket +
  ".child('room').val() === $room && " +
  ticket +
  ".child('code').val() === newData.child('pair').val() && " +
  pair +
  ".child('label').val() === newData.child('label').val() && !" +
  nextPair +
  '.exists())';
const ctrl = base + ".child('control').child($room).child($epoch)";
const chair = ctrl + ".child('chair')";
const chairId = chair + ".child('uid').val()";
const current =
  '(' +
  chair +
  '.exists() && ' +
  chair +
  ".child('at').val() > now-120000 && " +
  devices +
  '.child(' +
  chairId +
  ").child('epoch').val() === $epoch && " +
  devices +
  '.child(' +
  chairId +
  ").child('at').val() <= " +
  chair +
  ".child('at').val())";
const isChair = '(' + current + ' && ' + chairId + ' === auth.uid)';
const ok = member + ' && $epoch === ' + epoch;
const leader =
  base.replace('musifySpark', 'musifyV2/catalogues') +
  ".child($room).child('leaders').child(newData.child('id').val())";
const profile = {
  id: 'newData.isString() && newData.val().matches(/^[a-zA-Z0-9_-]{1,128}$/)',
  name: 'newData.isString() && newData.val().length <= 80',
  at: 'newData.val() === now',
};
const matches = leader + ".child('name').val() === newData.child('name').val()";
const same =
  "data.child('id').val() === newData.child('id').val() && data.child('name').val() === newData.child('name').val()";

const pending = "data.child('status').val() === 'pending'";
const session =
  "data.child('at').val() > now-120000 && data.child('at').val() >= " +
  devices +
  ".child($uid).child('at').val()";
const access = {
  platform: { '.read': platform },
  slots: {
    $uid: {
      '.read': google + ' && (auth.uid === $uid || ' + platform + ')',
      $slot: {
        '.write':
          google +
          ' && (auth.uid === $uid || ' +
          platform +
          ') && $slot.matches(/^s[1-5]$/) && (!data.exists() || ' +
          base +
          ".child('registry').child(data.val()).child('owner').val() !== $uid)",
        '.validate': roomValid,
      },
    },
  },
  registry: {
    '.indexOn': ['owner'],
    '.read':
      platform +
      ' || (' +
      google +
      " && query.orderByChild === 'owner' && query.equalTo === auth.uid)",
    $room: {
      '.read': admin,
      '.write':
        google +
        ' && newData.exists() && $room.matches(' +
        roomName +
        ') && ((!data.exists() && (' +
        platform +
        ' || (!(' +
        reserved +
        ") && newData.child('owner').val() === auth.uid && newData.child('ownerEmail').val() === auth.token.email))) || (data.exists() && (" +
        platform +
        ' || (' +
        admin +
        " && newData.child('owner').val() === auth.uid && newData.child('ownerEmail').val() === data.child('ownerEmail').val() && newData.child('slot').val() === data.child('slot').val() && data.child('blocked').val() === false && newData.child('blocked').val() === false))))",
      ...exact(
        ['owner', 'slot', 'code', 'epoch', 'paused', 'blocked'],
        {
          owner:
            'newData.isString() && newData.val().matches(/^[A-Za-z0-9_-]{1,128}$/)',
          ownerEmail: 'newData.isString() && newData.val().length <= 320',
          slot: 'newData.isString() && newData.val().matches(/^s[1-5]$/)',
          code: 'newData.isString() && ' + key,
          epoch:
            'newData.isString() && newData.val().matches(/^[a-z0-9-]{36}$/)',
          paused: 'newData.isBoolean()',
          blocked: 'newData.isBoolean()',
        },
        slot +
          ".val() === $room && (newData.child('blocked').val() === false || (" +
          platform +
          " && newData.child('paused').val() === true))",
      ),
      epoch: {
        '.read': 'auth != null',
        '.validate':
          'newData.isString() && newData.val().matches(/^[a-z0-9-]{36}$/)',
      },
      paused: { '.read': 'auth != null', '.validate': 'newData.isBoolean()' },
    },
  },
  devices: {
    $room: {
      '.read': admin,
      $uid: {
        '.read': 'auth != null && auth.uid === $uid',
        '.write':
          'auth != null && ((!newData.exists() && (auth.uid === $uid || ' +
          admin +
          ')) || (newData.exists() && ' +
          open +
          ' && !(' +
          registered +
          ') && (' +
          ownJoin +
          ' || ' +
          paired +
          ')))',
        ...exact(['epoch', 'label', 'via', 'at'], {
          epoch: 'newData.val() === ' + epoch,
          label,
          at: 'newData.val() === now',
          via: 'newData.isString()',
          proof: key,
          pair: 'newData.val().matches(/^[0-9]{6}$/)',
        }),
      },
    },
  },
  tickets: {
    $uid: {
      '.write':
        "auth != null && auth.uid === $uid && newData.exists() && (!data.exists() || data.child('at').val() <= now-5000)",
      ...exact(
        ['at', 'room', 'code'],
        {
          at: 'newData.val() === now',
          room: roomValid,
          code: 'newData.isString() && newData.val().matches(/^[0-9]{6}$/)',
        },
        'newData.parent().parent()' +
          ".child('pairs').child(newData.child('room').val()).child(newData.child('code').val()).child('uid').val() === $uid",
      ),
    },
  },
  pairs: {
    $room: {
      $code: {
        '.read':
          member + " || (auth != null && data.child('uid').val() === auth.uid)",
        '.write':
          "auth != null && $code.matches(/^[0-9]{6}$/) && ((!newData.exists() && (data.child('uid').val() === auth.uid || " +
          member +
          ')) || (newData.exists() && ' +
          open +
          " && (!data.exists() || data.child('at').val() <= now-120000) && newData.child('uid').val() === auth.uid))",
        ...exact(
          ['uid', 'label', 'at', 'epoch'],
          {
            uid: 'newData.val() === auth.uid',
            label,
            at: 'newData.val() === now',
            epoch: 'newData.val() === ' + epoch,
          },
          nextRoot +
            ".child('tickets').child(auth.uid).child('at').val() === now && " +
            nextRoot +
            ".child('tickets').child(auth.uid).child('room').val() === $room && " +
            nextRoot +
            ".child('tickets').child(auth.uid).child('code').val() === $code",
        ),
      },
    },
  },
  control: {
    $room: {
      $epoch: {
        '.read': ok,
        chair: {
          '.write':
            ok +
            ' && ((!newData.exists() && ' +
            isChair +
            ") || (newData.child('uid').val() === auth.uid && (!" +
            current +
            ' || (' +
            isChair +
            ' && ' +
            same +
            '))))',
          ...exact(
            ['uid', 'at', 'id', 'name'],
            { ...profile, uid: 'newData.val() === auth.uid' },
            matches,
          ),
        },
        seats: {
          $uid: {
            '.write':
              ok +
              ' && ((!newData.exists() && (auth.uid === $uid || ' +
              isChair +
              ')) || (newData.exists() && $uid !== ' +
              chairId +
              " && ((auth.uid === $uid && newData.child('status').val() === 'pending' && " +
              current +
              ") || (newData.child('status').val() === 'active' && " +
              session +
              ' && ' +
              same +
              ' && ((' +
              pending +
              ' && ' +
              isChair +
              ") || (auth.uid === $uid && data.child('status').val() === 'active'))))))",
            ...exact(
              ['status', 'at', 'id', 'name'],
              {
                ...profile,
                status:
                  "newData.val() === 'active' || newData.val() === 'pending'",
              },
              matches,
            ),
          },
        },
      },
    },
  },
};
const display = JSON.parse(
  readFileSync(new URL('./display-validation.json', import.meta.url)),
);
const rules = {
  musifySpark: access,
  musifyV2: {
    rooms: {
      $room: {
        '.read': member,
        '.write': member,
        live: { publicDisplay: display },
      },
    },
    catalogues: { $room: { '.read': member, '.write': member } },
  },
};
writeFileSync(
  new URL('../database.spark.rules.json', import.meta.url),
  JSON.stringify({ rules }, null, 2) + '\n',
);
console.log(
  'Generated database.spark.rules.json for Musify Spark. No deployment performed.',
);
