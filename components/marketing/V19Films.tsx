import Link from "next/link";

/**
 * Short V19 films made from real product screens with the product's sample data.
 * Plain <video> elements: nothing downloads until a visitor presses play.
 */
export type V19Film = { slug: string; title: string; summary: string; seconds: number };

export const LAUNCH_FILM: V19Film = {
  slug: "v19-launch-film",
  title: "V19 in 30 seconds",
  summary: "Every kind of change goes through one gate: reviewed, approved by a second person and recorded.",
  seconds: 30,
};

export const SHORT_FILMS: V19Film[] = [
  { slug: "v19-two-person-approval", title: "Two-person approval", summary: "An engineer tries to approve their own production deploy. It is refused, a second person approves, and the receipt shows both.", seconds: 20 },
  { slug: "v19-bad-release-rolled-back", title: "Bad release, rolled back", summary: "A bug slips past staging. The production health check catches it and the last good version is put back.", seconds: 20 },
  { slug: "v19-change-freeze", title: "Change freeze", summary: "Production is frozen for the quarter close. A deploy is refused, and the receipt shows who froze it, who tried and who lifted it.", seconds: 20 },
  { slug: "v19-agent-build-mode", title: "Agent Build mode", summary: "The AI agent builds on its own branch and opens a pull request. Production still waits for a person.", seconds: 20 },
];

export function V19FilmPlayer({ film, compact = false }: { film: V19Film; compact?: boolean }) {
  return (
    <figure className="overflow-hidden rounded-2xl border border-white/12 bg-[#11100e]">
      <video
        className="aspect-video w-full bg-black"
        controls
        playsInline
        preload="none"
        poster={`/media/films/${film.slug}.jpg`}
        aria-label={`${film.title}, a ${film.seconds}-second film with music and no speech`}
      >
        <source src={`/media/films/${film.slug}.mp4`} type="video/mp4" />
        <track kind="captions" src={`/media/films/${film.slug}.vtt`} srcLang="en" label="English" default />
      </video>
      <figcaption className={compact ? "space-y-1.5 px-4 py-4" : "space-y-2 px-5 py-5"}>
        <p className={compact ? "text-base font-medium text-zinc-100" : "text-lg font-medium text-zinc-100"}>{film.title}</p>
        <p className="text-sm leading-6 text-zinc-400">{film.summary}</p>
        <p className="text-xs text-zinc-500">{film.seconds} seconds · real product screens with sample data</p>
      </figcaption>
    </figure>
  );
}

export function LaunchFilmSection() {
  return (
    <section aria-labelledby="launch-film-title" className="mx-auto max-w-[1080px] px-5 py-16 sm:px-8 lg:px-10">
      <div className="mb-8 max-w-2xl">
        <p className="text-sm text-zinc-400">The short version</p>
        <h2 id="launch-film-title" className="mt-3 text-3xl font-medium tracking-[-0.04em] text-zinc-100 sm:text-[40px] sm:leading-[1.1]">Watch V19 in 30 seconds.</h2>
        <p className="mt-4 text-sm leading-7 text-zinc-400">One film, no talking. Press play to see a production change reviewed, approved and recorded.</p>
      </div>
      <V19FilmPlayer film={LAUNCH_FILM} />
      <p className="mt-5 text-sm text-zinc-400">
        Prefer to click through it yourself?{" "}
        <Link href="/demo/first-deploy" className="text-zinc-200 underline underline-offset-4">Try the first deploy demo</Link>
      </p>
    </section>
  );
}

export function ShortFilmsSection() {
  return (
    <section aria-labelledby="short-films-title" className="mx-auto max-w-[1280px] px-5 pt-16 sm:px-8 lg:px-10">
      <div className="mb-8 max-w-2xl">
        <p className="text-sm text-zinc-400">Short films</p>
        <h2 id="short-films-title" className="text-3xl font-medium tracking-[-0.04em] text-zinc-100 sm:text-4xl">Four rules, twenty seconds each.</h2>
        <p className="mt-4 text-sm leading-7 text-zinc-400">Each film follows one rule from request to receipt, recorded from the public demo and the desktop app.</p>
      </div>
      <div className="grid gap-6 md:grid-cols-2">
        {SHORT_FILMS.map((film) => <V19FilmPlayer key={film.slug} film={film} compact />)}
      </div>
    </section>
  );
}
