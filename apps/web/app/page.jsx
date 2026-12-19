import Link from 'next/link';
import GameGrid from '../components/GameGrid';
import HowSteps from '../components/HowSteps';
import ArabicPreview from '../components/ArabicPreview';
import { SECTORS, PLANS } from '../lib/content';

function HeroWheel() {
  return (
    <div className="stage">
      <div className="phone">
        <small>SPIN TO WIN</small>
        <svg viewBox="0 0 200 200" width="200" height="200" className="wheel" aria-hidden="true">
          <g transform="translate(100,100)">
            <path d="M0 0L0-90A90 90 0 0 1 77.9-45Z" fill="#FF7A6B" />
            <path d="M0 0L77.9-45A90 90 0 0 1 77.9 45Z" fill="#FFD36E" />
            <path d="M0 0L77.9 45A90 90 0 0 1 0 90Z" fill="#7ED7C1" />
            <path d="M0 0L0 90A90 90 0 0 1-77.9 45Z" fill="#B9A6FF" />
            <path d="M0 0L-77.9 45A90 90 0 0 1-77.9-45Z" fill="#FFB3A8" />
            <path d="M0 0L-77.9-45A90 90 0 0 1 0-90Z" fill="#CDEFE6" />
            <circle r="20" fill="#fff" />
            <circle r="9" fill="#2B2340" />
          </g>
          <path d="M100 2l10 18h-20z" fill="#2B2340" />
        </svg>
        <Link className="btn pri full" href="/demo-games/">
          Spin now
        </Link>
      </div>
      <div className="chip chip-a">+1,240 leads</div>
      <div className="chip chip-b">Prize: 50 EGP voucher</div>
    </div>
  );
}

export default function HomePage() {
  return (
    <>
      <div className="hero">
        <div>
          <span className="tag">Built in Cairo for Egyptian brands</span>
          <h1>
            Turn any campaign into a <em>branded mini-game</em>
          </h1>
          <p className="lead">
            Spin wheels, scratch cards, quizzes and more, in your colors and your logo. Give out real prizes, collect leads
            with consent, and share with a single link or QR code. No developers needed.
          </p>
          <div className="row">
            <Link className="btn pri" href="/start/">
              Get started
            </Link>
            <Link className="btn sec" href="/demo-games/">
              Play the demo games
            </Link>
          </div>
        </div>
        <HeroWheel />
      </div>

      <div className="strip">
        {SECTORS.map((s) => (
          <span key={s}>{s}</span>
        ))}
      </div>

      <section id="games">
        <h2>Demo games</h2>
        <p className="sub">
          A growing library of games, built by real game developers. Every game works in English and Arabic from day one.
          Try the four starter games below.
        </p>
        <GameGrid />
        <p className="more">
          <Link href="/demo-games/">See all demo games</Link>
        </p>
      </section>

      <section id="how">
        <h2>How it works</h2>
        <p className="sub">Set up your campaign yourself in a few minutes. Our team checks every campaign before it goes live.</p>
        <HowSteps withFeatures={false} />
        <p className="more">
          <Link href="/how-it-works/">More about how it works</Link>
        </p>
      </section>

      <section id="pricing">
        <h2>Clear pricing in EGP</h2>
        <p className="sub">
          Pay by bank transfer or InstaPay. We send an invoice, with no card needed. <span className="ph">PLACEHOLDER PRICES</span>
        </p>
        <div className="g3">
          {PLANS.map((p) => (
            <div className={'card price' + (p.hot ? ' hot' : '')} key={p.name}>
              {p.hot && <span className="ph">MOST POPULAR</span>}
              <h3>{p.name}</h3>
              <div className="amt">{p.amount}</div>
              <p>{p.per}</p>
              <ul>
                {p.items.map((i) => (
                  <li key={i}>{i}</li>
                ))}
              </ul>
              <Link className={'btn ' + (p.hot ? 'pri' : 'sec')} href="/start/">
                {p.cta}
              </Link>
            </div>
          ))}
        </div>
      </section>

      <ArabicPreview />

      <section className="cta" id="start">
        <h2>Start your first campaign</h2>
        <p className="sub">Create your account, add your brand, game, prizes and dates, and send it to our team. We check it and put it live.</p>
        <div className="row">
          <Link className="btn pri" href="/start/">Get started</Link>
          <Link className="btn sec" href="/demo-games/">Play the demo games</Link>
        </div>
      </section>
    </>
  );
}
