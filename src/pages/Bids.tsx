import { useEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { ContactRound, Pencil, Plus } from 'lucide-react';
import type { BidEntry } from '../../shared/types';
import { dateInZone, formatDate, validDateKey } from '../../shared/time';
import { api, queryString, refreshData } from '../api';
import { useAuth, useCurrentTime, useData, useTimeZone, useToast } from '../hooks';
import {
  Empty,
  ErrorState,
  Field,
  FormFooter,
  Loading,
  Modal,
  PageHeader,
  submitHandler,
} from '../components';
import { ProfileAnalyticsPanel } from '../ProfileAnalytics';
import { ProfileOwnerTree } from '../ProfileOwnerTree';
import { ProfileValueBadge } from '../ProfileValueBadge';
import { ProfileStatus } from './Profiles';
import { BidderBadge, BidderFilter } from '../BidderStatus';
import { BulkBidForm } from '../BulkBidForm';

function BidForm({
  entry,
  onClose,
  onSaved,
}: {
  entry: BidEntry;
  onClose: () => void;
  onSaved: (date: string) => void;
}) {
  const { user } = useAuth();
  const [date, setDate] = useState(entry.date);
  const [draft, setDraft] = useState<{ date: string; count: string } | null>(null);
  const {
    data,
    loading,
    error: loadError,
    retry,
  } = useData<BidEntry[]>(`/bids${queryString({ date: validDateKey(date) ? date : entry.date })}`);
  const selectedEntry = data?.find((item) => item.profileId === entry.profileId);
  const ready =
    !loading &&
    !loadError &&
    selectedEntry?.date === date &&
    selectedEntry.ownerId === user?.id &&
    selectedEntry.status.trim().toLowerCase() === 'active';
  const count = draft?.date === date ? draft.count : String(selectedEntry?.count ?? '');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const countInput = useRef<HTMLInputElement>(null);
  const focusedCount = useRef(false);
  useEffect(() => {
    // Autofocus on mount cannot focus the count while its saved value is loading.
    if (ready && !focusedCount.current && countInput.current) {
      countInput.current.focus();
      focusedCount.current = true;
    }
  }, [ready]);
  const toast = useToast();
  return (
    <Modal
      title={selectedEntry?.count == null ? 'Add daily bids' : 'Edit daily bids'}
      subtitle={`${entry.profileName} · ${date}`}
      onClose={onClose}
    >
      <form
        onSubmit={submitHandler(async () => {
          if (saving || !ready || !selectedEntry) return;
          setSaving(true);
          setError('');
          try {
            await api('/bids', {
              method: 'PUT',
              body: JSON.stringify({
                profileId: entry.profileId,
                date,
                count: Number(count),
                expectedCount: selectedEntry.count,
              }),
            });
            refreshData();
            toast(`Bid count saved for ${date}.`);
            onSaved(date);
          } catch (e) {
            setError((e as Error).message);
          } finally {
            setSaving(false);
          }
        })}
      >
        <div className="modal-body">
          <Field
            label="Bid date *"
            hint="Choose the day these bids were made, including a past date."
          >
            <input
              type="date"
              aria-label="Bid date"
              required
              value={date}
              disabled={saving}
              onChange={(e) => {
                setDate(e.target.value);
                setDraft(null);
                setError('');
              }}
            />
          </Field>
          <Field
            label="Bid count *"
            hint="Enter the total number of bids for this profile on this date. Saving replaces that day's total."
          >
            <input
              autoFocus
              ref={countInput}
              required
              type="number"
              aria-label="Bid count"
              min={0}
              max={1000000}
              step={1}
              disabled={saving || !ready}
              value={count}
              onChange={(e) => setDraft({ date, count: e.target.value })}
            />
          </Field>
          {loading && <Loading />}
          {loadError && <ErrorState message={loadError} retry={retry} />}
          {!loading && !loadError && validDateKey(date) && !ready && (
            <div className="form-error" role="alert">
              This profile is no longer available for bid entry.
            </div>
          )}
          {error && (
            <div className="form-error" role="alert">
              {error}
            </div>
          )}
        </div>
        <FormFooter saving={saving} disabled={!ready} onClose={onClose} label="Save bids" />
      </form>
    </Modal>
  );
}
function DailyBidTree({
  entries,
  date,
  usesBidder,
  onEdit,
}: {
  entries: BidEntry[];
  date: string;
  usesBidder?: string;
  onEdit: (entry: BidEntry) => void;
}) {
  const { user } = useAuth();
  return (
    <ProfileOwnerTree
      profiles={entries.map((entry) => ({ ...entry, id: entry.profileId }))}
      label="Daily bids by owner"
      ownerDetail={(owned) => (
        <span>
          Bids{' '}
          <ProfileValueBadge
            value={owned.reduce((total, entry) => total + (entry.count ?? 0), 0)}
          />
        </span>
      )}
      renderProfile={(entry) => (
        <div className="profile-tree-row bid-tree-row">
          <div className="profile-tree-name">
            <ContactRound size={18} aria-hidden="true" />
            <div>
              <Link className="text-link" to={`/profiles/${entry.profileId}`}>
                {entry.profileName}
              </Link>
              <span className="profile-tree-badges">
                <ProfileStatus status={entry.status} />
                <BidderBadge usesBidder={entry.usesBidder} />
              </span>
            </div>
          </div>
          <dl className="profile-tree-facts bid-tree-facts">
            <div>
              <dt>Bid count</dt>
              <dd>
                <ProfileValueBadge value={entry.count ?? 0} />
              </dd>
            </div>
          </dl>
          <div className="bid-tree-action">
            {entry.ownerId === user?.id && entry.status.trim().toLowerCase() === 'active' ? (
              <button
                className="btn btn-secondary btn-small"
                aria-label={`${entry.count === null ? 'Add' : 'Edit'} bids for ${entry.profileName}`}
                onClick={() => onEdit(entry)}
              >
                {entry.count === null ? <Plus size={16} /> : <Pencil size={16} />}{' '}
                {entry.count === null ? 'Add bids' : 'Edit'}
              </button>
            ) : (
              <span className="pill-muted">
                {entry.status.trim().toLowerCase() === 'active' ? 'View only' : 'History'}
              </span>
            )}
          </div>
        </div>
      )}
      footer={
        <dl className="profile-tree-totals" aria-label="Daily bid totals">
          <div>
            <dt>Total for {date}</dt>
            <dd>
              <ProfileValueBadge
                value={entries.reduce((total, entry) => total + (entry.count ?? 0), 0)}
              />{' '}
              bids
            </dd>
          </div>
          {[true, false]
            .filter((group) => usesBidder === undefined || String(group) === usesBidder)
            .map((group) => (
              <div key={String(group)} data-bidder-use={String(group)}>
                <dt>
                  <BidderBadge usesBidder={group} />
                </dt>
                <dd>
                  <ProfileValueBadge
                    value={entries
                      .filter((entry) => entry.usesBidder === group)
                      .reduce((total, entry) => total + (entry.count ?? 0), 0)}
                  />{' '}
                  bids
                </dd>
              </div>
            ))}
        </dl>
      }
    />
  );
}

function DailyBidsSection() {
  const { user } = useAuth();
  const timeZone = useTimeZone();
  const today = dateInZone(useCurrentTime(), timeZone);
  const [params, setParams] = useSearchParams();
  const initialDate = params.get('date');
  const [selectedDate, setDate] = useState<string | null>(
    validDateKey(initialDate) ? initialDate : null,
  );
  const date = selectedDate ?? today;
  const usesBidder = params.get('usesBidder') || undefined;
  const { data, loading, error, retry } = useData<BidEntry[]>(
    `/bids${queryString({ date, usesBidder, ownerId: user!.id })}`,
  );
  const entries = data?.filter((item) => item.ownerId === user!.id);
  const [entry, setEntry] = useState<BidEntry | null>(null);
  const [bulkOpen, setBulkOpen] = useState(false);
  useEffect(() => {
    if (params.get('entry') !== 'all') return;
    const requestedDate = params.get('date');
    if (validDateKey(requestedDate)) setDate(requestedDate);
    setBulkOpen(true);
    const next = new URLSearchParams(params);
    next.delete('entry');
    setParams(next, { replace: true });
  }, [params, setParams]);
  return (
    <>
      <section className="panel daily-bids">
        <div className="panel-heading">
          <div>
            <h2>{date === today ? "Today's bids" : 'Daily bids'}</h2>
            <p>
              {formatDate(date, { month: 'long', day: 'numeric', year: 'numeric' })} · {timeZone}
            </p>
            <p>Enter daily bids for profiles assigned to you.</p>
          </div>
          <button type="button" className="btn btn-primary" onClick={() => setBulkOpen(true)}>
            <Pencil size={16} /> Add / edit all bids
          </button>
        </div>
        <div className="table-toolbar">
          <Field label="Bid date">
            <input
              type="date"
              required
              value={date}
              onChange={(e) => {
                if (validDateKey(e.target.value))
                  setDate(e.target.value === today ? null : e.target.value);
              }}
            />
          </Field>
          <button type="button" className="date-shortcut" onClick={() => setDate(null)}>
            Today
          </button>
          <BidderFilter />
        </div>
        {loading ? (
          <Loading />
        ) : error ? (
          <ErrorState message={error} retry={retry} />
        ) : !entries?.length ? (
          <Empty
            title="No assigned profiles available"
            description="An active profile must be assigned to you before you can add bids."
            action={
              <Link className="btn btn-primary" to="/profiles">
                Open profiles
              </Link>
            }
          />
        ) : (
          <DailyBidTree
            key={JSON.stringify([date, user!.id, usesBidder])}
            entries={entries}
            date={date}
            usesBidder={usesBidder}
            onEdit={setEntry}
          />
        )}
      </section>
      {entry && (
        <BidForm
          entry={entry}
          onClose={() => setEntry(null)}
          onSaved={(savedDate) => {
            setDate(savedDate === today ? null : savedDate);
            setEntry(null);
          }}
        />
      )}
      {bulkOpen && (
        <BulkBidForm
          initialDate={date}
          onClose={() => setBulkOpen(false)}
          onSaved={(savedDate) => {
            setDate(savedDate === today ? null : savedDate);
            setBulkOpen(false);
          }}
        />
      )}
    </>
  );
}

export function BidsPage() {
  const { user } = useAuth();
  const reportOnly = user?.role === 'SUPER_ADMIN';
  const normalUser = user?.role === 'USER';
  const canEnterBids = user?.role === 'ADMIN' || user?.role === 'USER';
  return (
    <div className="bid-reports-page">
      <PageHeader
        title="Bids"
        description={
          reportOnly
            ? 'Review bid and interview counts for all users across all teams.'
            : "Check today's saved counts and enter bids for your own active profiles."
        }
      />
      {canEnterBids && <DailyBidsSection key={user.id} />}
      <ProfileAnalyticsPanel
        showChartAdminFilter={reportOnly}
        showScope={reportOnly || user?.role === 'ADMIN'}
        showBidderFilter={reportOnly}
        initialPeriod={normalUser ? 'month' : 'day'}
        title={normalUser ? 'Bid counts by date' : 'Bid & interview counts'}
        layout={normalUser ? 'daily-chart' : 'chart'}
      />
    </div>
  );
}
export function AnalyticsPage() {
  return (
    <div className="bid-reports-page">
      <PageHeader
        title="Analytics"
        description="Compare teams and users, with bids, interviews, and rates for each profile."
      />
      <ProfileAnalyticsPanel layout="tiles" showBidderFilter />
    </div>
  );
}
