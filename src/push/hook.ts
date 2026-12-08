import { onAuthStateChanged } from 'firebase/auth';
import { auth } from '../firebase/app';
import { registerBeforeSignOut } from '../firebase/session';

// Kept tiny and loaded at boot: the messaging SDK is only fetched when this browser actually has push on.
const PUSH_UID_KEY = 'jb.pushUid';

registerBeforeSignOut(async () => {
  const uid = localStorage.getItem(PUSH_UID_KEY);
  if (!uid) return;
  const { disablePush } = await import('./push');
  await disablePush(uid);
});

onAuthStateChanged(auth, (user) => {
  const owner = localStorage.getItem(PUSH_UID_KEY);
  if (!owner || !user) return;
  if (owner !== user.uid) {
    // Someone else signed in here without a clean sign-out: stop the previous account's
    // notifications from arriving on this browser. Their device doc goes stale and the
    // reminder worker deletes it on the next UNREGISTERED answer from FCM.
    void import('./push').then((m) => m.dropForeignToken());
    return;
  }
  void import('./push').then((m) => m.listenInForeground());
});
