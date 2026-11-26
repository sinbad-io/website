import { Cascade } from "@/cascade";
import { Header } from "@/chrome";
import { ENTRIES } from "@/profile";
import { Shield } from "@/shield";
import { Name, Person } from "@/work";
import { formatDate, posts } from "@/writing";

const at = (id: string) => {
  const entry = ENTRIES.find((e) => e.id === id);
  if (!entry) throw new Error(`no entry ${id}`);
  return entry;
};

export default async function Home() {
  const writing = await posts();
  return (
    <div className="page home">
      <Header />
      <main className="column">
        <section aria-labelledby="intro-title">
          <h1 id="intro-title">
            <span className="hash" aria-hidden="true">
              #
            </span>
            <Cascade>
              Hi, I’m <Person>Oscar</Person>. I’m teaching machines to do the
              world’s work on their own.
            </Cascade>
          </h1>
          <p>
            Now founding a company in <Name entry={at("stealth")}>stealth</Name>
            . Before that, I led Infrastructure and Foundations at{" "}
            <Name entry={at("legora")} />, Product at{" "}
            <Name entry={at("beyond-work")} /> and founded{" "}
            <Name entry={at("rig")} /> in my dorm room at 23, while studying
            computer science at <Name entry={at("aarhus")} />.
          </p>
        </section>

        <section id="writing" aria-labelledby="writing-title">
          <h2 id="writing-title">
            <span className="hash" aria-hidden="true">
              ##
            </span>
            Writing
          </h2>
          <ul className="posts">
            {writing.map((p) => (
              <li key={p.slug} data-draft={p.draft ? "" : undefined}>
                <time dateTime={p.date}>{formatDate(p.date)}</time>{" "}
                <a href={`/writing/${p.slug}/`}>{p.title}</a>
                {p.draft ? <span className="draft-mark">Draft</span> : null}
              </li>
            ))}
          </ul>
        </section>
      </main>
      <div className="shield" aria-hidden="true">
        <Shield />
      </div>
    </div>
  );
}
