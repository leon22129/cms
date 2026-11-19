import { useId, useLayoutEffect, useRef, useState, type ButtonHTMLAttributes } from 'react';
import { createPortal } from 'react-dom';
import { Link } from 'react-router-dom';
import {
  CalendarDays,
  Building2,
  CircleX,
  ClipboardList,
  Clock3,
  Pencil,
  UserRound,
  UsersRound,
  Video,
  X,
} from 'lucide-react';
import type { Interview } from '../shared/types';
import { interviewHandlerName } from '../shared/interviews';
import { api, refreshData } from './api';
import { useToast } from './hooks';
import type { CalendarColor } from '../shared/calendar-colors';
import { calendarColorStyle } from './calendar-colors';
import { dateInZone, formatInZone } from '../shared/time';
import { interviewEnd } from '../shared/calendar';
import { Avatar, Badge, MeetingLink } from './components';
import './interview-popover.css';

export type InterviewEventPanel = {
  kind: 'details' | 'menu';
  interview: Interview;
  anchor: HTMLButtonElement;
  point?: { x: number; y: number };
};
export type InterviewEventActions = (
  interview: Interview,
) => Pick<
  ButtonHTMLAttributes<HTMLButtonElement>,
  'onClick' | 'onContextMenu' | 'onKeyDown' | 'aria-haspopup' | 'aria-expanded'
>;

export function InterviewEventPopover({
  panel,
  timeZone,
  color,
  onClose,
  onEdit,
}: {
  panel: InterviewEventPanel;
  timeZone: string;
  color?: CalendarColor;
  onClose: () => void;
  onEdit: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const id = useId();
  const isMenu = panel.kind === 'menu';
  const [failing, setFailing] = useState(false);
  const [error, setError] = useState('');
  const toast = useToast();
  const markFailed = async () => {
    setFailing(true);
    setError('');
    try {
      await api(`/interviews/${panel.interview.id}/status`, {
        method: 'PATCH',
        body: JSON.stringify({ status: 'FAILED' }),
      });
      onClose();
      refreshData();
      toast('Interview marked as failed.');
    } catch (error) {
      setError((error as Error).message);
    } finally {
      setFailing(false);
    }
  };
  useLayoutEffect(() => {
    const element = ref.current!;
    const anchor = panel.anchor;
    const position = () => {
      const bounds = anchor.getBoundingClientRect();
      const { width, height } = element.getBoundingClientRect();
      const margin = 12;
      const x =
        panel.point?.x ??
        (bounds.right + width + margin * 2 <= window.innerWidth
          ? bounds.right + margin
          : bounds.left - width - margin);
      const y =
        !isMenu && window.innerWidth <= 600
          ? window.innerHeight - height - margin
          : (panel.point?.y ?? bounds.top);
      element.style.left = `${Math.max(margin, Math.min(x, window.innerWidth - width - margin))}px`;
      element.style.top = `${Math.max(margin, Math.min(y, window.innerHeight - height - margin))}px`;
    };
    element.showPopover();
    position();
    element.querySelector<HTMLButtonElement>('button')?.focus({ preventScroll: true });
    const resize = new ResizeObserver(position);
    resize.observe(element);
    window.addEventListener('resize', position);
    const scroll = (event: Event) => {
      // Keep the card anchored when the page moves; scrolling notes stays local.
      if (event.target instanceof Node && element.contains(event.target)) return;
      position();
    };
    window.addEventListener('scroll', scroll, true);
    return () => {
      resize.disconnect();
      window.removeEventListener('resize', position);
      window.removeEventListener('scroll', scroll, true);
      const restoreFocus = element.contains(document.activeElement);
      element.hidePopover();
      if (restoreFocus && anchor.isConnected) anchor.focus({ preventScroll: true });
    };
  }, [panel, isMenu, onClose]);

  const interview = panel.interview;
  const finish = interviewEnd(interview);
  const differentDay = dateInZone(interview.startsAt, timeZone) !== dateInZone(finish, timeZone);
  const date = (instant: string | number) =>
    formatInZone(instant, timeZone, {
      weekday: 'long',
      month: 'long',
      day: 'numeric',
      year: 'numeric',
    });
  const time = (instant: string | number) =>
    formatInZone(instant, timeZone, { hour: 'numeric', minute: '2-digit', timeZoneName: 'short' });
  return createPortal(
    <div
      ref={ref}
      id={id}
      popover="auto"
      role={isMenu ? 'menu' : 'dialog'}
      aria-label={isMenu ? 'Interview actions' : 'Interview details'}
      className={`interview-popover ${isMenu ? 'interview-context-menu' : 'interview-details'} ${color ? 'has-calendar-color' : ''} ${interview.status === 'FAILED' ? 'event-failed' : ''}`}
      style={color ? calendarColorStyle(color) : undefined}
      onToggle={(event) => {
        if (!event.currentTarget.matches(':popover-open')) onClose();
      }}
      onKeyDown={(event) => {
        if (event.key === 'Escape') {
          event.preventDefault();
          event.stopPropagation();
          panel.anchor.focus({ preventScroll: true });
          onClose();
        } else if (isMenu && ['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) {
          event.preventDefault();
          ref.current?.querySelector('button')?.focus();
        } else if (isMenu && event.key === 'Tab') onClose();
      }}
    >
      {isMenu ? (
        <button type="button" role="menuitem" onClick={onEdit}>
          <Pencil size={16} /> Edit
        </button>
      ) : (
        <>
          <div className="interview-detail-toolbar">
            <span>INTERVIEW DETAILS</span>
            <button
              type="button"
              className="icon-button"
              aria-label="Close interview details"
              onClick={onClose}
            >
              <X size={19} />
            </button>
          </div>
          <div className="interview-detail-body">
            <div className="interview-detail-title">
              <h2>{interview.name}</h2>
              <Badge value={interview.status} />
            </div>
            <div className="interview-detail-row">
              <Clock3 size={18} />
              <div>
                <strong>{date(interview.startsAt)}</strong>
                <p>
                  <time dateTime={interview.startsAt}>{time(interview.startsAt)}</time> –{' '}
                  {differentDay && `${date(finish)}, `}
                  <time dateTime={new Date(finish).toISOString()}>{time(finish)}</time>
                </p>
                <small>
                  {interview.durationMinutes} minutes · {timeZone}
                </small>
              </div>
            </div>
            <div className="interview-detail-row">
              <UserRound size={18} />
              <div>
                <span className="detail-label">
                  Interview handler · {interview.handler === 'MEMBER' ? 'Member' : 'Candidate'}
                </span>
                <div className="interview-detail-person">
                  <Avatar
                    name={interviewHandlerName(interview)}
                    photo={
                      interview.handler === 'MEMBER'
                        ? interview.ownerAvatar
                        : interview.candidatePhoto || undefined
                    }
                    size="small"
                  />
                  <div>
                    <strong>{interviewHandlerName(interview)}</strong>
                    <small>
                      {interview.handler === 'MEMBER'
                        ? 'Attending personally'
                        : interview.candidatePosition}
                    </small>
                  </div>
                </div>
              </div>
            </div>
            <div className="interview-detail-row">
              <UsersRound size={18} />
              <div>
                <span className="detail-label">Scheduler</span>
                <div className="interview-detail-person">
                  <Avatar name={interview.ownerName} photo={interview.ownerAvatar} size="small" />
                  <div>
                    <strong>{interview.ownerName}</strong>
                    <small>Admin: {interview.adminName}</small>
                  </div>
                </div>
              </div>
            </div>
            <div className="interview-detail-row">
              <Building2 size={18} />
              <div>
                <span className="detail-label">Profile</span>
                {interview.profileId ? (
                  <>
                    <Link
                      className="text-link"
                      to={`/profiles/${interview.profileId}`}
                      onClick={onClose}
                    >
                      {interview.profileName}
                    </Link>
                  </>
                ) : (
                  <button className="text-button" onClick={onEdit}>
                    Link a profile
                  </button>
                )}
              </div>
            </div>
            <div className="interview-detail-row">
              <Building2 size={18} />
              <div>
                <span className="detail-label">Company & role</span>
                <strong>{interview.company || 'Company not added'}</strong>
                <small>{interview.role || 'Role not added'}</small>
              </div>
            </div>
            <div className="interview-detail-row">
              <CalendarDays size={18} />
              <div>
                <span className="detail-label">Interview step</span>
                <strong>{interview.step}</strong>
              </div>
            </div>
            <div className="interview-detail-row">
              <Video size={18} />
              <div>
                <span className="detail-label">Meeting</span>
                <MeetingLink url={interview.meetingUrl} />
                {interview.meetingUrl && (
                  <small className="interview-meeting-url">{interview.meetingUrl}</small>
                )}
              </div>
            </div>
            <div className="interview-detail-row">
              <ClipboardList size={18} />
              <div>
                <span className="detail-label">Notes</span>
                <p className="interview-detail-note">{interview.note || 'No notes added.'}</p>
              </div>
            </div>
          </div>
          <div className="interview-detail-footer">
            {error && (
              <div className="form-error" role="alert">
                {error}
              </div>
            )}
            {interview.status !== 'FAILED' && (
              <button
                type="button"
                className="btn btn-danger-text"
                disabled={failing}
                onClick={() => void markFailed()}
              >
                <CircleX size={16} /> {failing ? 'Saving…' : 'Mark as failed'}
              </button>
            )}
            <button type="button" className="btn btn-secondary" disabled={failing} onClick={onEdit}>
              <Pencil size={16} /> Edit interview
            </button>
          </div>
        </>
      )}
    </div>,
    document.body,
  );
}
