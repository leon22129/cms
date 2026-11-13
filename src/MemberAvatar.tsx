import { useEffect, useRef, useState } from 'react';
import { Upload } from 'lucide-react';
import type { User } from '../shared/types';
import { Avatar, FormFooter, Modal, submitHandler } from './components';
import { api, refreshData } from './api';
import { useAuth, useToast } from './hooks';

export function AvatarUpload({
  name,
  value,
  onChange,
  disabled = false,
  onBusyChange,
}: {
  name: string;
  value: string;
  onChange: (value: string) => void;
  disabled?: boolean;
  onBusyChange?: (busy: boolean) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const request = useRef(0);
  useEffect(
    () => () => {
      request.current++;
    },
    [],
  );

  async function read(file?: File) {
    if (!file) return;
    setError('');
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type) || file.size > 1_048_576) {
      setError('Choose a PNG, JPG, or WebP image up to 1 MB.');
      return;
    }
    const version = ++request.current;
    setBusy(true);
    onBusyChange?.(true);
    try {
      const source = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result));
        reader.onerror = () => reject(reader.error);
        reader.readAsDataURL(file);
      });
      const image = new Image();
      image.src = source;
      await image.decode();
      if (!image.naturalWidth || !image.naturalHeight) throw new Error('Invalid image');
      const side = Math.min(image.naturalWidth, image.naturalHeight);
      const canvas = document.createElement('canvas');
      canvas.width = canvas.height = Math.min(256, side);
      const context = canvas.getContext('2d');
      if (!context) throw new Error('Could not prepare the image');
      context.drawImage(
        image,
        (image.naturalWidth - side) / 2,
        (image.naturalHeight - side) / 2,
        side,
        side,
        0,
        0,
        canvas.width,
        canvas.height,
      );
      if (version === request.current) onChange(canvas.toDataURL('image/png'));
    } catch {
      if (version === request.current)
        setError('Could not read this image. Please choose another file.');
    } finally {
      if (version === request.current) {
        setBusy(false);
        onBusyChange?.(false);
      }
    }
  }

  return (
    <div className="member-avatar-field">
      <div className="photo-upload member-avatar-upload">
        <Avatar name={name || 'Member'} photo={value} size="large" />
        <div>
          <label className="btn btn-secondary btn-small">
            <Upload size={14} aria-hidden="true" /> {busy ? 'Preparing…' : 'Upload avatar'}
            <input
              type="file"
              aria-label="Upload avatar"
              accept="image/png,image/jpeg,image/webp"
              className="visually-hidden"
              disabled={disabled || busy}
              onChange={(event) => {
                const file = event.target.files?.[0];
                event.target.value = '';
                void read(file);
              }}
            />
          </label>
          <small>PNG, JPG or WebP. Up to 1 MB.</small>
        </div>
        {value && (
          <button
            type="button"
            className="text-button"
            disabled={disabled || busy}
            onClick={() => {
              setError('');
              onChange('');
            }}
          >
            Remove avatar
          </button>
        )}
      </div>
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}

export function MemberAvatarForm({ member, onClose }: { member: User; onClose: () => void }) {
  const { user, reload } = useAuth();
  const [avatar, setAvatar] = useState(member.avatar || '');
  const [processing, setProcessing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const toast = useToast();
  const save = async () => {
    if (saving || processing) return;
    setSaving(true);
    setError('');
    try {
      await api(member.id === user!.id ? '/auth/avatar' : `/users/${member.id}/avatar`, {
        method: 'PUT',
        body: JSON.stringify({ avatar }),
      });
      if (member.id === user!.id) await reload();
      refreshData();
      toast(avatar ? 'Avatar updated.' : 'Avatar removed.');
      onClose();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSaving(false);
    }
  };
  return (
    <Modal title="Update avatar" subtitle={member.name} onClose={onClose}>
      <form onSubmit={submitHandler(save)}>
        <div className="modal-body">
          <AvatarUpload
            name={member.name}
            value={avatar}
            onChange={setAvatar}
            disabled={saving}
            onBusyChange={setProcessing}
          />
          {error && (
            <p className="form-error" role="alert">
              {error}
            </p>
          )}
        </div>
        <FormFooter onClose={onClose} saving={saving || processing} label="Save avatar" />
      </form>
    </Modal>
  );
}
