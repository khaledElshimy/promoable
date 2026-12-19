import Account from '../../components/Account';

export const metadata = { title: 'Your campaigns', robots: { index: false } };

export default function AccountPage() {
  return (
    <section className="page-head">
      <Account />
    </section>
  );
}
