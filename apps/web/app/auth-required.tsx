export function AuthRequired() {
  return (
    <main className="record-page">
      <section className="record-panel" aria-labelledby="auth-required">
        <p className="ops-kicker">Access denied</p>
        <h1 id="auth-required">Authentication required</h1>
        <p className="record-summary">BUNTY could not authenticate this request. Sign in with a valid session, or set BUNTY_AUTH_MODE=development for local development only.</p>
      </section>
    </main>
  );
}
