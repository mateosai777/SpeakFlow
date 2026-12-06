/**
 * Streak reminders without a push server.
 *
 * Honest limitation: a PWA without a backend cannot wake a closed browser. This
 * module therefore (a) shows an in-app banner once the day is at risk, and
 * (b) fires a local Notification when the app is open and permission exists.
 * That is enough to protect the habit on the days the user actually opens the app.
 */

export interface ReminderInput {
  streakDays: number;
  minutesToday: number;
  now?: Date;
  /** Hour from which the day counts as "at risk" (default 18:00). */
  fromHour?: number;
}

export interface ReminderState {
  atRisk: boolean;
  messagePl: string;
  messageEn: string;
}

export function getStreakReminder({
  streakDays,
  minutesToday,
  now = new Date(),
  fromHour = 18
}: ReminderInput): ReminderState {
  const atRisk = streakDays > 0 && minutesToday <= 0 && now.getHours() >= fromHour;
  return {
    atRisk,
    messagePl: atRisk
      ? `Twoja seria ${streakDays} dni jest zagrożona — 12 minut i zostaje.`
      : '',
    messageEn: atRisk
      ? `Your ${streakDays}-day streak is at risk — 12 minutes keeps it alive.`
      : ''
  };
}

export function notificationsSupported(): boolean {
  return typeof window !== 'undefined' && 'Notification' in window;
}

export function notificationPermission(): NotificationPermission | 'unsupported' {
  if (!notificationsSupported()) return 'unsupported';
  return Notification.permission;
}

export async function requestNotificationPermission(): Promise<boolean> {
  if (!notificationsSupported()) return false;
  if (Notification.permission === 'granted') return true;
  if (Notification.permission === 'denied') return false;
  try {
    const result = await Notification.requestPermission();
    return result === 'granted';
  } catch {
    return false;
  }
}

export function showStreakNotification(streakDays: number, isEn = false): void {
  if (!notificationsSupported() || Notification.permission !== 'granted') return;
  try {
    new Notification(isEn ? 'SpeakFlow — streak at risk' : 'SpeakFlow — seria zagrożona', {
      body: isEn
        ? `Your ${streakDays}-day streak is at risk. 12 minutes keeps it alive.`
        : `Twoja seria ${streakDays} dni jest zagrożona. 12 minut i zostaje.`,
      tag: 'speakflow-streak',
      icon: '/pwa-192x192.png'
    });
  } catch {
    // Some browsers require a service worker registration; banner still shows.
  }
}
