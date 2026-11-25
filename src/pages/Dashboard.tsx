import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { CalendarDays, Plus, Send } from 'lucide-react';
import type { Dashboard, Options } from '../../shared/types';
import { useAuth, useCurrentTime, useData, useTimeZone } from '../hooks';
import { dateInZone, formatDate } from '../../shared/time';
import { queryString } from '../api';
import { ErrorState, Loading, PageHeader, ScopeFilters } from '../components';
import { CandidateForm, InterviewForm } from '../forms';
import { DashboardActivity, interviewPeriods, bidPeriods } from '../DashboardActivity';
import { ProfileValueBadge } from '../ProfileValueBadge';
import { PaymentReminders } from '../PaymentReminders';

export function DashboardPage() {
  const { user } = useAuth();
  const timeZone = useTimeZone();
  const today = dateInZone(useCurrentTime(), timeZone);
  const [period, setPeriod] = useState<keyof typeof interviewPeriods>('day');
  const [params] = useSearchParams();
  const filters = queryString({
    adminId: params.get('adminId') || undefined,
    ownerId: params.get('ownerId') || undefined,
    date: today,
    timeZone,
  });
  const { data, loading, error, retry } = useData<Dashboard>(`/dashboard${filters}`);
  const { data: options } = useData<Options>('/options');
  const [add, setAdd] = useState<'candidate' | 'interview' | null>(null);
  const activity = data?.activity.users || [];
  const summaries = [
    {
      range: 'today',
      label: 'Today',
      bids: activity.reduce((sum, row) => sum + row.bidsToday, 0),
      interviews: activity.reduce((sum, row) => sum + row.interviewsToday, 0),
    },
    ...(['day', 'week', 'lastWeek'] as const).map((range) => ({
      range,
      label: interviewPeriods[range].button,
      bids: activity.reduce((sum, row) => sum + row[bidPeriods[range].key], 0),
      interviews: activity.reduce((sum, row) => sum + row[interviewPeriods[range].key], 0),
    })),
  ];
  return (
    <>
      <PageHeader
        eyebrow="YOUR WORKSPACE, AT A GLANCE"
        title={`Welcome back, ${user!.name.split(' ')[0]}.`}
        description="Bid and interview activity, and payment reminders for your team."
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
          Your activity overview
        </span>
        <ScopeFilters options={options} ownerLabel="user" />
      </div>
      {loading ? (
        <Loading />
      ) : error ? (
        <ErrorState message={error} retry={retry} />
      ) : (
        data && (
          <>
            <div className="stat-grid dashboard-stats">
              {summaries.map(({ range, label, bids, interviews }) => (
                <section
                  className="stat-card dashboard-period-summary"
                  key={range}
                  aria-labelledby={`dashboard-overview-${range}`}
                >
                  <div className="dashboard-summary-heading">
                    <h3 id={`dashboard-overview-${range}`}>{label}</h3>
                    {range === 'day' && (
                      <span className="dashboard-summary-date">
                        {data.activity.lastWorkDay ? (
                          <time dateTime={data.activity.lastWorkDay}>
                            {formatDate(data.activity.lastWorkDay, {
                              month: 'short',
                              day: 'numeric',
                              year: 'numeric',
                            })}
                          </time>
                        ) : (
                          'No previous work recorded'
                        )}
                      </span>
                    )}
                  </div>
                  <dl className="dashboard-summary-metrics">
                    <div>
                      <dt>
                        <Send size={14} aria-hidden="true" />
                        Bid count
                      </dt>
                      <dd className="stat-value">
                        <ProfileValueBadge value={bids} />
                      </dd>
                    </div>
                    <div>
                      <dt>
                        <CalendarDays size={14} aria-hidden="true" />
                        Interview count
                      </dt>
                      <dd className="stat-value">
                        <ProfileValueBadge value={interviews} />
                      </dd>
                    </div>
                  </dl>
                </section>
              ))}
            </div>
            <DashboardActivity
              activity={data.activity}
              period={period}
              onPeriodChange={setPeriod}
            />
            <PaymentReminders jobs={data.paymentJobs} today={today} timeZone={timeZone} />
          </>
        )
      )}
      {add === 'candidate' && <CandidateForm onClose={() => setAdd(null)} />}
      {add === 'interview' && <InterviewForm onClose={() => setAdd(null)} />}
    </>
  );
}
