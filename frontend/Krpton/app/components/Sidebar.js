'use client';
import Link from 'next/link';
import { usePathname } from 'next/navigation';

const LINKS = [['/', 'Overview'], ['/documents', 'Document scores'], ['/compliance', 'Compliance & DSAR'], ['/history', 'History'], ['/sources', 'Sources']];

export default function Sidebar() {
  const path = usePathname();
  return (
    <nav className="sidebar">
      <div className="brand">PrivacyAgent</div>
      {LINKS.map(([href, label]) => (
        <Link key={href} href={href} className={path === href ? 'active' : ''}>{label}</Link>
      ))}
    </nav>
  );
}
