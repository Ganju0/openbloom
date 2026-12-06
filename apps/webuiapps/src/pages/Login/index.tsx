import React, { useEffect, useState } from 'react';
import styles from './index.module.scss';

interface AuthStatus {
  configured: boolean;
  authenticated: boolean;
  loopback: boolean;
  address: string;
  multiUser?: boolean;
}

const Login: React.FC = () => {
  const [status, setStatus] = useState<AuthStatus | null>(null);
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    fetch('/api/auth/status', { cache: 'no-store' })
      .then((res) => res.json())
      .then((data: AuthStatus) => {
        if (data.authenticated) {
          window.location.replace('/');
          return;
        }
        setStatus(data);
      })
      .catch(() => setError('Could not reach the auth service'));
  }, []);

  const setup = !status?.configured;
  const canSetup = setup && !!status?.loopback;

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!status) return;
    setError(null);
    if (setup) {
      if (!canSetup) {
        setError('Set the first password from the host machine.');
        return;
      }
      if (password.length < 8) {
        setError('Password must be at least 8 characters.');
        return;
      }
      if (password !== confirm) {
        setError('Passwords do not match.');
        return;
      }
    }
    setBusy(true);
    try {
      const response = await fetch(setup ? '/api/auth/setup' : '/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(
          setup || !status.multiUser
            ? { password }
            : { username: username.trim() || 'admin', password },
        ),
      });
      const data = await response.json();
      if (!response.ok) {
        setError(String(data.error || 'Authentication failed'));
        return;
      }
      window.location.replace('/');
    } catch (err) {
      setError(String(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className={styles.page}>
      <form className={styles.card} onSubmit={submit}>
        <div className={styles.logo}>OpenBloom</div>
        <div className={styles.title}>{setup ? 'Set a host password' : 'Sign in'}</div>
        {setup ? (
          <p className={styles.note}>
            {canSetup
              ? 'This is the first run. Set a password for this OpenBloom host.'
              : 'Authentication has not been configured. Set the first password from the host machine.'}
          </p>
        ) : (
          <p className={styles.note}>Signed-in sessions last 30 days.</p>
        )}
        {!setup && status?.multiUser && (
          <>
            <label className={styles.label} htmlFor="openroom-username">
              Username
            </label>
            <input
              id="openroom-username"
              className={styles.input}
              type="text"
              value={username}
              onChange={(event) => setUsername(event.target.value)}
              placeholder="admin"
              disabled={!status || busy}
              autoFocus
              autoComplete="username"
            />
          </>
        )}
        <label className={styles.label} htmlFor="openroom-password">
          Password
        </label>
        <input
          id="openroom-password"
          className={styles.input}
          type="password"
          value={password}
          onChange={(event) => setPassword(event.target.value)}
          disabled={!status || (setup && !canSetup) || busy}
          autoFocus={setup || !status?.multiUser}
          autoComplete={setup ? 'new-password' : 'current-password'}
        />
        {setup && (
          <>
            <label className={styles.label} htmlFor="openroom-confirm">
              Confirm password
            </label>
            <input
              id="openroom-confirm"
              className={styles.input}
              type="password"
              value={confirm}
              onChange={(event) => setConfirm(event.target.value)}
              disabled={!canSetup || busy}
              autoComplete="new-password"
            />
          </>
        )}
        {error && <div className={styles.error}>{error}</div>}
        <button className={styles.button} type="submit" disabled={!status || busy}>
          {busy ? 'Working…' : setup ? 'Set password' : 'Sign in'}
        </button>
        {status && (
          <div className={styles.footer}>
            Client {status.address || 'unknown'}
            {status.loopback ? ' · host-local' : ' · remote'}
          </div>
        )}
      </form>
    </div>
  );
};

export default Login;
