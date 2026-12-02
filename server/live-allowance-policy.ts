import { LIVE_VOICE_FREE_DAILY_SECONDS, LIVE_VOICE_MAX_SECONDS, type LiveVoiceAccess } from "../shared/realtime";

export class LiveAllowanceError extends Error {
  constructor(public status: number, public code: string, message: string, public access?: LiveVoiceAccess) {
    super(message);
  }
}
type VoiceReservation = {
  startedAt: Date;
  endedAt: Date | null;
  expiresAt: Date;
  chargedSeconds: number | null;
  maxSeconds: number;
};

// Newest first. Keep the same budget until there has been a full 24-hour
// gap since the last use, rather than individually expiring older seconds.
export function rollingVoiceUsage(rows: VoiceReservation[], now: Date) {
  let used = 0;
  let lastUsedAt: Date | null = null;
  let newerStartedAt: Date | null = null;
  for (const row of rows) {
    if (row.chargedSeconds === 0) continue; // Failed connections never move the reset.
    const endedAt = row.endedAt ?? row.expiresAt;
    if (!lastUsedAt) {
      lastUsedAt = endedAt;
      if (now.getTime() >= endedAt.getTime() + 86400000) return { used: 0, lastUsedAt };
    } else if (newerStartedAt!.getTime() >= endedAt.getTime() + 86400000) {
      break;
    }
    used += row.chargedSeconds ?? row.maxSeconds;
    newerStartedAt = row.startedAt;
    if (used >= LIVE_VOICE_FREE_DAILY_SECONDS) break;
  }
  return { used, lastUsedAt };
}
export function voiceAccess(isPremium: boolean, used: number, now: Date, lastUsedAt: Date | null = null): LiveVoiceAccess {
  const reset = lastUsedAt ? new Date(lastUsedAt.getTime() + 86400000) : null;
  const waitingForReset = reset !== null && now.getTime() < reset.getTime();
  const remainingSeconds = Math.max(0, LIVE_VOICE_FREE_DAILY_SECONDS - (waitingForReset ? used : 0));
  const maxSeconds = isPremium ? LIVE_VOICE_MAX_SECONDS : remainingSeconds;
  return { allowed: maxSeconds > 0, isPremium, remainingSeconds,
    dailySeconds: LIVE_VOICE_FREE_DAILY_SECONDS, maxSeconds,
    resetsAt: waitingForReset ? reset.toISOString() : null, lastUsedAt: lastUsedAt?.toISOString() ?? null };
}
export function chargedVoiceSeconds(maxSeconds: number, connectedAt: Date | null, endedAt: Date) {
  return connectedAt ? Math.min(maxSeconds, Math.max(0, Math.ceil((endedAt.getTime() - connectedAt.getTime()) / 1000))) : 0;
}
