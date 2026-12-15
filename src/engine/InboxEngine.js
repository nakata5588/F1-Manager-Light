// src/engine/InboxEngine.js
// Daily inbox sync: posts the deadline reminders that are due (empty race
// seat before a Grand Prix, contracts and sponsor deals ending, next car not
// started) and keeps the inbox to its last 200 messages.
import { applyDeadlineReminders } from "../domain/advanceStops.js";

export function syncInbox(gs) {
  const withReminders = gs?.team ? applyDeadlineReminders(gs) : gs;
  const next = { ...withReminders };
  next.inbox = Array.isArray(withReminders?.inbox) ? withReminders.inbox.slice(0, 200) : [];
  return next;
}
