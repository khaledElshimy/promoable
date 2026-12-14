import { STEPS, FEATURES } from '../lib/content';

export default function HowSteps({ withFeatures = true }) {
  return (
    <>
      <ol className="g4 steps">
        {STEPS.map((s) => (
          <li className="card" key={s.n}>
            <div className="num" style={{ background: s.bg, color: s.color }}>
              {s.n}
            </div>
            <h3>{s.title}</h3>
            <p>{s.text}</p>
          </li>
        ))}
      </ol>
      {withFeatures && (
        <div className="feat">
          {FEATURES.map((f) => (
            <div className="card" key={f.title}>
              <h3>{f.title}</h3>
              <p>{f.text}</p>
            </div>
          ))}
        </div>
      )}
    </>
  );
}
