'use client';
import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { ShieldCheck, Lock } from 'lucide-react';

export default function LoginPage() {
  const router = useRouter();
  const [email, setEmail] = useState('reviewer@privacyshield.demo');
  const [password, setPassword] = useState('••••••••••••');
  const [status, setStatus] = useState('');

  const handleSubmit = (e) => {
    e.preventDefault();
    setStatus('Signed in (Demo mode). Redirecting to Privacy Agent…');
    setTimeout(() => router.push('/chat'), 600);
  };

  return (
    <div className="ps-page-container" style={{ maxWidth: 480, paddingTop: 64 }}>
      <div className="ps-dark-card">
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 8 }}>
          <span className="ps-brand-icon"><ShieldCheck size={18} color="#38BDF8" /></span>
          <h1 style={{ fontSize: '1.35rem', fontWeight: 700, margin: 0 }}>Sign in to PrivacyShield AI</h1>
        </div>
        <p style={{ color: '#94A3B8', fontSize: '0.88rem', marginBottom: 20 }}>
          Demo authentication — no external credentials required.
        </p>

        <form onSubmit={handleSubmit} className="ps-form">
          <label className="ps-label">
            Work Email
            <input
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="ps-input"
            />
          </label>

          <label className="ps-label">
            Password
            <input
              type="password"
              required
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="ps-input"
            />
          </label>

          {status && <p style={{ color: '#22C55E', fontSize: '0.84rem', marginBottom: 12 }}>{status}</p>}

          <button type="submit" className="ps-btn ps-btn-primary" style={{ width: '100%' }}>
            <Lock size={15} />
            <span>Continue in Demo Mode</span>
          </button>
        </form>
      </div>
    </div>
  );
}
