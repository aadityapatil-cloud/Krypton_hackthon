import Link from 'next/link';
import {
  Box,
  MessageSquareText,
  LayoutDashboard,
  FileCheck2,
  Scale,
  History,
  ArrowRight,
} from 'lucide-react';

const DEMO_CARDS = [
  {
    href: '/#pipeline-3d',
    title: '1. Interactive 3D Pipeline (01 → 06)',
    desc: 'Watch 36 document chunks move across 6 glass slabs, reject a flagged PII cube at Step 04, and re-route the missed amber cube from Step 06.',
    icon: Box,
    accent: '#38BDF8',
  },
  {
    href: '/chat',
    title: '2. Chat Interface & Document Upload',
    desc: 'Upload PDF, XML, JSON, or DOC/DOCX files to detect PII, preview redacted output, and sync scans to the compliance dashboard.',
    icon: MessageSquareText,
    accent: '#8B5CF6',
  },
  {
    href: '/overview',
    title: '3. Privacy Overview Dashboard',
    desc: 'Inspect total documents scanned, PII breakdown by type, risk distribution donut, and live agent activity.',
    icon: LayoutDashboard,
    accent: '#22C55E',
  },
  {
    href: '/documents',
    title: '4. Document Score & Review',
    desc: 'Inspect per-document risk scores, side-by-side highlighted PII vs redacted output, and approve or reject items.',
    icon: FileCheck2,
    accent: '#F59E0B',
  },
  {
    href: '/compliance',
    title: '5. Compliance & DSAR',
    desc: 'Review privacy readiness checks and process Data Subject Access Requests (DSAR) on demo records.',
    icon: Scale,
    accent: '#38BDF8',
  },
  {
    href: '/history',
    title: '6. Audit History Timeline',
    desc: 'Trace every scan, redaction decision, and verification pass chronologically.',
    icon: History,
    accent: '#8B5CF6',
  },
];

export default function JudgesDemoPage() {
  return (
    <div className="ps-page-container">
      <div className="ps-page-head">
        <div>
          <span className="ps-eyebrow">Guided Evaluation · Judges Demo</span>
          <h1 className="ps-h1">PrivacyShield AI — End-to-End Walkthrough</h1>
          <p className="ps-lead">
            Jump directly into any stage of the demo workflow below. All records, scores, and reports use sample demo data.
          </p>
        </div>
        <span className="ps-demo-badge">Demo mode · sample data</span>
      </div>

      <div className="ps-grid-3">
        {DEMO_CARDS.map((card) => {
          const Icon = card.icon;
          return (
            <Link key={card.href} href={card.href} className="ps-dark-card ps-dark-card-link">
              <div className="ps-card-icon">
                <Icon size={20} color={card.accent} />
              </div>
              <h3>{card.title}</h3>
              <p>{card.desc}</p>
              <span className="ps-card-cta">
                Open view <ArrowRight size={14} />
              </span>
            </Link>
          );
        })}
      </div>
    </div>
  );
}
