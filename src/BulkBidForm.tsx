import { useRef, useState } from 'react';
import type { BidEntry } from '../shared/types';
import { validDateKey } from '../shared/time';
import { api, queryString, refreshData } from './api';
import { useAuth, useData, useToast } from './hooks';
import { Empty, ErrorState, Field, FormFooter, Loading, Modal, submitHandler } from './components';
import { BidderBadge } from './BidderStatus';
import './bulk-bids.css';

export function BulkBidForm({
  initialDate,
  onClose,
  onSaved,
}: {
  initialDate: string;
  onClose: () => void;
  onSaved: (date: string) => void;
}) {
  const { user } = useAuth();
  const toast = useToast();
  const [date, setDate] = useState(initialDate);
  const {
    data,
    loading,
    error: loadError,
    retry,
  } = useData<BidEntry[]>(`/bids${queryString({ date: validDateKey(date) ? date : initialDate })}`);
  const [drafts, setDrafts] = useState<
    Record<string, { value: string; expectedCount: number | null }>
  >({});
  const [saving, setSaving] = useState(false);
  const busy = useRef(false);
  const [error, setError] = useState('');
  const entries = (data || []).filter(
    (entry) =>
      entry.ownerId === user?.id &&
      entry.status.trim().toLowerCase() === 'active' &&
      entry.date === date,
  );
  const changes = entries.flatMap((entry) => {
    const draft = drafts[entry.profileId];
    if (!draft || draft.value.trim() === '' || Number(draft.value) === draft.expectedCount)
      return [];
    return [
      {
        profileId: entry.profileId,
        count: Number(draft.value),
        expectedCount: draft.expectedCount,
      },
    ];
  });
  const ready = validDateKey(date) && !loading && !loadError;
  const close = () => {
    if (!busy.current) onClose();
  };
  return (
    <Modal
      title="Add or edit daily bids"
      subtitle="Enter counts for all your active profiles and save once."
      wide
      onClose={close}
    >
      <form
        onSubmit={submitHandler(async () => {
          if (busy.current || !ready || !changes.length) return;
          busy.current = true;
          setSaving(true);
          setError('');
          try {
            await api('/bids/bulk', {
              method: 'PUT',
              body: JSON.stringify({ date, entries: changes }),
            });
            refreshData();
            toast(`Bid counts saved for ${date}.`);
            onSaved(date);
          } catch (error) {
            setError((error as Error).message);
          } finally {
            busy.current = false;
            setSaving(false);
          }
        })}
      >
        <div className="modal-body bulk-bids-body">
          <Field
            label="Bid date"
            hint="Saved counts appear automatically. Leave a blank count unchanged; enter 0 for no bids."
          >
            <input
              autoFocus
              aria-label="Bid date"
              type="date"
              required
              disabled={saving}
              value={date}
              onChange={(event) => {
                setDate(event.target.value);
                setDrafts({});
                setError('');
              }}
            />
          </Field>
          {loading ? (
            <Loading />
          ) : loadError ? (
            <ErrorState message={loadError} retry={retry} />
          ) : !entries.length ? (
            <Empty
              title="No active profiles assigned to you"
              description="Assign an active profile to your account before entering bid counts."
            />
          ) : (
            <div className="bulk-bids-list" aria-label="Bid counts for your profiles">
              {entries.map((entry) => (
                <div className="bulk-bid-row" key={entry.profileId}>
                  <div>
                    <strong>{entry.profileName}</strong>
                    <BidderBadge usesBidder={entry.usesBidder} />
                  </div>
                  <Field label="Bid count">
                    <input
                      aria-label={`Bid count for ${entry.profileName}`}
                      type="number"
                      min={0}
                      max={1000000}
                      step={1}
                      disabled={saving || !ready}
                      placeholder="Not entered"
                      value={drafts[entry.profileId]?.value ?? String(entry.count ?? '')}
                      onChange={(event) =>
                        setDrafts((previous) => ({
                          ...previous,
                          [entry.profileId]: {
                            value: event.target.value,
                            expectedCount: previous[entry.profileId]
                              ? previous[entry.profileId].expectedCount
                              : entry.count,
                          },
                        }))
                      }
                    />
                  </Field>
                </div>
              ))}
            </div>
          )}
          {error && (
            <div className="form-error" role="alert">
              {error}
              <button
                type="button"
                className="text-link"
                disabled={saving}
                onClick={() => {
                  setDrafts({});
                  setError('');
                  retry();
                }}
              >
                Reload saved counts
              </button>
            </div>
          )}
        </div>
        <FormFooter
          onClose={close}
          saving={saving}
          disabled={!ready || !changes.length}
          label="Save all bids"
        />
      </form>
    </Modal>
  );
}
