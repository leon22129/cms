import { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { Pencil, Plus } from 'lucide-react';
import type { BidEntry, Options } from '../../shared/types';
import { dateInZone, validDateKey } from '../../shared/time';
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
  ScopeFilters,
  submitHandler,
} from '../components';
import { ProfileAnalyticsPanel } from '../ProfileAnalytics';
import { ProfileStatus } from './Profiles';
import { BidderBadge, BidderFilter, bidderClass, bidderLabel } from '../BidderStatus';

function BidForm({
  entry,
  onClose,
  onSaved,
}: {
  entry: BidEntry;
  onClose: () => void;
  onSaved: (date: string) => void;
}) {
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
    selectedEntry.status.toLowerCase() === 'active';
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
export function BidsPage() {
  const timeZone = useTimeZone();
  const today = dateInZone(useCurrentTime(), timeZone);
  const [selectedDate, setDate] = useState<string | null>(null);
  const date = selectedDate ?? today;
  const [params] = useSearchParams();
  const usesBidder = params.get('usesBidder') || undefined;
  const { data: options } = useData<Options>('/options');
  const { data, loading, error, retry } = useData<BidEntry[]>(
    `/bids${queryString({ date, usesBidder, adminId: params.get('adminId') || undefined, ownerId: params.get('ownerId') || undefined })}`,
  );
  const [entry, setEntry] = useState<BidEntry | null>(null);
  return (
    <>
      <PageHeader
        title="Bids"
        description="Record each active profile's daily bid count, then compare its interview activity."
      />
      <section className="panel daily-bids">
        <div className="table-toolbar">
          <Field label="Bid date">
            <input type="date" required value={date} onChange={(e) => setDate(e.target.value)} />
          </Field>
          <button type="button" className="date-shortcut" onClick={() => setDate(today)}>
            Today
          </button>
          <ScopeFilters options={options} />
          <BidderFilter />
        </div>
        {loading ? (
          <Loading />
        ) : error ? (
          <ErrorState message={error} retry={retry} />
        ) : !data?.length ? (
          <Empty
            title="No active profiles"
            description="Create or activate a profile to record daily bids."
            action={
              <Link className="btn btn-primary" to="/profiles">
                Open profiles
              </Link>
            }
          />
        ) : (
          <>
            <div className="table-scroll">
              <table className="data-table bids-table">
                <thead>
                  <tr>
                    <th>Profile</th>
                    <th>Owner</th>
                    <th>Status</th>
                    <th>Bid count</th>
                    <th />
                  </tr>
                </thead>
                {[true, false]
                  .filter((value) => usesBidder === undefined || String(value) === usesBidder)
                  .map((group) => (
                    <tbody key={String(group)} data-bidder-use={String(group)}>
                      <tr className={`bidder-group-heading ${bidderClass(group)}`}>
                        <th colSpan={3}>
                          <BidderBadge usesBidder={group} /> ·{' '}
                          {data.filter((p) => p.usesBidder === group).length} profiles
                        </th>
                        <th colSpan={2}>
                          {data
                            .filter((p) => p.usesBidder === group)
                            .reduce((n, p) => n + (p.count || 0), 0)
                            .toLocaleString()}{' '}
                          bids
                        </th>
                      </tr>
                      {data
                        .filter((p) => p.usesBidder === group)
                        .map((p) => (
                          <tr key={p.profileId}>
                            <td>
                              <Link className="text-link" to={`/profiles/${p.profileId}`}>
                                {p.profileName}
                              </Link>
                            </td>
                            <td>{p.ownerName}</td>
                            <td>
                              <ProfileStatus status={p.status} />
                            </td>
                            <td>{p.count === null ? 'Not entered' : p.count.toLocaleString()}</td>
                            <td>
                              {p.status.toLowerCase() === 'active' ? (
                                <button
                                  className="btn btn-secondary btn-small"
                                  aria-label={`${p.count === null ? 'Add' : 'Edit'} bids for ${p.profileName}`}
                                  onClick={() => setEntry(p)}
                                >
                                  {p.count === null ? <Plus size={16} /> : <Pencil size={16} />}{' '}
                                  {p.count === null ? 'Add bids' : 'Edit'}
                                </button>
                              ) : (
                                <span className="muted">History</span>
                              )}
                            </td>
                          </tr>
                        ))}
                      {!data.some((p) => p.usesBidder === group) && (
                        <tr>
                          <td colSpan={5} className="muted">
                            No profiles {group ? 'using a bidder' : 'without a bidder'} for this
                            date.
                          </td>
                        </tr>
                      )}
                    </tbody>
                  ))}
                <tfoot>
                  <tr>
                    <th colSpan={3}>Total for {date}</th>
                    <th>{data.reduce((n, p) => n + (p.count || 0), 0).toLocaleString()}</th>
                    <td />
                  </tr>
                </tfoot>
              </table>
            </div>
          </>
        )}
      </section>
      <ProfileAnalyticsPanel showScope={false} />
      {entry && (
        <BidForm
          entry={entry}
          onClose={() => setEntry(null)}
          onSaved={(savedDate) => {
            setDate(savedDate);
            setEntry(null);
          }}
        />
      )}
    </>
  );
}
export function AnalyticsPage() {
  const { user } = useAuth();
  return (
    <>
      <PageHeader
        title="Analytics"
        description={
          user?.role === 'SUPER_ADMIN'
            ? 'Review bids and interview scheduling across every team and profile.'
            : 'Review bid counts and interview scheduling for your profiles.'
        }
      />
      <ProfileAnalyticsPanel />
    </>
  );
}
