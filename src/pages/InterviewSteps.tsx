import { useState } from 'react';
import { Pencil, Plus, Trash2 } from 'lucide-react';
import type { InterviewStep } from '../../shared/types';
import { api, refreshData } from '../api';
import { useData, useToast } from '../hooks';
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

function StepForm({ step, onClose }: { step?: InterviewStep; onClose: () => void }) {
  const [name, setName] = useState(step?.name || '');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const toast = useToast();
  const save = async () => {
    setSaving(true);
    setError('');
    try {
      await api(`/interview-steps${step ? `/${step.id}` : ''}`, {
        method: step ? 'PUT' : 'POST',
        body: JSON.stringify({ name }),
      });
      refreshData();
      toast(step ? 'Interview step updated.' : 'Interview step added.');
      onClose();
    } catch (error) {
      setError((error as Error).message);
    } finally {
      setSaving(false);
    }
  };
  return (
    <Modal
      title={step ? 'Edit interview step' : 'Add interview step'}
      subtitle={
        step
          ? 'Existing interviews using this step will show its new name.'
          : 'Make this option available to every member.'
      }
      onClose={onClose}
    >
      <form onSubmit={submitHandler(save)}>
        <div className="modal-body">
          <Field label="Step name">
            <input
              autoFocus
              required
              maxLength={100}
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
          </Field>
          {error && (
            <div className="form-error" role="alert">
              {error}
            </div>
          )}
        </div>
        <FormFooter onClose={onClose} saving={saving} label={step ? 'Save changes' : 'Add step'} />
      </form>
    </Modal>
  );
}

export function InterviewStepsPage() {
  const { data, loading, error, retry } = useData<InterviewStep[]>('/interview-steps/manage');
  const [editor, setEditor] = useState<InterviewStep | 'new' | null>(null);
  const [removing, setRemoving] = useState<string | null>(null);
  const [removeError, setRemoveError] = useState('');
  const toast = useToast();
  const remove = async (step: InterviewStep) => {
    setRemoving(step.id);
    setRemoveError('');
    try {
      await api(`/interview-steps/${step.id}`, { method: 'DELETE' });
      refreshData();
      toast('Step removed from future booking choices.');
    } catch (error) {
      setRemoveError((error as Error).message);
    } finally {
      setRemoving(null);
    }
  };
  return (
    <>
      <PageHeader
        eyebrow="INTERVIEW SETTINGS"
        title="Interview steps"
        description="Manage the steps available to every member."
        actions={
          <button className="btn btn-primary" onClick={() => setEditor('new')}>
            <Plus size={17} /> Add interview step
          </button>
        }
      />
      <section className="panel">
        <div className="panel-heading">
          <div>
            <h2>Available steps</h2>
            <p>
              Removing a step keeps its history on existing interviews. Adding the same name
              restores it.
            </p>
          </div>
        </div>
        {removeError && (
          <div className="form-error" role="alert">
            {removeError}
          </div>
        )}
        {loading ? (
          <Loading />
        ) : error ? (
          <ErrorState message={error} retry={retry} />
        ) : !data?.length ? (
          <Empty
            title="No interview steps"
            description="Add a step so members can schedule interviews."
          />
        ) : (
          <div className="table-scroll">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Step</th>
                  <th>Interviews</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {data.map((step) => (
                  <tr key={step.id}>
                    <td>
                      <strong>{step.name}</strong>
                    </td>
                    <td>{step.interviewCount}</td>
                    <td>
                      <div className="step-row-actions">
                        <button
                          className="btn btn-secondary btn-small"
                          disabled={!!removing}
                          onClick={() => setEditor(step)}
                        >
                          <Pencil size={14} /> Edit
                        </button>
                        <button
                          className="btn btn-danger-text btn-small"
                          disabled={!!removing}
                          onClick={() => void remove(step)}
                        >
                          <Trash2 size={14} /> {removing === step.id ? 'Removing…' : 'Remove'}
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
      {editor && (
        <StepForm
          key={editor === 'new' ? 'new' : editor.id}
          step={editor === 'new' ? undefined : editor}
          onClose={() => setEditor(null)}
        />
      )}
    </>
  );
}
