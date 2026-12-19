import GameArt from './GameArt';
import { GAMES, PLAY_BASE } from '../lib/content';

export default function GameGrid({ withLinks = false }) {
  return (
    <div className="g4">
      {GAMES.map((g) => (
        <article className="card" key={g.slug} data-game={g.slug}>
          <div className="thumb" style={{ background: g.tint }}>
            <GameArt art={g.art} />
          </div>
          <h3>{g.name}</h3>
          <p>{g.blurb}</p>
          {withLinks ? (
            <div className="langs">
              <a href={PLAY_BASE + g.path} aria-label={`Play ${g.name} in English`}>EN</a>
              <a href={PLAY_BASE + g.path + '?locale=ar'} aria-label={`Play ${g.name} in Arabic`} hrefLang="ar">AR</a>
            </div>
          ) : (
            <div className="langs">
              <span>EN</span>
              <span lang="ar">AR</span>
            </div>
          )}
          {withLinks && (
            <a className="btn sec play" href={PLAY_BASE + g.path}>
              Play the demo
            </a>
          )}
        </article>
      ))}
    </div>
  );
}
