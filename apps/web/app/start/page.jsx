import StartForm from '../../components/StartForm';

export const metadata = { title: 'Get started' };

export default function StartPage() {
  return (
    <section className="page-head start-page">
      <div>
        <span className="tag">Free to set up during the beta</span>
        <h1>Get started</h1>
        <p className="lead">Create your account, then set up your campaign in five short steps. Our team checks every campaign before it goes live.</p>
        <ol className="book-steps">
          <li>Create your account</li>
          <li>Add your brand, game, prizes and dates</li>
          <li>Send it to our team. We check it and put it live</li>
          <li>Share your link and QR code</li>
        </ol>
      </div>
      <StartForm />
    </section>
  );
}
