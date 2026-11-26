import { Header } from "@/chrome";

export default function NotFound() {
  return (
    <div className="page">
      <Header />
      <main className="column">
        <section>
          <h1>
            <span className="hash" aria-hidden="true">
              #
            </span>
            Not here
          </h1>
          <p>
            Nothing lives at this address. <a href="/">Start from the top</a>.
          </p>
        </section>
      </main>
    </div>
  );
}
