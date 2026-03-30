import { Outlet, NavLink } from 'react-router-dom';

const navItems = [
  { to: '/page-agents', label: 'Page Agents' },
  { to: '/request-agents', label: 'Request Agents' },
  { to: '/automation-agents', label: 'Automation Agents' },
  { to: '/console-pilot', label: 'Console Pilot' },
  { to: '/executions', label: 'Execution History' },
];

export default function Layout() {
  return (
    <div className="layout">
      <aside className="sidebar">
        <div className="sidebar-brand">Scrapy Buddy</div>
        <nav className="sidebar-nav">
          {navItems.map(({ to, label }) => (
            <NavLink
              key={to}
              to={to}
              className={({ isActive }) => `sidebar-link ${isActive ? 'active' : ''}`}
            >
              {label}
            </NavLink>
          ))}
        </nav>
      </aside>
      <main className="main">
        <Outlet />
      </main>
    </div>
  );
}
