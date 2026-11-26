import { ArrowUpRightIcon } from "@heroicons/react/16/solid";
import type { ReactNode } from "react";
import { DraftsMenu } from "./drafts";
import { COLOPHON, LINKEDIN, NAME, X } from "./profile";

export function Roll({ children }: { children: ReactNode }) {
  return (
    <span className="roll">
      <span>{children}</span>
      <span aria-hidden="true">{children}</span>
    </span>
  );
}

export function Arrow() {
  return <ArrowUpRightIcon className="arrow" aria-hidden="true" />;
}

export function Colophon() {
  return (
    <a href="/" className="colophon" aria-label={`${NAME}, home`}>
      <span className="lines">
        {COLOPHON.map((line) => (
          <span key={line}>{line}</span>
        ))}
      </span>
    </a>
  );
}

export function Header() {
  return (
    <header className="head">
      <DraftsMenu>
        <Colophon />
      </DraftsMenu>
      <nav className="contact" aria-label="Elsewhere">
        <a href={LINKEDIN} target="_blank" rel="noreferrer">
          [ LinkedIn ]
        </a>
        <a href={X} target="_blank" rel="noreferrer">
          [ X ]
        </a>
      </nav>
    </header>
  );
}
