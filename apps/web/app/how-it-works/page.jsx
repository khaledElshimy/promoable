import Link from 'next/link';
import HowSteps from '../../components/HowSteps';
import ArabicPreview from '../../components/ArabicPreview';

export const metadata = { title: 'How it works' };

const DETAILS = [
  { q: 'What do you need from us?', a: 'Your logo, brand colors, the campaign text, your prizes with how many of each, and the start and end dates.' },
  { q: 'How long does setup take?', a: 'A few minutes to fill in. Preview it, then launch it yourself: it plays at once. Later changes to prizes, chances or dates are checked by our team first, usually within one working day.' },
  { q: 'How do players reach the game?', a: 'Every campaign gets its own hosted link and QR code. Share it on social, by SMS, in-store or in malls.' },
  { q: 'What do we get back?', a: 'A simple dashboard with plays, leads and prizes won, and a CSV export of your leads.' },
];

export default function HowItWorksPage() {
  return (
    <>
      <section className="page-head">
        <span className="tag">Checked by our team before launch</span>
        <h1>How it works</h1>
        <p className="lead">You set up the campaign, and we check it and launch it. Four steps from idea to results.</p>
      </section>

      <section aria-label="Steps">
        <HowSteps />
      </section>

      <section aria-label="Questions">
        <h2>Good to know</h2>
        <div className="g2">
          {DETAILS.map((d) => (
            <div className="card" key={d.q}>
              <h3>{d.q}</h3>
              <p>{d.a}</p>
            </div>
          ))}
        </div>
      </section>

      <ArabicPreview />

      <section className="cta">
        <h2>Ready to plan your campaign?</h2>
        <div className="row">
          <Link className="btn pri" href="/start/">Get started</Link>
          <Link className="btn sec" href="/demo-games/">Play the demo games</Link>
        </div>
      </section>
    </>
  );
}
