import Link from 'next/link';
import { ShieldCheck, Eye, SlidersHorizontal, CheckCircle2 } from 'lucide-react';

export default function AboutPage() {
  return (
    <div className="ps-page-container">
      <div className="ps-page-head">
        <div>
          <span className="ps-eyebrow">About PrivacyShield AI</span>
          <h1 className="ps-h1">Automated PII Redaction &amp; Privacy Compliance Agent</h1>
          <p className="ps-lead">
            Protect Personal Data. Build Digital Trust. Designed for teams that store, analyse, or share customer documents with human-in-the-loop review and second-pass verification.
          </p>
        </div>
        <span className="ps-demo-badge">Demo mode · sample data</span>
      </div>

      <div className="ps-grid-3">
        <div className="ps-dark-card">
          <div className="ps-card-icon"><Eye size={20} color="#38BDF8" /></div>
          <h3>Explainable Detections</h3>
          <p>Every flagged item reports its PII category, document location, and detection method so reviewers understand why it was marked.</p>
        </div>

        <div className="ps-dark-card">
          <div className="ps-card-icon"><SlidersHorizontal size={20} color="#8B5CF6" /></div>
          <h3>Human Control First</h3>
          <p>Reviewers can approve, reject, or adjust detections before redaction runs — reducing accidental over-masking on operational files.</p>
        </div>

        <div className="ps-dark-card">
          <div className="ps-card-icon"><CheckCircle2 size={20} color="#22C55E" /></div>
          <h3>Second-Pass Verification</h3>
          <p>After redaction, outputs are re-scanned and any remaining exposure is surfaced openly with a Needs Review status rather than hidden.</p>
        </div>
      </div>

      <div className="ps-dark-card" style={{ marginTop: 24 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 10 }}>
          <ShieldCheck size={20} color="#38BDF8" />
          <h3 style={{ margin: 0 }}>Project Details</h3>
        </div>
        <p style={{ color: '#94A3B8', marginBottom: 16 }}>
          Built for hackathon evaluation and live compliance demonstration. Team: <strong style={{ color: '#F8FAFC' }}>[Team Name]</strong> · College: <strong style={{ color: '#F8FAFC' }}>[College]</strong> · Members: <strong style={{ color: '#F8FAFC' }}>[Members]</strong>.
        </p>
        <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap' }}>
          <Link href="/judges-demo" className="ps-btn ps-btn-primary">Open Judges Demo</Link>
          <Link href="/chat" className="ps-btn ps-btn-secondary">Try Chat Interface</Link>
        </div>
      </div>
    </div>
  );
}
