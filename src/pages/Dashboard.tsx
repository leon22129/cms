import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { BriefcaseBusiness, CalendarDays, Plus, Send, UsersRound } from 'lucide-react';
import type { Dashboard, Options } from '../../shared/types';
import { useAuth, useCurrentTime, useData, useTimeZone } from '../hooks';
import { dateInZone } from '../../shared/time';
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
  const stats = [
    {
      label: bidPeriods[period].label,
      value: activity.reduce((sum, row) => sum + row[bidPeriods[period].key], 0),
      icon: Send,
      color: 'green',
      note: bidPeriods[period].note,
    },
    {
      label: interviewPeriods[period].label,
      value: activity.reduce((sum, row) => sum + row[interviewPeriods[period].key], 0),
      icon: CalendarDays,
      color: 'purple',
      note: interviewPeriods[period].note,
    },
    {
      label: 'Users in view',
      value: activity.length,
      icon: UsersRound,
      color: 'orange',
      note: 'Users included in the current filters',
    },
    {
      label: 'Active placements',
      value: data?.stats.activeJobs || 0,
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
              {stats.map(({ label, value, icon: Icon, color, note }) => (
                <div className="stat-card" key={label}>
                  <div className="stat-top">
                    <span>{label}</span>
                    <span className={`stat-icon ${color}`}>
                      <Icon size={19} />
                    </span>
                  </div>
                  <strong className="stat-value">
                    <ProfileValueBadge value={value} />
                  </strong>
                  <div className="stat-note">{note}</div>
                </div>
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
