'use client';
import { usePathname } from 'next/navigation';
import Navbar from './Navbar';

const DASHBOARD_ROUTES = ['/overview', '/documents', '/compliance', '/history', '/sources'];

export default function AppShell({ children }) {
  const pathname = usePathname();
  const isDashboard = DASHBOARD_ROUTES.some((r) => pathname === r || pathname.startsWith(r + '/'));

  return (
    <div className={isDashboard ? 'app-shell is-dashboard' : 'app-shell is-dark'}>
      <Navbar />
      <main className={isDashboard ? 'dashboard-main' : 'dark-main'}>{children}</main>
    </div>
  );
}
