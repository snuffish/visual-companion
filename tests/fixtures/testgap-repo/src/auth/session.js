const TTL_MS = 30 * 60 * 1000;

export function startSession(userId, now = Date.now()) {
  return { userId, expiresAt: now + TTL_MS };
}

export function isExpired(session, now = Date.now()) {
  return now >= session.expiresAt;
}

export function refresh(session, now = Date.now()) {
  if (isExpired(session, now)) return null;
  return { ...session, expiresAt: now + TTL_MS };
}
