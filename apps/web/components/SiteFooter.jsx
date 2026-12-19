import Link from 'next/link';
import { BRAND } from '../lib/content';

export default function SiteFooter() {
  return (
    <footer>
      <div className="logo small">
        <span className="dot" aria-hidden="true" />
        {BRAND}
      </div>
      <div>
        Cairo, Egypt
        {/* Terms and Privacy pages are separate launch tasks; links point at their planned paths. */}
        <Link href="/terms/">Terms</Link>
        <Link href="/privacy/">Privacy</Link>
        <Link href="/demo-games/">Demo games</Link>
      </div>
    </footer>
  );
}
