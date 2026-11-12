import { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { format } from 'date-fns';
import {
  ArrowRight,
  ArrowUpRight,
  BriefcaseBusiness,
  CalendarDays,
  Check,
  Plus,
  ShieldCheck,
  Sparkles,
  UsersRound,
} from 'lucide-react';
import type { Dashboard, Options } from '../../shared/types';
import { labels } from '../../shared/types';
import { useAuth, useData, useTimeZone } from '../hooks';
import { dateInZone, formatInZone, formatTime } from '../../shared/time';
import { queryString } from '../api';
import {
  Avatar,
  Badge,
  Empty,
  ErrorState,
  Loading,
  MeetingLink,
  PageHeader,
  ScopeFilters,
} from '../components';
import { CandidateForm, InterviewForm } from '../forms';

export function DashboardPage() {
  const { user } = useAuth();
  const timeZone = useTimeZone();
  const [params] = useSearchParams();
  const filters = queryString({
    adminId: params.get('adminId') || undefined,
    ownerId: params.get('ownerId') || undefined,
  });
  const { data, loading, error, retry } = useData<Dashboard>(`/dashboard${filters}`);
  const { data: options } = useData<Options>('/options');
  const [add, setAdd] = useState<'candidate' | 'interview' | null>(null);
  const stats = [
    {
      label: 'Total candidates',
      value: data?.stats.candidates,
      icon: UsersRound,
      color: 'green',
      note: 'People in your talent network',
    },
    {
      label: 'Verified talent',
      value: data?.stats.verified,
      icon: ShieldCheck,
      color: 'purple',
      note: 'Ready for the next opportunity',
    },
    {
      label: 'Upcoming interviews',
      value: data?.stats.interviews,
      icon: CalendarDays,
      color: 'orange',
      note: 'Conversations on the calendar',
    },
    {
      label: 'Active placements',
      value: data?.stats.activeJobs,
      icon: BriefcaseBusiness,
      color: 'blue',
      note: 'Great people doing great work',
    },
  ];
  return (
    <>
      <PageHeader
        eyebrow="YOUR WORKSPACE, AT A GLANCE"
        title={`Welcome back, ${user!.name.split(' ')[0]}.`}
        description="A fresh look at your people, plans, and possibilities."
        actions={
          <>
            <button className="btn btn-secondary" onClick={() => setAdd('interview')}>
              <CalendarDays size={16} />
              Schedule interview
            </button>
            <button className="btn btn-primary" onClick={() => setAdd('candidate')}>
              <Plus size={17} />
              Add candidate
            </button>
          </>
        }
      />
      <div className="overview-filter-row">
        <span className="live-label">
          <span />
          Your talent overview
        </span>
        <ScopeFilters options={options} />
      </div>
      {loading ? (
        <Loading />
      ) : error ? (
        <ErrorState message={error} retry={retry} />
      ) : (
        data && (
          <>
            <div className="stat-grid">
              {stats.map(({ label, value, icon: Icon, color, note }) => (
                <div className="stat-card" key={label}>
                  <div className="stat-top">
                    <span>{label}</span>
                    <span className={`stat-icon ${color}`}>
                      <Icon size={19} />
                    </span>
                  </div>
                  <strong className="stat-value">{value}</strong>
                  <div className="stat-note">{note}</div>
                </div>
              ))}
            </div>
            <div className="overview-middle">
              <section className="welcome-banner">
                <div className="welcome-banner-content">
                  <div className="banner-pill">
                    <Sparkles size={13} />
                    Room for your next great hire
                  </div>
                  <h2>
                    Good people.
                    <br />
                    Great possibilities.
                  </h2>
                  <p>
                    Your next connection could be the start
                    <br className="desktop-break" /> of something exceptional.
                  </p>
                  <Link to="/candidates" className="banner-link">
                    Explore your talent pool <ArrowUpRight size={17} />
                  </Link>
                </div>
                <div className="banner-art" aria-hidden="true">
                  <div className="art-grid">
                    <span />
                    <span />
                    <span />
                    <span />
                  </div>
                  <span className="floating-tag">
                    <Check size={13} />
                    Made for connection
                  </span>
                  <span className="art-small-circle" />
                </div>
              </section>
              <section className="panel pipeline-panel">
                <div className="panel-heading">
                  <div>
                    <h2>Candidate pipeline</h2>
                    <p>A little progress, every day.</p>
                  </div>
                  <span className="pill-muted">{data.stats.candidates} total</span>
                </div>
                <div className="pipeline-bar">
                  {[
                    { n: data.pipeline.available, color: 'available' },
                    { n: data.pipeline.inInterview, color: 'interview' },
                    { n: data.pipeline.hired, color: 'hired' },
                  ].map(({ n, color }) => (
                    <span
                      key={color}
                      className={color}
                      style={{ flex: n || (data.stats.candidates ? 0 : 1) }}
                    />
                  ))}
                </div>
                <div className="pipeline-legend">
                  {[
                    { label: 'Available', n: data.pipeline.available, color: 'available' },
                    { label: 'In interview', n: data.pipeline.inInterview, color: 'interview' },
                    { label: 'Hired', n: data.pipeline.hired, color: 'hired' },
                  ].map(({ label, n, color }) => (
                    <div key={label}>
                      <span className={`legend-dot ${color}`} />
                      <span>{label}</span>
                      <strong>{n}</strong>
                      <small>
                        {data.stats.candidates ? Math.round((n / data.stats.candidates) * 100) : 0}%
                      </small>
                    </div>
                  ))}
                </div>
              </section>
            </div>
            <div className="overview-bottom">
              <section className="panel recent-panel">
                <div className="panel-heading">
                  <div>
                    <h2>
                      Recent candidates{' '}
                      <span className="count-bubble">{data.stats.candidates}</span>
                    </h2>
                    <p>New faces. Fresh potential.</p>
                  </div>
                  <Link to={`/candidates${filters}`} className="text-link">
                    View all <ArrowRight size={14} />
                  </Link>
                </div>
                {data.recentCandidates.length ? (
                  <div className="table-scroll">
                    <table className="data-table compact-table">
                      <thead>
                        <tr>
                          <th>Candidate</th>
                          <th>Verification</th>
                          <th>Job status</th>
                          <th />
                        </tr>
                      </thead>
                      <tbody>
                        {data.recentCandidates.map((c) => (
                          <tr key={c.id}>
                            <td>
                              <div className="person-cell">
                                <Avatar name={c.name} photo={c.photo} />
                                <div>
                                  <strong>{c.name}</strong>
                                  <small>{c.position}</small>
                                </div>
                              </div>
                            </td>
                            <td>
                              <Badge value={c.status} />
                            </td>
                            <td>
                              <Badge value={c.jobStatus} />
                            </td>
                            <td>
                              <Link
                                className="icon-button"
                                aria-label={`View ${c.name}`}
                                to={`/candidates?q=${encodeURIComponent(c.name)}`}
                              >
                                <ArrowUpRight size={16} />
                              </Link>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                ) : (
                  <Empty
                    title="Your network starts here"
                    description="Add your first candidate and open the door to new possibilities."
                    action={
                      <button
                        className="btn btn-secondary btn-small"
                        onClick={() => setAdd('candidate')}
                      >
                        <Plus size={14} />
                        Add candidate
                      </button>
                    }
                  />
                )}
              </section>
              <section className="panel upcoming-panel">
                <div className="panel-heading">
                  <div>
                    <h2>Up next</h2>
                    <p>Make every conversation count.</p>
                  </div>
                  <Link
                    to={`/calendar${filters}`}
                    className="icon-button"
                    aria-label="Open calendar"
                  >
                    <ArrowUpRight size={18} />
                  </Link>
                </div>
                {data.upcomingInterviews.length ? (
                  <div className="upcoming-list">
                    {data.upcomingInterviews.map((i) => (
                      <div className="upcoming-item" key={i.id}>
                        <div className="date-block">
                          <span>{formatInZone(i.startsAt, timeZone, { month: 'short' })}</span>
                          <strong>{formatInZone(i.startsAt, timeZone, { day: '2-digit' })}</strong>
                        </div>
                        <div className="upcoming-info">
                          <Link
                            to={`/calendar?${new URLSearchParams({ date: dateInZone(i.startsAt, timeZone), ownerId: i.ownerId })}`}
                          >
                            <strong>{i.name}</strong>
                          </Link>
                          <span>
                            {i.candidateName} <i>·</i> {formatTime(i.startsAt, timeZone)}
                          </span>
                          <MeetingLink url={i.meetingUrl} />
                        </div>
                      </div>
                    ))}
                  </div>
                ) : (
                  <Empty
                    title="A little breathing room"
                    description="Your upcoming interviews will appear here."
                    action={
                      <button className="text-button" onClick={() => setAdd('interview')}>
                        Schedule a conversation <ArrowRight size={14} />
                      </button>
                    }
                  />
                )}
                <Link to={`/calendar${filters}`} className="panel-bottom-link">
                  Open your calendar <ArrowRight size={15} />
                </Link>
              </section>
            </div>
            {data.upcomingPay.length > 0 && (
              <section className="panel pay-panel">
                <div className="panel-heading">
                  <div>
                    <h2>Upcoming pay dates</h2>
                    <p>Keep your placements moving smoothly.</p>
                  </div>
                  <Link to={`/jobs${filters}`} className="text-link">
                    All jobs <ArrowRight size={14} />
                  </Link>
                </div>
                <div className="pay-cards">
                  {data.upcomingPay.map((j) => (
                    <Link
                      to={`/jobs?q=${encodeURIComponent(j.company)}`}
                      className="pay-card"
                      key={j.id}
                    >
                      <span className="company-monogram">{j.company.slice(0, 1)}</span>
                      <div>
                        <strong>{j.company}</strong>
                        <small>
                          {j.candidateName} · {labels[j.payFrequency]}
                        </small>
                      </div>
                      <span>
                        {j.nextPayDate
                          ? format(new Date(`${j.nextPayDate}T12:00:00`), 'MMM d')
                          : '—'}
                      </span>
                    </Link>
                  ))}
                </div>
              </section>
            )}
          </>
        )
      )}
      {add === 'candidate' && <CandidateForm onClose={() => setAdd(null)} />}
      {add === 'interview' && <InterviewForm onClose={() => setAdd(null)} />}
    </>
  );
}
