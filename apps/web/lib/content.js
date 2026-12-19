// Marketing site content (English). Source: Laila's Soft Studio website handover,
// design/soft-studio-website/index.html (Sprint 75). Keep copy in sync with that file
// until the founder confirms the final product name and prices.

export const BRAND = 'Promoable'; // working name, not final

export const NAV = [
  { href: '/demo-games/', label: 'Demo games' },
  { href: '/how-it-works/', label: 'How it works' },
  { href: '/#pricing', label: 'Pricing' },
];

// Where the playable demos live on staging. The pages workflow publishes web/ at the
// staging root, so the games are at <staging>/play/... . Override per environment.
export const PLAY_BASE = process.env.NEXT_PUBLIC_PLAY_BASE || '/play';

export const GAMES = [
  {
    slug: 'spin-the-wheel',
    name: 'Spin the Wheel',
    blurb: 'Prizes with set odds and daily caps.',
    tint: '#FFE9E3',
    art: 'wheel',
    path: '/spin-the-wheel/',
  },
  {
    slug: 'scratch-card',
    name: 'Scratch Card',
    blurb: 'Scratch to reveal an instant prize.',
    tint: '#FFF3D6',
    art: 'scratch',
    path: '/scratch-card/',
  },
  {
    slug: 'pick-a-gift-box',
    name: 'Pick a Gift Box',
    blurb: 'Choose one box out of three.',
    tint: '#E4F7F1',
    art: 'gift',
    path: '/pick-a-gift-box/',
  },
  {
    slug: 'card-flip',
    name: 'Card Flip',
    blurb: 'Match the cards to win.',
    tint: '#EDE7FF',
    art: 'flip',
    path: '/card-flip/',
  },
];

export const STEPS = [
  { n: 1, bg: '#FFE9E3', color: 'var(--coral)', title: 'Book a demo', text: 'Tell us your campaign goal, your dates and your prizes.' },
  { n: 2, bg: '#FFF3D6', title: 'We build your game', text: 'Your colors, logo and content, with your prize odds and daily caps.' },
  { n: 3, bg: '#E4F7F1', title: 'Share it anywhere', text: 'You get a hosted link and a QR code for social, SMS, in-store and malls.' },
  { n: 4, bg: '#EDE7FF', title: 'Track results', text: 'See plays, leads and prizes won in your dashboard. Export to CSV.' },
];

export const FEATURES = [
  { title: 'Prize engine', text: 'Set the odds, daily caps and start and end dates.' },
  { title: 'Unique vouchers', text: 'Each winner gets a unique code that can only be used once.' },
  { title: 'Leads with consent', text: 'Terms consent is required. Marketing consent is optional and stored separately.' },
  { title: 'English and Arabic', text: 'Every game also runs right-to-left for Arabic players.' },
];

export const SECTORS = ['Telecoms', 'Banks', 'Food delivery', 'Quick commerce', 'FMCG brands', 'Malls', 'Agencies'];

// PLACEHOLDER PRICES: not approved. Do not publish real numbers until the founder confirms.
export const PLANS = [
  { name: 'Single campaign', amount: 'EGP X,XXX', per: 'per campaign', items: ['1 branded game', 'Hosted link and QR code', 'Prizes and unique vouchers', 'Dashboard and CSV export'], cta: 'Book a demo' },
  { name: 'Brand subscription', amount: 'EGP XX,XXX', per: 'per month', items: ['Unlimited campaigns', 'Full game library', 'Priority setup', 'Monthly results review'], cta: 'Book a demo', hot: true },
  { name: 'Agency', amount: "Let's talk", per: 'for many brands', items: ['Several brands under one plan', 'Volume pricing', 'Dedicated contact', 'White-label options (coming soon)'], cta: 'Talk to us' },
];

// Book a demo: what the client sees for each API error (server/src/demo.js messages).
export const BOOK = {
  errors: {
    'terms consent is required': 'Please accept the Terms and Privacy Policy.',
    'name is required': 'Please enter your full name.',
    'a valid work email is required': 'Please enter a valid work email.',
    'company is required': 'Please enter your company or agency.',
    'phone must be 7 to 15 digits': 'Please check your phone number, or leave it empty.',
    'brief is too long': 'Please keep the campaign note under 1,000 characters.',
  },
};
