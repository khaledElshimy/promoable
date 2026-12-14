// Skeleton only: the form does not send anything yet. Wiring to the API (or WhatsApp
// with the real business number) is a follow-up task once the founder supplies them.
export default function BookDemo() {
  return (
    <section id="book">
      <div className="demo">
        <div>
          <h2>Book a demo</h2>
          <p className="sub">
            In 20 minutes we will show you the games, the prize engine and the dashboard, and suggest a game for your next
            campaign.
          </p>
          <span className="btn wa" aria-disabled="true" title="WhatsApp number not set yet">
            Chat with us on WhatsApp
          </span>
          <p className="note">We reply within one working day (Sunday to Thursday, Cairo time).</p>
        </div>
        <form className="card" action="#book" aria-label="Book a demo">
          <label className="f">
            <span>Full name</span>
            <input name="name" autoComplete="name" required />
          </label>
          <label className="f">
            <span>Work email</span>
            <input name="email" type="email" autoComplete="email" required />
          </label>
          <label className="f">
            <span>Company or agency</span>
            <input name="company" autoComplete="organization" />
          </label>
          <label className="f">
            <span>What is your campaign about?</span>
            <textarea name="brief" rows={3} />
          </label>
          <label className="ck">
            <input type="checkbox" name="terms" required /> I agree to the Terms and Privacy Policy
          </label>
          <button className="btn pri full" type="submit" disabled title="Sending is not connected yet">
            Request my demo
          </button>
          <p className="note">Preview: this form is not connected yet.</p>
        </form>
      </div>
    </section>
  );
}
