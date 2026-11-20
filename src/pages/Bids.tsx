import { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { CheckCircle2, CircleDashed, ContactRound, Pencil, Plus } from 'lucide-react';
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
            <div>
              <dt>Entry status</dt>
              <dd>
                <span
                  className={`badge bid-entry-status ${entry.count === null ? 'bid-not-entered' : 'bid-entered'}`}
                >
                  {entry.count === null ? (
                    <CircleDashed size={12} aria-hidden="true" />
                  ) : (
                    <CheckCircle2 size={12} aria-hidden="true" />
                  )}
                  {entry.count === null ? '0' : 'Entered'}
                </span>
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
  const [selectedDate, setDate] = useState<string | null>(null);
  const date = selectedDate ?? today;
  const [params] = useSearchParams();
  const usesBidder = params.get('usesBidder') || undefined;
  const { data, loading, error, retry } = useData<BidEntry[]>(
    `/bids${queryString({ date, usesBidder, ownerId: user!.id })}`,
  );
  const entries = data?.filter((item) => item.ownerId === user!.id);
  const [entry, setEntry] = useState<BidEntry | null>(null);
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
    </>
  );
}

export function BidsPage() {
  const { user } = useAuth();
  const reportOnly = user?.role === 'SUPER_ADMIN';
  const canEnterBids = user?.role === 'ADMIN' || user?.role === 'USER';
  return (
    <>
      <PageHeader
        title="Bids"
        description={
          reportOnly
            ? 'Review bid and interview counts for profiles owned by admins.'
            : "Check today's saved counts and enter bids for your own active profiles."
        }
      />
      {canEnterBids && <DailyBidsSection key={user.id} />}
      <ProfileAnalyticsPanel
        adminOwnedOnly={reportOnly}
        showScope={reportOnly || user?.role === 'ADMIN'}
        showBidderFilter={reportOnly}
        initialPeriod="day"
        title="Bid & interview counts"
        layout="tree"
      />
    </>
  );
}
export function AnalyticsPage() {
  return (
    <>
      <PageHeader
        title="Analytics"
        description="See bid and interview counts per profile for a selected date range."
      />
      <ProfileAnalyticsPanel />
    </>
  );
}
