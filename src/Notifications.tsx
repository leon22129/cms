import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { createPortal } from 'react-dom';
import { Bell, X } from 'lucide-react';
import type { NotificationsResponse, UserNotification } from '../shared/types';
import { formatInZone } from '../shared/time';
import { dailyReminders, reminderBidLink, reminderCalendarLink } from '../shared/daily-reminders';
import { api, queryString } from './api';
import { useAuth, useCurrentTime, useData, useTimeZone } from './hooks';
import { Empty, ErrorState, Loading } from './components';
import './notifications.css';

type BrowserNotificationPermission = NotificationPermission | 'unsupported';

const browserNotificationLimit = 200;
const browserNotificationStorageKey = (userId: string) =>
  `workspace.browser-notifications.${userId}`;

function supportsBrowserNotifications() {
  return typeof window !== 'undefined' && 'Notification' in window;
}

function browserNotificationPermission(): BrowserNotificationPermission {
  return supportsBrowserNotifications() ? Notification.permission : 'unsupported';
}

function readBrowserNotificationIds(key: string) {
  try {
    const parsed = JSON.parse(localStorage.getItem(key) || '[]');
    return new Set(Array.isArray(parsed) ? parsed.filter((id) => typeof id === 'string') : []);
  } catch {
    return new Set<string>();
  }
}

function rememberBrowserNotificationIds(key: string, ids: string[]) {
  const next = readBrowserNotificationIds(key);
  for (const id of ids) next.add(id);
  const recent = [...next].slice(-browserNotificationLimit);
  try {
    localStorage.setItem(key, JSON.stringify(recent));
  } catch {
    // Browser notifications still work when storage is unavailable; duplicates may reappear after reload.
  }
  return new Set(recent);
}

function browserNotificationBody(message: string) {
  const body = message.trim().replace(/\n{3,}/g, '\n\n');
  return body.length > 260 ? `${body.slice(0, 257)}...` : body;
}

function notificationDestination(notification: UserNotification) {
  if (notification.reminderDate) return reminderBidLink(notification.reminderDate);
  return notification.jobId ? '/jobs' : '/financial';
}

export function Notifications() {
  const { user } = useAuth();
  const timeZone = useTimeZone();
  const now = useCurrentTime();
  const { data, loading, error, retry } = useData<NotificationsResponse>(
    `/notifications${queryString({ timeZone })}`,
  );
  const refresh = useRef(retry);
  refresh.current = retry;
  const [open, setOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [browserPermission, setBrowserPermission] = useState<BrowserNotificationPermission>(() =>
    browserNotificationPermission(),
  );
  const [browserPermissionBusy, setBrowserPermissionBusy] = useState(false);
  const [actionError, setActionError] = useState('');
  const busy = useRef(false);
  const browserNotified = useRef<Set<string>>(new Set());
  const container = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const closeButton = useRef<HTMLButtonElement>(null);
  const navigate = useNavigate();
  const browserStorageKey = user ? browserNotificationStorageKey(user.id) : '';
  const unread = data?.unreadCount ?? 0;
  const latest = dailyReminders(now, timeZone).at(-1);
  const daily = data?.items.find(
    (item) =>
      !item.readAt && item.reminderDate === latest?.date && item.reminderPeriod === latest?.period,
  );
  const reminderSlot = document.getElementById('daily-reminder-slot');

  useEffect(() => {
    const update = () => {
      refresh.current();
    };
    const timer = setInterval(update, 15_000);
    window.addEventListener('focus', update);
    document.addEventListener('visibilitychange', update);
    return () => {
      clearInterval(timer);
      window.removeEventListener('focus', update);
      document.removeEventListener('visibilitychange', update);
    };
  }, []);

  useEffect(() => {
    browserNotified.current = browserStorageKey
      ? readBrowserNotificationIds(browserStorageKey)
      : new Set();
  }, [browserStorageKey]);

  useEffect(() => {
    const update = () => setBrowserPermission(browserNotificationPermission());
    window.addEventListener('focus', update);
    document.addEventListener('visibilitychange', update);
    return () => {
      window.removeEventListener('focus', update);
      document.removeEventListener('visibilitychange', update);
    };
  }, []);

  useEffect(() => {
    if (!open) return;
    closeButton.current?.focus();
    const outside = (event: Event) => {
      if (!container.current?.contains(event.target as Node)) setOpen(false);
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setOpen(false);
        trigger.current?.focus();
      }
    };
    document.addEventListener('pointerdown', outside);
    document.addEventListener('focusin', outside);
    document.addEventListener('keydown', escape);
    return () => {
      document.removeEventListener('pointerdown', outside);
      document.removeEventListener('focusin', outside);
      document.removeEventListener('keydown', escape);
    };
  }, [open]);

  async function requestBrowserNotifications() {
    if (!supportsBrowserNotifications() || browserPermissionBusy) return;
    setBrowserPermissionBusy(true);
    try {
      setBrowserPermission(await Notification.requestPermission());
    } finally {
      setBrowserPermissionBusy(false);
    }
  }

  async function markRead(notification?: UserNotification, destination?: string) {
    if (busy.current) return;
    busy.current = true;
    setSaving(true);
    setActionError('');
    try {
      if (!notification || !notification.readAt) {
        await api(
          notification ? `/notifications/${notification.id}/read` : '/notifications/read-all',
          {
            method: 'POST',
            body: JSON.stringify({}),
          },
        );
      }
      retry();
      if (notification) {
        setOpen(false);
        if (open) trigger.current?.focus();
        const target = destination ?? (notification.jobId ? '/jobs' : '/financial');
        if (target) navigate(target);
      }
    } catch (e) {
      setActionError((e as Error).message);
    } finally {
      busy.current = false;
      setSaving(false);
    }
  }

  useEffect(() => {
    if (
      !data?.items.length ||
      browserPermission !== 'granted' ||
      !browserStorageKey ||
      !supportsBrowserNotifications()
    )
      return;
    const fresh = data.items
      .filter(
        (notification) => !notification.readAt && !browserNotified.current.has(notification.id),
      )
      .sort(
        (a, b) =>
          new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime() ||
          a.id.localeCompare(b.id),
      );
    if (!fresh.length) return;
    const shown: string[] = [];
    for (const notification of fresh) {
      try {
        const desktop = new Notification(notification.title, {
          body: browserNotificationBody(notification.message),
          icon: '/favicon.svg',
          badge: '/favicon.svg',
          tag: notification.id,
        });
        desktop.onclick = () => {
          desktop.close();
          window.focus();
          void markRead(notification, notificationDestination(notification));
        };
        shown.push(notification.id);
      } catch {
        setBrowserPermission(browserNotificationPermission());
        break;
      }
    }
    if (shown.length)
      browserNotified.current = rememberBrowserNotificationIds(browserStorageKey, shown);
  }, [browserPermission, browserStorageKey, data]);

  return (
    <div className="notifications" ref={container}>
      {daily?.reminderDate &&
        reminderSlot &&
        createPortal(
          <section className="daily-work-reminder" aria-label="Daily update reminder">
            <Bell size={20} aria-hidden="true" />
            <div className="daily-work-reminder-copy">
              <strong>{daily.title}</strong>
              <p>{daily.message}</p>
            </div>
            <div className="daily-work-reminder-actions">
              <button
                type="button"
                className="btn btn-primary btn-small"
                disabled={saving}
                onClick={() => void markRead(daily, reminderBidLink(daily.reminderDate!))}
              >
                Add bid counts
              </button>
              <button
                type="button"
                className="btn btn-secondary btn-small"
                disabled={saving}
                onClick={() => void markRead(daily, reminderCalendarLink(daily.reminderDate!))}
              >
                Add interview
              </button>
            </div>
            <button
              type="button"
              className="icon-button"
              aria-label="Dismiss daily reminder"
              disabled={saving}
              onClick={() => void markRead(daily, '')}
            >
              <X size={16} />
            </button>
            {actionError && (
              <p className="form-error" role="alert">
                {actionError}
              </p>
            )}
          </section>,
          reminderSlot,
        )}
      <button
        ref={trigger}
        type="button"
        className="icon-button notification-trigger"
        aria-label={unread ? `Notifications, ${unread} unread` : 'Notifications'}
        title="Notifications"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls="notifications-panel"
        onClick={() => {
          setOpen(!open);
          if (!open) retry();
        }}
      >
        <Bell size={20} aria-hidden="true" />
        {unread > 0 && (
          <span className="notification-count" aria-hidden="true">
            {unread > 99 ? '99+' : unread}
          </span>
        )}
      </button>
      {open && (
        <section
          id="notifications-panel"
          className="notifications-panel"
          role="dialog"
          aria-label="Notifications"
        >
          <div className="notifications-heading">
            <div>
              <h2>Notifications</h2>
              <small>{unread} unread</small>
            </div>
            <button
              ref={closeButton}
              type="button"
              className="icon-button"
              aria-label="Close notifications"
              onClick={() => {
                setOpen(false);
                trigger.current?.focus();
              }}
            >
              <X size={18} />
            </button>
          </div>
          {browserPermission === 'default' && (
            <button
              type="button"
              className="btn btn-secondary btn-small notifications-browser-alerts"
              disabled={browserPermissionBusy}
              onClick={() => void requestBrowserNotifications()}
            >
              <Bell size={14} aria-hidden="true" /> Enable browser alerts
            </button>
          )}
          {unread > 0 && (
            <button
              type="button"
              className="text-link notifications-read-all"
              disabled={saving}
              onClick={() => void markRead()}
            >
              Mark all as read
            </button>
          )}
          {actionError && (
            <p className="form-error" role="alert">
              {actionError}
            </p>
          )}
          {error ? (
            <ErrorState message={error} retry={retry} />
          ) : !data && loading ? (
            <Loading />
          ) : !data?.items.length ? (
            <Empty
              title="No notifications yet"
              description="Daily reminders and payment decisions will appear here."
            />
          ) : (
            <ul className="notifications-list">
              {data.items.map((notification) => (
                <li key={notification.id}>
                  {notification.reminderDate ? (
                    <div className={`notification-item ${notification.readAt ? '' : 'is-unread'}`}>
                      <strong>{notification.title}</strong>
                      {!notification.readAt && <span className="notification-unread">Unread</span>}
                      <p>{notification.message}</p>
                      <small>
                        {formatInZone(notification.createdAt, timeZone, {
                          dateStyle: 'medium',
                          timeStyle: 'short',
                        })}
                      </small>
                      <div className="daily-work-reminder-actions">
                        <button
                          type="button"
                          className="text-link"
                          disabled={saving}
                          onClick={() =>
                            void markRead(notification, reminderBidLink(notification.reminderDate!))
                          }
                        >
                          Add bid counts
                        </button>
                        <button
                          type="button"
                          className="text-link"
                          disabled={saving}
                          onClick={() =>
                            void markRead(
                              notification,
                              reminderCalendarLink(notification.reminderDate!),
                            )
                          }
                        >
                          Add interview
                        </button>
                      </div>
                    </div>
                  ) : (
                    <button
                      type="button"
                      className={`notification-item ${notification.readAt ? '' : 'is-unread'}`}
                      disabled={saving}
                      onClick={() =>
                        void markRead(notification, notificationDestination(notification))
                      }
                    >
                      <strong>{notification.title}</strong>
                      {!notification.readAt && <span className="notification-unread">Unread</span>}
                      <p>{notification.message}</p>
                      <small>
                        {formatInZone(notification.createdAt, timeZone, {
                          dateStyle: 'medium',
                          timeStyle: 'short',
                        })}
                      </small>
                      <span className="notification-open">
                        {notification.jobId ? 'View job payments' : 'View payment request'}
                      </span>
                    </button>
                  )}
                </li>
              ))}
            </ul>
          )}
        </section>
      )}
    </div>
  );
}
