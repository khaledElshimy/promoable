'use client';
// Get started: create an account, or sign in. Then the client goes to /account/ to set up a campaign.
import { useEffect, useState } from 'react';
import Link from 'next/link';
import { api, setToken, getToken, TERMS_VERSION } from '../lib/api';

const BASE = process.env.NEXT_PUBLIC_BASE_PATH || '';
const goAccount = () => { window.location.assign(BASE + '/account/'); };

export default function StartForm() {
  const [mode, setMode] = useState('signup'); // signup | login
  const [sending, setSending] = useState(false);
  const [message, setMessage] = useState('');
  const [signedIn, setSignedIn] = useState(false);

  useEffect(() => {
    setSignedIn(!!getToken());
    if (window.location.hash === '#signin') setMode('login');
  }, []);

  function switchTo(m) { setMode(m); setMessage(''); }

  async function submit(e) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    setSending(true);
    setMessage('');
    try {
      const r = mode === 'signup'
        ? await api('POST', '/auth/signup', {
          name: f.get('name'), email: f.get('email'), company: f.get('company'), phone: f.get('phone'), password: f.get('password'),
          consent: f.get('terms') === 'on', termsVersion: TERMS_VERSION, marketing: f.get('marketing') === 'on',
        })
        : await api('POST', '/auth/login', { email: f.get('email'), password: f.get('password') });
      setToken(r.token);
      goAccount();
    } catch (err) {
      setMessage(err.message);
      if (err.code === 'an account with this email already exists') setMode('login');
      setSending(false);
    }
  }

  return (
    <div className="card start">
      {signedIn && (
        <p className="msg ok">You are already signed in. <Link href="/account/">Go to your campaigns</Link></p>
      )}
      <div className="tabs" role="tablist" aria-label="Account">
        <button type="button" role="tab" aria-selected={mode === 'signup'} className={mode === 'signup' ? 'sel' : ''} onClick={() => switchTo('signup')}>Create account</button>
        <button type="button" role="tab" aria-selected={mode === 'login'} className={mode === 'login' ? 'sel' : ''} onClick={() => switchTo('login')}>Sign in</button>
      </div>
      <form onSubmit={submit} aria-label={mode === 'signup' ? 'Create account' : 'Sign in'} key={mode}>
        {mode === 'signup' && (
          <>
            <label className="f"><span>Full name</span><input name="name" autoComplete="name" required minLength={2} maxLength={100} /></label>
            <label className="f"><span>Company or agency</span><input name="company" autoComplete="organization" required minLength={2} maxLength={120} /></label>
          </>
        )}
        <label className="f"><span>Work email</span><input name="email" type="email" autoComplete="email" required maxLength={200} /></label>
        {mode === 'signup' && (
          <label className="f"><span>Mobile or WhatsApp (optional)</span><input name="phone" type="tel" autoComplete="tel" inputMode="tel" maxLength={20} /></label>
        )}
        <label className="f">
          <span>Password{mode === 'signup' ? ' (at least 10 characters)' : ''}</span>
          <input name="password" type="password" autoComplete={mode === 'signup' ? 'new-password' : 'current-password'} required minLength={mode === 'signup' ? 10 : 1} maxLength={200} />
        </label>
        {mode === 'signup' && (
          <>
            <label className="ck">
              <input type="checkbox" name="terms" required />
              <span>I agree to the <Link href="/terms/">Terms</Link> and <Link href="/privacy/">Privacy Policy</Link></span>
            </label>
            <label className="ck">
              <input type="checkbox" name="marketing" />
              <span>Send me occasional news about Promoable (optional)</span>
            </label>
          </>
        )}
        {message && <p className="msg" role="alert">{message}</p>}
        <button className="btn pri full" type="submit" disabled={sending}>
          {sending ? 'Please wait…' : mode === 'signup' ? 'Create my account' : 'Sign in'}
        </button>
        {mode === 'login' && <p className="note">Forgot your password? Contact the Promoable team and we will reset it for you.</p>}
      </form>
    </div>
  );
}
