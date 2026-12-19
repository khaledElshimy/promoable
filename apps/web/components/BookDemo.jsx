'use client';
// Book a demo, all on the website: pick a day, pick a time, leave your details, get a confirmation
// with "Add to calendar". Slots and bookings come from the Promoable API (server/src/demo.js),
// whose address is NEXT_PUBLIC_API_URL at build time.
import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { BOOK } from '../lib/content';

const API = (process.env.NEXT_PUBLIC_API_URL || '').replace(/\/$/, '');
const WHATSAPP = (process.env.NEXT_PUBLIC_WHATSAPP || '').replace(/[^0-9]/g, '');
const TZ = 'Africa/Cairo';

// Labels are built from parts, so every browser shows the same text ("Mon 21 Dec", "Monday 21 December at 11:00").
function parts(iso, timeZone, long) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-GB', {
    timeZone, weekday: long ? 'long' : 'short', day: 'numeric', month: long ? 'long' : 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).formatToParts(new Date(iso)).map((x) => [x.type, x.value]));
  return { day: `${p.weekday} ${p.day} ${p.month}`, time: `${p.hour}:${p.minute}` };
}
const dayLabel = (date) => parts(date + 'T12:00:00Z', 'UTC').day;
const timeLabel = (iso, timeZone) => parts(iso, timeZone).time;
const longWhen = (iso) => { const p = parts(iso, TZ, true); return `${p.day} at ${p.time}`; };

function cairoOffset(iso) {
  const p = new Intl.DateTimeFormat('en-US', { timeZone: TZ, timeZoneName: 'shortOffset' }).formatToParts(new Date(iso));
  return (p.find((x) => x.type === 'timeZoneName') || {}).value || 'Cairo';
}

function localZone() {
  try { return Intl.DateTimeFormat().resolvedOptions().timeZone || TZ; } catch { return TZ; }
}

const stamp = (iso) => new Date(iso).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');

function calendarLinks(booking) {
  const end = new Date(Date.parse(booking.slot) + booking.meetingMinutes * 60e3).toISOString();
  const title = 'Promoable demo';
  const details = `Your ${booking.meetingMinutes}-minute Promoable demo. We will send the video call link by email. Booking reference ${booking.ref}.`;
  const google = 'https://calendar.google.com/calendar/render?' + new URLSearchParams({
    action: 'TEMPLATE', text: title, dates: `${stamp(booking.slot)}/${stamp(end)}`, details, ctz: TZ,
  }).toString();
  const ics = [
    'BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Promoable//Demo booking//EN', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH',
    'BEGIN:VEVENT', `UID:${booking.ref}@promoable`, `DTSTAMP:${stamp(new Date().toISOString())}`,
    `DTSTART:${stamp(booking.slot)}`, `DTEND:${stamp(end)}`, `SUMMARY:${title}`, `DESCRIPTION:${details.replace(/[,;]/g, '\\$&')}`,
    'END:VEVENT', 'END:VCALENDAR', '',
  ].join('\r\n');
  return { google, ics: 'data:text/calendar;charset=utf-8,' + encodeURIComponent(ics) };
}

export default function BookDemo() {
  const [state, setState] = useState(API ? 'loading' : 'off'); // loading | pick | off | error
  const [days, setDays] = useState([]);
  const [meetingMinutes, setMeetingMinutes] = useState(20);
  const [day, setDay] = useState(null);
  const [slot, setSlot] = useState(null);
  const [step, setStep] = useState('time'); // time | details | done
  const [sending, setSending] = useState(false);
  const [message, setMessage] = useState('');
  const [booking, setBooking] = useState(null);
  const [tz, setTz] = useState(TZ);

  async function loadSlots(keep) {
    if (!API) return;
    try {
      const r = await fetch(API + '/demo/slots', { signal: AbortSignal.timeout(15000) });
      if (!r.ok) throw new Error('slots ' + r.status);
      const j = await r.json();
      setDays(j.days);
      setMeetingMinutes(j.meetingMinutes);
      setDay((d) => (keep && d && j.days.some((x) => x.date === d) ? d : j.days[0] ? j.days[0].date : null));
      setState('pick');
    } catch {
      setState('error');
    }
  }

  useEffect(() => { setTz(localZone()); loadSlots(false); }, []);

  const times = useMemo(() => (days.find((d) => d.date === day) || { slots: [] }).slots, [days, day]);

  async function submit(e) {
    e.preventDefault();
    if (sending) return;
    const f = new FormData(e.currentTarget);
    const body = {
      name: f.get('name'), email: f.get('email'), company: f.get('company'), phone: f.get('phone'), brief: f.get('brief'),
      consent: f.get('terms') === 'on', marketing: f.get('marketing') === 'on', slot, locale: 'en',
    };
    setSending(true);
    setMessage('');
    try {
      const r = await fetch(API + '/demo/bookings', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(15000),
      });
      const j = await r.json().catch(() => ({}));
      if (r.status === 201) {
        setBooking(Object.assign({}, j, { email: body.email }));
        setStep('done');
      } else if (r.status === 409 && j.ref) {
        setMessage(`You already have a demo booked for ${longWhen(j.slot)} (Cairo time). We will email you before it.`);
      } else if (r.status === 409) {
        setMessage('Sorry, someone just took that time. Please pick another one.');
        setSlot(null);
        setStep('time');
        loadSlots(true);
      } else if (r.status === 429) {
        setMessage('Too many tries from this connection. Please wait a little and try again.');
      } else if (r.status === 400) {
        setMessage(BOOK.errors[j.error] || 'Please check your details and try again.');
      } else {
        throw new Error('booking ' + r.status);
      }
    } catch {
      setMessage('We could not send your booking. Check your connection and try again.');
    } finally {
      setSending(false);
    }
  }

  const showLocal = tz !== TZ;

  return (
    <section id="book">
      <div className="demo">
        <div>
          <h2>Book a demo</h2>
          <p className="sub">
            In {meetingMinutes} minutes we will show you the games, the prize engine and the dashboard, and suggest a game for
            your next campaign.
          </p>
          <ol className="book-steps">
            <li>Pick a time that suits you.</li>
            <li>Tell us about your brand and campaign.</li>
            <li>Get the video call link by email.</li>
          </ol>
          {WHATSAPP && (
            <a className="btn wa" href={`https://wa.me/${WHATSAPP}`} target="_blank" rel="noopener noreferrer">
              Chat with us on WhatsApp
            </a>
          )}
          <p className="note">Demos run Sunday to Thursday, Cairo time.</p>
        </div>

        <div className="card book" aria-live="polite">
          {state === 'loading' && <p className="note">Loading open times…</p>}

          {(state === 'off' || state === 'error') && (
            <div role="alert">
              <h3>Booking is not available right now</h3>
              <p>Please try again in a few minutes.</p>
              {state === 'error' && (
                <button type="button" className="btn sec" onClick={() => { setState('loading'); loadSlots(false); }}>
                  Try again
                </button>
              )}
            </div>
          )}

          {state === 'pick' && step === 'time' && (
            <div>
              <h3>1. Pick a day</h3>
              {days.length === 0 && <p>All demo times are booked for the next two weeks. Please check again soon.</p>}
              <div className="chips" role="group" aria-label="Day">
                {days.map((d) => (
                  <button type="button" key={d.date} className={'chip-btn' + (d.date === day ? ' sel' : '')} aria-pressed={d.date === day}
                    onClick={() => { setDay(d.date); setSlot(null); }}>
                    {dayLabel(d.date)}
                  </button>
                ))}
              </div>
              {day && (
                <>
                  <h3>2. Pick a time <small>Cairo time ({cairoOffset(times[0] || new Date().toISOString())})</small></h3>
                  <div className="chips times" role="group" aria-label="Time">
                    {times.map((t) => (
                      <button type="button" key={t} className={'chip-btn' + (t === slot ? ' sel' : '')} aria-pressed={t === slot} onClick={() => setSlot(t)}>
                        {timeLabel(t, TZ)}
                      </button>
                    ))}
                  </div>
                </>
              )}
              {message && <p className="msg" role="alert">{message}</p>}
              <button type="button" className="btn pri full" disabled={!slot} onClick={() => { setMessage(''); setStep('details'); }}>
                Next
              </button>
            </div>
          )}

          {state === 'pick' && step === 'details' && (
            <form onSubmit={submit} aria-label="Book a demo">
              <p className="when">
                <strong>{longWhen(slot)}</strong> Cairo time
                {showLocal && <span> ({timeLabel(slot, tz)} your time)</span>}
                <button type="button" className="link" onClick={() => { setMessage(''); setStep('time'); }}>Change</button>
              </p>
              <label className="f"><span>Full name</span><input name="name" autoComplete="name" required minLength={2} maxLength={100} /></label>
              <label className="f"><span>Work email</span><input name="email" type="email" autoComplete="email" required maxLength={200} /></label>
              <label className="f"><span>Company or agency</span><input name="company" autoComplete="organization" required minLength={2} maxLength={120} /></label>
              <label className="f"><span>Mobile or WhatsApp (optional)</span><input name="phone" type="tel" autoComplete="tel" inputMode="tel" maxLength={20} /></label>
              <label className="f"><span>What is your campaign about? (optional)</span><textarea name="brief" rows={3} maxLength={1000} /></label>
              <label className="ck">
                <input type="checkbox" name="terms" required />
                <span>I agree to the <Link href="/terms/">Terms</Link> and <Link href="/privacy/">Privacy Policy</Link></span>
              </label>
              <label className="ck">
                <input type="checkbox" name="marketing" />
                <span>Send me occasional news about Promoable (optional)</span>
              </label>
              {message && <p className="msg" role="alert">{message}</p>}
              <button className="btn pri full" type="submit" disabled={sending}>
                {sending ? 'Booking…' : 'Book my demo'}
              </button>
            </form>
          )}

          {step === 'done' && booking && (
            <div className="done" role="status">
              <span className="badge" aria-hidden="true">✓</span>
              <h3>Your demo is booked</h3>
              <p className="when">
                <strong>{longWhen(booking.slot)}</strong> Cairo time, {booking.meetingMinutes} minutes
                {showLocal && <span> ({timeLabel(booking.slot, tz)} your time)</span>}
              </p>
              <p>We will send the video call link to <strong>{booking.email}</strong> before the demo.</p>
              <p className="note">Booking reference: <span className="ref">{booking.ref}</span></p>
              <div className="row">
                <a className="btn sec" href={calendarLinks(booking).google} target="_blank" rel="noopener noreferrer">Add to Google Calendar</a>
                <a className="btn sec" href={calendarLinks(booking).ics} download="promoable-demo.ics">Add to Apple or Outlook</a>
              </div>
              <p className="note"><Link href="/demo-games/">Play the demo games</Link> while you wait.</p>
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
