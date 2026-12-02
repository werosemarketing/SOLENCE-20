import { LIVE_VOICE_FREE_DAILY_SECONDS, LIVE_VOICE_MAX_SECONDS, type LiveVoiceAccess } from "../shared/realtime";

export class LiveAllowanceError extends Error {
  constructor(public status: number, public code: string, message: string, public access?: LiveVoiceAccess) {
    super(message);
  }
}
export function dailyVoiceWindow(now: Date) {
  const start = new Date(now);
  start.setUTCHours(0, 0, 0, 0);
  return { start, reset: new Date(start.getTime() + 86400000) };
}
export function voiceAccess(isPremium: boolean, used: number, now: Date): LiveVoiceAccess {
  const { reset } = dailyVoiceWindow(now);
  const remainingSeconds = Math.max(0, LIVE_VOICE_FREE_DAILY_SECONDS - used);
  const maxSeconds = isPremium ? LIVE_VOICE_MAX_SECONDS :
    Math.min(remainingSeconds, Math.floor((reset.getTime() - now.getTime()) / 1000));
  return { allowed: maxSeconds > 0, isPremium, remainingSeconds,
    dailySeconds: LIVE_VOICE_FREE_DAILY_SECONDS, maxSeconds, resetsAt: reset.toISOString() };
}
export function chargedVoiceSeconds(maxSeconds: number, connectedAt: Date | null, endedAt: Date) {
  return connectedAt ? Math.min(maxSeconds, Math.max(0, Math.ceil((endedAt.getTime() - connectedAt.getTime()) / 1000))) : 0;
}
