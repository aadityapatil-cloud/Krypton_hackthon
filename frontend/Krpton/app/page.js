'use client';
import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import Pipeline3D from './components/Pipeline3D';

const STAT_CARDS = [
  { label: 'Entities found', count: 100, suffix: '', cls: '', note: 'Detected across sample TXT & CSV input' },
  { label: 'Redacted', count: 96, suffix: '', cls: 'is-green', note: 'Replaced with typed placeholders' },
  { label: 'Remaining', count: 4, suffix: '', cls: 'is-amber', note: 'Flagged during second-pass verification' },
  { label: 'Leak rate', count: 4, suffix: '%', cls: 'is-red', note: 'Reported openly before export' },
  { label: 'PII categories', count: 6, suffix: '', cls: 'is-blue', note: 'Distinct personal data types tracked' },
];

const PIPELINE_7 = ['Upload', 'Scan', 'Detect', 'Review', 'Redact', 'Verify', 'Report'];

const PII_CHIPS = [
  { name: 'Person Name', color: '#8B5CF6' },
  { name: 'Email Address', color: '#38BDF8' },
  { name: 'Phone Number', color: '#F59E0B' },
  { name: 'Street Address', color: '#22C55E' },
  { name: 'Username', color: '#EF4444' },
  { name: 'Personal URL', color: '#38BDF8' },
];

export default function HomeLandingPage() {
  const [redactionPhase, setRedactionPhase] = useState('scanning');
  const [redactionPaused, setRedactionPaused] = useState(false);
  const [litStages, setLitStages] = useState(0);
  const statsRef = useRef(null);
  const pipeline7Ref = useRef(null);
  const [counts, setCounts] = useState(STAT_CARDS.map(() => 0));

  // Live Redaction Loop
  useEffect(() => {
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (reduced) {
      setRedactionPhase('replaced');
      setRedactionPaused(true);
      return;
    }
    if (redactionPaused) return;

    const order = [
      { name: 'scanning', ms: 1450 },
      { name: 'highlighted', ms: 1850 },
      { name: 'replaced', ms: 2400 },
    ];
    let idx = order.findIndex((o) => o.name === redactionPhase);
    if (idx < 0) idx = 0;

    const id = window.setTimeout(() => {
      const next = order[(idx + 1) % order.length];
      setRedactionPhase(next.name);
    }, order[idx].ms);

    return () => window.clearTimeout(id);
  }, [redactionPhase, redactionPaused]);

  // One-time Stat Count-Up on Scroll
  useEffect(() => {
    const el = statsRef.current;
    if (!el) return;
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (reduced) {
      setCounts(STAT_CARDS.map((s) => s.count));
      return;
    }

    let triggered = false;
    const obs = new IntersectionObserver(
      (entries) => {
        if (triggered || !entries[0]?.isIntersecting) return;
        triggered = true;
        obs.disconnect();

        const start = performance.now();
        const duration = 900;
        const tick = (now) => {
          const p = Math.min(1, (now - start) / duration);
          const eased = 1 - Math.pow(1 - p, 3);
          setCounts(STAT_CARDS.map((s) => Math.round(s.count * eased)));
          if (p < 1) requestAnimationFrame(tick);
        };
        requestAnimationFrame(tick);
      },
      { threshold: 0.2 }
    );

    obs.observe(el);
    return () => obs.disconnect();
  }, []);

  // 7-Stage Pipeline sequential light-up on Scroll
  useEffect(() => {
    const el = pipeline7Ref.current;
    if (!el) return;
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (reduced) {
      setLitStages(PIPELINE_7.length);
      return;
    }

    let triggered = false;
    const timers = [];
    const obs = new IntersectionObserver(
      (entries) => {
        if (triggered || !entries[0]?.isIntersecting) return;
        triggered = true;
        obs.disconnect();
        PIPELINE_7.forEach((_, i) => {
          timers.push(window.setTimeout(() => setLitStages(i + 1), i * 210));
        });
      },
      { threshold: 0.2 }
    );

    obs.observe(el);
    return () => {
      obs.disconnect();
      timers.forEach((t) => window.clearTimeout(t));
    };
  }, []);

  const badgeInfo =
    redactionPhase === 'scanning'
      ? { cls: 'is-scanning', text: 'Scanning document…' }
      : redactionPhase === 'highlighted'
      ? { cls: 'is-highlighted', text: '3 PII entities detected' }
      : { cls: 'is-redacted', text: 'Redacted with placeholders' };

  return (
    <div className="landing-wrap">
      {/* 2. Status Pill & 3. Hero */}
      <section className="ps-section ps-hero">
        <div className="ps-container">
          <div className="status-pill hero-animate" role="status">
            <span className="status-dot" aria-hidden="true" />
            <span>Demo mode · sample data only</span>
          </div>

          <h1 className="hero-title hero-animate delay-1">
            <span>PrivacyShield AI</span>
          </h1>
          <p className="hero-subname hero-animate delay-1">
            Automated PII Redaction &amp; Privacy Compliance Agent
          </p>
          <p className="hero-tagline hero-animate delay-2">
            Protect Personal Data. Build Digital Trust.
          </p>

          <div className="hero-rows hero-animate delay-3">
            <div className="hero-row">
              <span className="hero-row-label">What</span>
              <span className="hero-row-text">Finds and redacts personal information in PDF, XML, JSON, DOC, TXT, and CSV files.</span>
            </div>
            <div className="hero-row">
              <span className="hero-row-label">For</span>
              <span className="hero-row-text">Teams that store, analyse or share customer data.</span>
            </div>
            <div className="hero-row">
              <span className="hero-row-label">Why trust it</span>
              <span className="hero-row-text">Every output is scanned again; what remains is shown.</span>
            </div>
            <div className="hero-row">
              <span className="hero-row-label">Try it</span>
              <span className="hero-row-text">Run a sample document through the full workflow.</span>
            </div>
          </div>

          <div className="hero-actions hero-animate delay-4">
            <Link href="/chat" className="ps-btn ps-btn-primary">Start Protecting Data</Link>
            <a href="#pipeline-3d" className="ps-btn ps-btn-secondary">Learn How It Works</a>
          </div>
        </div>
      </section>

      {/* Interactive Three.js 3D Pipeline (01 -> 06) */}
      <section className="ps-section" id="pipeline-3d" style={{ paddingTop: 18 }}>
        <div className="ps-container">
          <div className="section-header">
            <div>
              <div className="section-eyebrow">Interactive 3D Pipeline</div>
              <h2 className="section-title">Follow a sample document from Upload to Verification</h2>
            </div>
            <span className="demo-tag">Demo data</span>
          </div>
          <Pipeline3D />
        </div>
      </section>

      {/* 4. Live Redaction Preview Card */}
      <section className="ps-section" id="live-demo" style={{ paddingTop: 18 }}>
        <div className="ps-container">
          <div className="ps-card redaction-card">
            <div className="redaction-top">
              <div className="redaction-meta">
                <span className="redaction-label">Live Redaction Preview</span>
                <span className={`stage-badge ${badgeInfo.cls}`}>{badgeInfo.text}</span>
              </div>
              <button
                type="button"
                className="pause-btn"
                aria-pressed={redactionPaused}
                onClick={() => setRedactionPaused((p) => !p)}
              >
                <span aria-hidden="true">{redactionPaused ? '▶' : '❚❚'}</span>
                <span>{redactionPaused ? 'Resume' : 'Pause'}</span>
              </button>
            </div>

            <div className={`redaction-viewport ${redactionPhase}`} aria-live="polite">
              <div className="scan-line" aria-hidden="true" />
              My name is{' '}
              <span className="pii-token pii-person">
                {redactionPhase === 'replaced' ? '[PERSON]' : 'Rahul Sharma'}
              </span>
              . Email:{' '}
              <span className="pii-token pii-email">
                {redactionPhase === 'replaced' ? '[EMAIL]' : 'rahul@example.com'}
              </span>
              . Phone:{' '}
              <span className="pii-token pii-phone">
                {redactionPhase === 'replaced' ? '[PHONE]' : '9876543210'}
              </span>
              .
            </div>

            <div className="redaction-legend">
              <span className="legend-item">
                <span className="legend-swatch" style={{ background: '#8B5CF6' }} />
                Person Name → [PERSON]
              </span>
              <span className="legend-item">
                <span className="legend-swatch" style={{ background: '#38BDF8' }} />
                Email Address → [EMAIL]
              </span>
              <span className="legend-item">
                <span className="legend-swatch" style={{ background: '#F59E0B' }} />
                Phone Number → [PHONE]
              </span>
            </div>
          </div>
        </div>
      </section>

      {/* 5. Six Stat Cards */}
      <section className="ps-section" id="stats" ref={statsRef}>
        <div className="ps-container">
          <div className="section-header">
            <div>
              <div className="section-eyebrow">Sample Verification Snapshot</div>
              <h2 className="section-title">What a post-redaction report looks like</h2>
            </div>
            <span className="demo-tag">Demo data</span>
          </div>

          <div className="stats-grid">
            {STAT_CARDS.map((s, idx) => (
              <div className="ps-card ps-card-hoverable stat-card" key={s.label}>
                <div className="stat-top">
                  <span className="stat-label">{s.label}</span>
                  <span className="stat-demo-mini">Demo data</span>
                </div>
                <div className={`stat-value ${s.cls}`}>
                  {counts[idx]}
                  {s.suffix}
                </div>
                <span className="stat-note">{s.note}</span>
              </div>
            ))}

            <div className="ps-card ps-card-hoverable stat-card">
              <div className="stat-top">
                <span className="stat-label">Verification status</span>
                <span className="stat-demo-mini">Demo data</span>
              </div>
              <div className="stat-status-pill">Needs Review</div>
              <span className="stat-note">Held for human check when items remain</span>
            </div>
          </div>
        </div>
      </section>

      {/* 6. Three Steps */}
      <section className="ps-section" id="three-steps">
        <div className="ps-container">
          <div className="section-header">
            <div>
              <div className="section-eyebrow">Workflow</div>
              <h2 className="section-title">Three steps</h2>
            </div>
          </div>

          <div className="steps-grid">
            <div className="ps-card ps-card-hoverable step-card">
              <div className="step-num">01</div>
              <h3 className="step-title">Upload</h3>
              <p className="step-desc">Load a PDF, XML, JSON, DOC, TXT, or CSV file containing customer text.</p>
            </div>
            <div className="ps-card ps-card-hoverable step-card">
              <div className="step-num">02</div>
              <h3 className="step-title">Detect &amp; Review</h3>
              <p className="step-desc">Inspect each flagged item, see why it matched, and decide what to mask.</p>
            </div>
            <div className="ps-card ps-card-hoverable step-card">
              <div className="step-num">03</div>
              <h3 className="step-title">Redact &amp; Verify</h3>
              <p className="step-desc">Apply redactions, re-scan the output, and review any remaining exposure.</p>
            </div>
          </div>
        </div>
      </section>

      {/* 7. What Makes It Different */}
      <section className="ps-section" id="verification">
        <div className="ps-container">
          <div className="section-header">
            <div>
              <div className="section-eyebrow">Verification &amp; Control</div>
              <h2 className="section-title">What makes it different</h2>
            </div>
          </div>

          <div className="diff-grid">
            <div className="ps-card ps-card-hoverable diff-card">
              <div>
                <h3 className="diff-title">Explains what was flagged</h3>
                <p className="diff-desc">Shows category, exact location, and detection method for every match.</p>
              </div>
              <div className="diff-example">
                <div className="ex-row"><span className="ex-key">Match</span><span className="ex-val-blue">rahul@example.com</span></div>
                <div className="ex-row"><span className="ex-key">Category</span><span className="ex-val-purple">Email Address</span></div>
                <div className="ex-row"><span className="ex-key">Location</span><span>Line 1, Col 33</span></div>
                <div className="ex-row"><span className="ex-key">Method</span><span>Pattern rule</span></div>
              </div>
            </div>

            <div className="ps-card ps-card-hoverable diff-card">
              <div>
                <h3 className="diff-title">Human control</h3>
                <p className="diff-desc">Approve, reject, or edit each detection before anything is changed.</p>
              </div>
              <div className="diff-example">
                <div className="ex-row"><span className="ex-key">Item</span><span>Rahul Sharma → [PERSON]</span></div>
                <div className="control-pills">
                  <span className="control-pill pill-approve">Approve</span>
                  <span className="control-pill pill-reject">Reject</span>
                  <span className="control-pill pill-edit">Edit</span>
                </div>
              </div>
            </div>

            <div className="ps-card ps-card-hoverable diff-card">
              <div>
                <h3 className="diff-title">Verifies redaction</h3>
                <p className="diff-desc">Re-scans the redacted file and reports any remaining exposure clearly.</p>
              </div>
              <div className="diff-example">
                <div className="ex-row"><span className="ex-key">Re-scan</span><span className="ex-val-green">Completed</span></div>
                <div className="ex-row"><span className="ex-key">Remaining</span><span className="ex-val-amber">4 items · Needs Review</span></div>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* 8. How It Works (7 Stages) */}
      <section className="ps-section" id="how-it-works" ref={pipeline7Ref}>
        <div className="ps-container">
          <div className="section-header">
            <div>
              <div className="section-eyebrow">End-to-End Pipeline</div>
              <h2 className="section-title">How it works</h2>
              <p className="section-subtitle">Seven transparent stages from raw file ingestion to post-redaction verification report.</p>
            </div>
          </div>

          <div className="ps-card pipeline-panel">
            <div className="pipeline-track" role="list">
              {PIPELINE_7.map((stage, idx) => (
                <div
                  key={stage}
                  role="listitem"
                  className={`pipeline-stage ${idx < litStages ? 'is-lit' : ''}`}
                >
                  <span className="pipeline-index">0{idx + 1}</span>
                  <span className="pipeline-name">{stage}</span>
                  <span className="pipeline-dot" aria-hidden="true" />
                </div>
              ))}
            </div>
          </div>
        </div>
      </section>

      {/* 9. Supported PII Chips */}
      <section className="ps-section" id="supported-pii">
        <div className="ps-container">
          <div className="section-header">
            <div>
              <div className="section-eyebrow">Coverage</div>
              <h2 className="section-title">Supported PII categories</h2>
            </div>
          </div>

          <div className="chips-wrap">
            {PII_CHIPS.map((c) => (
              <span key={c.name} className="pii-chip">
                <span className="chip-dot" style={{ background: c.color }} />
                {c.name}
              </span>
            ))}
          </div>
        </div>
      </section>

      {/* 10. Footer */}
      <footer className="site-footer">
        <div className="ps-container footer-inner">
          <div className="footer-meta">
            <div className="footer-title">PrivacyShield AI</div>
            <div>[Team Name] · [College] · [Members]</div>
          </div>
          <div className="footer-links">
            <Link href="/judges-demo" className="footer-link">Judges Demo</Link>
            <Link href="/overview" className="footer-link">Overview</Link>
            <a href="#" className="footer-link">GitHub</a>
          </div>
        </div>
      </footer>
    </div>
  );
}
