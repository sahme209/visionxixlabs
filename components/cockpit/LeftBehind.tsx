/**
 * Left behind on Members → People (owners and admins): what people who no longer belong still hold.
 * Rules in lib/iam/leftBehind.ts; facts read by lib/iam/leftBehindFacts.ts. Things someone here has to
 * take over link to the page that changes them; the rest are tidied in one step per person through
 * POST /api/control/members/left-behind, with the sentence of what it will do next to the button.
 */
import "@/lib/iam/leftBehind.css";
import { tidySentence, type LbItem, type LbPerson, type LeftBehindScene } from "@/lib/iam/leftBehind";

const SHOWN = 4;

function Item({ item }: { item: LbItem }) {
  return (
    <li className="lb-item" data-tone={item.tone}>
      <div className="lb-text">
        <p className="lb-title">{item.title}</p>
        <p className="lb-detail">{item.detail}</p>
      </div>
      {!item.tidy && <a className="lb-act" href={item.href}>Hand it over</a>}
    </li>
  );
}

function Person({ person }: { person: LbPerson }) {
  const sentence = tidySentence(person);
  return (
    <div className="lb-person">
      <div className="lb-who">
        <p className="lb-name">{person.label}</p>
        {sentence && (
          <form className="lb-tidy" action="/api/control/members/left-behind" method="POST">
            <input type="hidden" name="person" value={person.id} />
            <span className="lb-tidy-what">{sentence}</span>
            <button type="submit">Tidy up</button>
          </form>
        )}
      </div>
      <ul className="lb-list">{person.items.slice(0, SHOWN).map((i, n) => <Item key={`${i.kind}-${n}`} item={i} />)}</ul>
      {person.items.length > SHOWN && (
        <details className="lb-more">
          <summary>Show {person.items.length - SHOWN} more</summary>
          <ul className="lb-list">{person.items.slice(SHOWN).map((i, n) => <Item key={`${i.kind}-more-${n}`} item={i} />)}</ul>
        </details>
      )}
    </div>
  );
}

export function LeftBehind({ scene }: { scene: LeftBehindScene }) {
  // Quiet when everything is clear and fully read: nothing to look at.
  if (scene.tone === "ok") return null;
  return (
    <section className="lb" data-tone={scene.tone} aria-labelledby="left-behind-heading" id="left-behind">
      <span className="lb-eyebrow">Left behind</span>
      <h2 id="left-behind-heading" className="lb-headline">{scene.headline}</h2>
      <p className="lb-sub">{scene.sub}</p>
      {scene.people.map((p) => <Person key={p.id} person={p} />)}
    </section>
  );
}
