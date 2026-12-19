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
          <div className="langs">
            <span>EN</span>
            <span lang="ar">AR</span>
          </div>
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
