export const ACTIVE_VOICE_STATUSES = [
  "placing",
  "queued",
  "initiated",
  "ringing",
  "in-progress",
  "call-disconnected",
  "scheduled",
  "rescheduled",
] as const;

export function voiceCallIsActive(status?: string | null): boolean {
  return Boolean(status && (ACTIVE_VOICE_STATUSES as readonly string[]).includes(status));
}
