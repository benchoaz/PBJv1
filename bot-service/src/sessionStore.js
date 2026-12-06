const DEFAULT_LOCK_MS = (Number(process.env.SESSION_LOCK_MINUTES) || 20) * 60 * 1000;

const sessions = new Map();

/**
 * Retrieve or initialize a Telegram user's session, enforcing idle auto-lock.
 */
function getSession(telegramId) {
  const key = String(telegramId);
  let sess = sessions.get(key);
  if (!sess) {
    sess = {
      telegramId: key,
      unlocked: false,
      authStep: 'CHECK', // CHECK | NEED_BIND | NEED_OTP | NEED_SET_PIN | NEED_PIN | READY
      user: null,
      activeSatkerId: null,
      lastActiveAt: Date.now(),
      draft: null, // Active procurement workflow state
      history: [], // Short multi-turn chat memory for natural AI conversation
    };
    sessions.set(key, sess);
    return sess;
  }

  if (sess.unlocked && Date.now() - sess.lastActiveAt > DEFAULT_LOCK_MS) {
    sess.unlocked = false;
    sess.authStep = 'NEED_RECONNECT_OTP';
  }
  sess.lastActiveAt = Date.now();
  return sess;
}

function lockSession(telegramId) {
  const sess = getSession(telegramId);
  sess.unlocked = false;
  sess.authStep = sess.user ? 'NEED_RECONNECT_OTP' : 'CHECK';
  return sess;
}

module.exports = { getSession, lockSession };
