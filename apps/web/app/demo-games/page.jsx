import Link from 'next/link';
import GameGrid from '../../components/GameGrid';

export const metadata = { title: 'Demo games' };

export default function DemoGamesPage() {
  return (
    <>
      <section className="page-head">
        <span className="tag">Starter games</span>
        <h1>Demo games</h1>
        <p className="lead">
          Play the games your customers will play. Each one works in English and Arabic, and runs in your brand colors with
          your prizes.
        </p>
      </section>

      <section aria-label="Games">
        <GameGrid withLinks />
        <p className="note">
          More games are on the way. We are building the library in waves, and a game is listed only after it passes QA.
        </p>
      </section>

      <section className="cta">
        <h2>Want one of these for your brand?</h2>
        <div className="row">
          <Link className="btn pri" href="/start/">Get started</Link>
          <Link className="btn sec" href="/how-it-works/">How it works</Link>
        </div>
      </section>
    </>
  );
}
