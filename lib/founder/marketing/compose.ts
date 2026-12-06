/**
 * Writes a post for one channel from one topic (pure). The template writer uses only the topic's
 * facts and costs nothing; V19 AI may reword it later within the same facts (see `aiPrompt`).
 */
import { CHANNELS, type ChannelId } from "./channels";
import type { Topic } from "./topics";

export interface ComposedPost {
  channel: ChannelId;
  title?: string;
  text: string;
  tags: string[];
  imageUrl?: string;
  link?: string;
}

const HASHTAGS: Record<ChannelId, string[]> = {
  linkedin: ["#DevOps", "#ReleaseManagement", "#PlatformEngineering"],
  x: ["#DevOps"],
  instagram: ["#DevOps", "#SoftwareEngineering", "#CICD"],
  devto: [],
};

const withUtm = (link: string, source: string) => `${link}${link.includes("?") ? "&" : "?"}utm_source=${source}&utm_medium=social`;

/** Whether a channel can carry this topic at all (Instagram needs an image; DEV takes articles only). */
export function channelFits(channel: ChannelId, t: Topic): boolean {
  if (channel === "devto") return t.kind === "article";
  if (t.kind === "article") return false;
  if (CHANNELS[channel].needsImage) return !!t.imageUrl;
  return true;
}

export function composeTemplate(channel: ChannelId, t: Topic): ComposedPost {
  const sample = t.imageUrl ? "Screen shows sample data." : "";
  const tail = t.videoUrl ? `Watch: ${t.videoUrl}` : "";
  switch (channel) {
    case "linkedin": {
      const text = [t.headline, t.points.map((p) => `• ${p}`).join("\n"), [sample, tail].filter(Boolean).join(" "), `Start free: ${withUtm(t.link, "linkedin")}`, HASHTAGS.linkedin.join(" ")]
        .filter(Boolean).join("\n\n");
      return { channel, text, tags: [], imageUrl: t.imageUrl, link: t.link };
    }
    case "x": {
      // No links on X: a post with a link costs about 13 times more. The profile carries the link.
      // Text only: an image upload is a separate paid call.
      const end = ` ${HASHTAGS.x.join(" ")}`;
      let body = `${t.headline}. ${t.points[0] ?? ""}`.replace(/\bvisionxixlabs\.com\b/gi, "the V19 website").trim();
      const max = CHANNELS.x.maxChars - end.length;
      if (body.length > max) body = `${body.slice(0, max - 1).replace(/\s+\S*$/, "")}…`;
      return { channel, text: `${body}${end}`, tags: [] };
    }
    case "instagram": {
      const text = [t.headline, t.points.join(" "), `${sample} Start free at visionxixlabs.com (link in bio).`.trim(), HASHTAGS.instagram.join(" ")].join("\n\n");
      return { channel, text, tags: [], imageUrl: t.imageUrl };
    }
    case "devto": {
      const a = t.article!;
      const body = [a.intro, ...a.sections.map((s) => `## ${s.heading}\n\n${s.body}`), `---\n\n*Drafted with AI from V19's reviewed notes. Try V19 free at [visionxixlabs.com](${withUtm(t.link, "devto")}).*`].join("\n\n");
      return { channel, title: a.title, text: body, tags: [...a.tags].slice(0, 4), link: t.link };
    }
  }
}

/** The instruction V19 AI gets for a rewrite. It may only reword; the checks run again on its answer. */
export function aiPrompt(channel: ChannelId, t: Topic, template: ComposedPost): { system: string; user: string } {
  const c = CHANNELS[channel];
  const system = [
    "You write marketing posts for V19, a change-safety product for software releases, made by Vision XIX Labs.",
    "Rewrite the draft so it reads naturally for the channel. Use ONLY the facts given. Do not add numbers, customers, results, certifications (no SOC 2), uptime or SLA promises, or superlatives.",
    "Never ask for likes, shares or upvotes. Keep the 'sample data' sentence if the draft has one.",
    `Channel: ${c.label}. At most ${c.maxChars} characters and ${c.maxHashtags} hashtags.${c.allowsLink ? "" : " No links or web addresses."}`,
    c.kind === "article" ? "Return the article in Markdown. First line: 'TITLE: <title>'. Then the body." : "Return only the post text.",
  ].join("\n");
  const user = `FACTS:\n${[t.headline, ...t.points, ...(t.article ? t.article.sections.map((s) => `${s.heading}: ${s.body}`) : [])].join("\n")}\n\nDRAFT:\n${template.title ? `TITLE: ${template.title}\n` : ""}${template.text}`;
  return { system, user };
}

/** Reads V19 AI's answer back into a post; null when it is unusable. */
export function parseAiAnswer(channel: ChannelId, template: ComposedPost, answer: string): ComposedPost | null {
  let text = answer.replace(/^```[a-z]*\n?|```$/gm, "").replace(/<think>[\s\S]*?<\/think>/g, "").trim();
  if (!text) return null;
  let title = template.title;
  if (CHANNELS[channel].kind === "article") {
    const m = text.match(/^TITLE:\s*(.+)\n+/);
    if (m) { title = m[1].trim().slice(0, 120); text = text.slice(m[0].length).trim(); }
  }
  return { ...template, title, text };
}
