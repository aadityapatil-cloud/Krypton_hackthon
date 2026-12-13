'use client';
import { useState, useEffect } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import {
  Menu,
  X,
  ShieldCheck,
  MessageSquareText,
  LayoutDashboard,
  FileCheck2,
  Scale,
  History,
  Sparkles,
} from 'lucide-react';

const NAV_LINKS = [
  { href: '/', label: 'Home' },
  { href: '/about', label: 'About' },
  { href: '/chat', label: 'Privacy Agent' },
  { href: '/login', label: 'Login' },
  { href: '/judges-demo', label: 'Judges Demo', highlight: true },
];

const MENU_ROUTES = [
  {
    href: '/chat',
    label: 'Chat Interface',
    desc: 'Upload PDF, XML, JSON, DOC/DOCX & scan',
    icon: MessageSquareText,
  },
  {
    href: '/overview',
    label: 'Overview',
    desc: 'Agent totals, PII types & activity feed',
    icon: LayoutDashboard,
  },
  {
    href: '/documents',
    label: 'Document Score',
    desc: 'Risk scores, highlights & redaction preview',
    icon: FileCheck2,
  },
  {
    href: '/compliance',
    label: 'Compliance & DSAR',
    desc: 'Policy readiness & data subject requests',
    icon: Scale,
  },
  {
    href: '/history',
    label: 'History',
    desc: 'Audit timeline of scans and actions',
    icon: History,
  },
];

export default function Navbar() {
  const pathname = usePathname();
  const [menuOpen, setMenuOpen] = useState(false);

  useEffect(() => {
    setMenuOpen(false);
  }, [pathname]);

  useEffect(() => {
    const onKey = (e) => {
      if (e.key === 'Escape') setMenuOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  return (
    <>
      <header className="ps-navbar">
        <div className="ps-navbar-inner">
          <div className="ps-nav-left">
            <button
              type="button"
              className="ps-menu-btn"
              onClick={() => setMenuOpen(true)}
              aria-label="Open workspace menu"
              aria-expanded={menuOpen}
            >
              <Menu size={20} />
            </button>

            <Link href="/" className="ps-brand">
              <span className="ps-brand-icon" aria-hidden="true">
                <ShieldCheck size={18} color="#38BDF8" />
              </span>
              <span>PrivacyShield AI</span>
            </Link>
          </div>

          <nav className="ps-nav-links" aria-label="Primary navigation">
            {NAV_LINKS.map((item) => {
              const active = pathname === item.href;
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  className={`ps-nav-link ${active ? 'is-active' : ''} ${item.highlight ? 'is-cta' : ''}`}
                >
                  {item.highlight && <Sparkles size={14} />}
                  <span>{item.label}</span>
                </Link>
              );
            })}
          </nav>
        </div>
      </header>

      {/* Slide-out Menu Drawer */}
      <div
        className={`ps-drawer-backdrop ${menuOpen ? 'is-open' : ''}`}
        onClick={() => setMenuOpen(false)}
        aria-hidden={!menuOpen}
      />
      <aside
        className={`ps-drawer ${menuOpen ? 'is-open' : ''}`}
        aria-label="Privacy Agent workspace routes"
      >
        <div className="ps-drawer-head">
          <div className="ps-brand">
            <span className="ps-brand-icon" aria-hidden="true">
              <ShieldCheck size={17} color="#38BDF8" />
            </span>
            <span>Workspace Menu</span>
          </div>
          <button
            type="button"
            className="ps-menu-btn"
            onClick={() => setMenuOpen(false)}
            aria-label="Close workspace menu"
          >
            <X size={18} />
          </button>
        </div>

        <div className="ps-drawer-section-label">Agent &amp; Compliance Routes</div>
        <nav className="ps-drawer-nav">
          {MENU_ROUTES.map((route) => {
            const Icon = route.icon;
            const active = pathname === route.href;
            return (
              <Link
                key={route.href}
                href={route.href}
                className={`ps-drawer-link ${active ? 'is-active' : ''}`}
              >
                <span className="ps-drawer-icon">
                  <Icon size={17} />
                </span>
                <span className="ps-drawer-copy">
                  <span className="ps-drawer-title">{route.label}</span>
                  <span className="ps-drawer-desc">{route.desc}</span>
                </span>
              </Link>
            );
          })}
        </nav>

        <div className="ps-drawer-divider" />
        <div className="ps-drawer-section-label">Navigation</div>
        <div className="ps-drawer-quick">
          {NAV_LINKS.map((item) => (
            <Link
              key={item.href}
              href={item.href}
              className={`ps-drawer-chip ${pathname === item.href ? 'is-active' : ''}`}
            >
              {item.label}
            </Link>
          ))}
        </div>
      </aside>
    </>
  );
}
