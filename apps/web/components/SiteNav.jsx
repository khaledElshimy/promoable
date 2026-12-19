import Link from 'next/link';
import { BRAND, NAV } from '../lib/content';

export default function SiteNav() {
  return (
    <nav className="top" aria-label="Main">
      <Link href="/" className="logo">
        <span className="dot" aria-hidden="true" />
        {BRAND}
      </Link>
      <ul>
        {NAV.map((n) => (
          <li key={n.href}>
            <Link href={n.href}>{n.label}</Link>
          </li>
        ))}
      </ul>
      <Link className="btn pri" href="/#book">
        Book a demo
      </Link>
    </nav>
  );
}
