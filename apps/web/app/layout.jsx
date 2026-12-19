import './globals.css';
import SiteNav from '../components/SiteNav';
import SiteFooter from '../components/SiteFooter';

export const metadata = {
  title: { default: 'Promoable | Branded mini-games for Egyptian brands', template: '%s | Promoable' },
  description:
    'Turn any campaign into a branded mini-game. Prizes, leads with consent, a link and a QR code. Built in Cairo for Egyptian brands.',
};

export const viewport = { width: 'device-width', initialScale: 1 };

export default function RootLayout({ children }) {
  return (
    <html lang="en" dir="ltr">
      <head>
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="" />
        <link
          rel="stylesheet"
          href="https://fonts.googleapis.com/css2?family=Nunito:wght@400;600;800&family=Cairo:wght@400;700&display=swap"
        />
      </head>
      <body>
        <div className="w">
          <SiteNav />
          <main>{children}</main>
          <SiteFooter />
        </div>
      </body>
    </html>
  );
}
