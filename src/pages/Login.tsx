import { useState } from 'react';
import { CheckCircle2, LoaderCircle } from 'lucide-react';
import { api } from '../api';
import { useAuth, useData } from '../hooks';
import { Field, Logo, submitHandler } from '../components';

export function Login() {
  const { reload } = useAuth();
  const [mode, setMode] = useState<'login' | 'register' | 'submitted'>('login');
  const [form, setForm] = useState({
    name: '',
    email: '',
    password: '',
    role: 'USER',
    adminId: '',
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const {
    data: admins,
    loading: loadingAdmins,
    error: adminError,
    retry,
  } = useData<{ id: string; name: string }[]>('/auth/admins');
  const change = (key: keyof typeof form, value: string) =>
    setForm((f) => ({ ...f, [key]: value }));
  const switchMode = (next: 'login' | 'register') => {
    setMode(next);
    setError('');
    setForm((f) => ({ ...f, password: '' }));
  };
  const submit = async () => {
    setBusy(true);
    setError('');
    try {
      if (mode === 'login') {
        await api('/auth/login', {
          method: 'POST',
          body: JSON.stringify({ email: form.email, password: form.password }),
        });
        await reload();
      } else {
        const result = await api<{ message: string }>('/auth/register', {
          method: 'POST',
          body: JSON.stringify({ ...form, adminId: form.role === 'USER' ? form.adminId : null }),
        });
        setMessage(result.message);
        setForm((f) => ({ ...f, password: '' }));
        setMode('submitted');
      }
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <main className="simple-auth">
      <div className="simple-auth-brand">
        <Logo />
        <p>Candidate Management System</p>
      </div>
      <section className="simple-auth-card">
        {mode === 'submitted' ? (
          <div className="registration-success" role="status">
            <CheckCircle2 size={38} />
            <h1>Registration submitted</h1>
            <p>{message}</p>
            <p>You can sign in once your account is approved.</p>
            <button className="btn btn-primary" onClick={() => switchMode('login')}>
              Back to sign in
            </button>
          </div>
        ) : (
          <>
            <h1>{mode === 'login' ? 'Sign in' : 'Create an account'}</h1>
            <p className="simple-auth-description">
              {mode === 'login'
                ? 'Enter your email and password to continue.'
                : 'Your account will need approval before you can sign in.'}
            </p>
            <form onSubmit={submitHandler(submit)}>
              {mode === 'register' && (
                <>
                  <Field label="Account type">
                    <select
                      value={form.role}
                      onChange={(e) => {
                        change('role', e.target.value);
                        change('adminId', '');
                      }}
                    >
                      <option value="USER">User</option>
                      <option value="ADMIN">Admin</option>
                    </select>
                  </Field>
                  <Field label="Full name">
                    <input
                      required
                      autoComplete="name"
                      maxLength={120}
                      value={form.name}
                      onChange={(e) => change('name', e.target.value)}
                    />
                  </Field>
                </>
              )}
              <Field label="Email address">
                <input
                  required
                  type="email"
                  autoComplete="username"
                  maxLength={254}
                  value={form.email}
                  onChange={(e) => change('email', e.target.value)}
                  placeholder="you@example.com"
                />
              </Field>
              <Field
                label="Password"
                hint={mode === 'register' ? 'At least 8 characters.' : undefined}
              >
                <input
                  required
                  type="password"
                  aria-label="Password"
                  autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
                  minLength={mode === 'register' ? 8 : undefined}
                  maxLength={mode === 'register' ? 72 : undefined}
                  value={form.password}
                  onChange={(e) => change('password', e.target.value)}
                  placeholder="Enter your password"
                />
              </Field>
              {mode === 'register' && form.role === 'USER' && (
                <Field label="Your admin" hint="This admin will review your account request.">
                  <select
                    aria-label="Your admin"
                    required
                    value={form.adminId}
                    onChange={(e) => change('adminId', e.target.value)}
                    disabled={loadingAdmins || !admins?.length}
                  >
                    <option value="">
                      {loadingAdmins ? 'Loading admins…' : 'Choose your admin'}
                    </option>
                    {admins?.map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.name}
                      </option>
                    ))}
                  </select>
                  {adminError ? (
                    <span role="alert">
                      Could not load admins.{' '}
                      <button type="button" className="text-button" onClick={retry}>
                        Try again
                      </button>
                    </span>
                  ) : (
                    !loadingAdmins &&
                    !admins?.length && (
                      <small>
                        No approved admins yet. An admin must be created or approved first.
                      </small>
                    )
                  )}
                </Field>
              )}
              {mode === 'register' && form.role === 'ADMIN' && (
                <p className="registration-note">The super admin will review your registration.</p>
              )}
              {error && (
                <p className="form-error" role="alert">
                  {error}
                </p>
              )}
              <button
                className="btn btn-primary simple-auth-submit"
                disabled={busy || (mode === 'register' && form.role === 'USER' && !admins?.length)}
              >
                {busy && <LoaderCircle size={16} className="spin" />}
                {busy ? 'Please wait…' : mode === 'login' ? 'Sign in' : 'Submit registration'}
              </button>
            </form>
            <div className="simple-auth-switch">
              {mode === 'login' ? (
                <>
                  Need an account?{' '}
                  <button
                    type="button"
                    className="text-button"
                    onClick={() => switchMode('register')}
                  >
                    Create an account
                  </button>
                </>
              ) : (
                <>
                  Already have an account?{' '}
                  <button type="button" className="text-button" onClick={() => switchMode('login')}>
                    Sign in
                  </button>
                </>
              )}
            </div>
          </>
        )}
      </section>
      {mode === 'login' && (
        <p className="simple-auth-help">Forgot your password? Contact your admin.</p>
      )}
    </main>
  );
}
