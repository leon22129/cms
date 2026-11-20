import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Bell, X } from 'lucide-react';
import type { NotificationsResponse, UserNotification } from '../shared/types';
import { formatInZone } from '../shared/time';
import { api, refreshData } from './api';
import { useData, useTimeZone } from './hooks';
import { Empty, ErrorState, Loading } from './components';
import './notifications.css';

export function Notifications() {
  const { data, loading, error, retry } = useData<NotificationsResponse>('/notifications');
  const refresh = useRef(retry);
  refresh.current = retry;
  const [open, setOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [actionError, setActionError] = useState('');
  const busy = useRef(false);
  const container = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const closeButton = useRef<HTMLButtonElement>(null);
  const navigate = useNavigate();
  const timeZone = useTimeZone();
  const unread = data?.unreadCount ?? 0;

  useEffect(() => {
    const update = () => {
      if (document.visibilityState === 'visible') refresh.current();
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

  async function markRead(notification?: UserNotification) {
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
      refreshData();
      if (notification) {
        setOpen(false);
        trigger.current?.focus();
        navigate(notification.jobId ? '/jobs' : '/financial');
      }
    } catch (e) {
      setActionError((e as Error).message);
    } finally {
      busy.current = false;
      setSaving(false);
    }
  }

  return (
    <div className="notifications" ref={container}>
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
            <Empty title="No notifications yet" description="Payment decisions will appear here." />
          ) : (
            <ul className="notifications-list">
              {data.items.map((notification) => (
                <li key={notification.id}>
                  <button
                    type="button"
                    className={`notification-item ${notification.readAt ? '' : 'is-unread'}`}
                    disabled={saving}
                    onClick={() => void markRead(notification)}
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
                </li>
              ))}
            </ul>
          )}
        </section>
      )}
    </div>
  );
}
