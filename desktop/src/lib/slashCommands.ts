/**
 * Slash commands in the Agent composer, like Claude Code, Codex and Cursor:
 * type "/" at the start of the message box to see what you can do, then
 * pick one with the arrow keys and Enter. Pure helpers; the Agent view
 * decides what each command does.
 */

export type SlashCommandName =
  | "build" | "plan" | "inspect" | "engineer" | "deepops"
  | "new" | "model" | "history" | "details" | "routines" | "goals" | "memory" | "export" | "help";

export interface SlashCommand {
  name: SlashCommandName;
  /** Other spellings that run the same command. */
  aliases?: readonly string[];
  hint: string;
  /** Text after the command is used (a request for a mode, a model name for /model). */
  takesText?: string;
}

export const SLASH_COMMANDS: readonly SlashCommand[] = [
  { name: "plan", hint: "Look into it and write a plan first; nothing changes", takesText: "request" },
  { name: "build", hint: "Build in dev; merges and production still wait for approval", takesText: "request" },
  { name: "inspect", aliases: ["ask"], hint: "Read and answer only", takesText: "question" },
  { name: "engineer", hint: "Propose code changes as pull requests you approve", takesText: "request" },
  { name: "deepops", hint: "Plan a larger operational change", takesText: "request" },
  { name: "new", aliases: ["clear"], hint: "Start a new chat" },
  { name: "model", hint: "Switch the model", takesText: "model name" },
  { name: "history", hint: "Search earlier chats" },
  { name: "details", hint: "Show or hide the Details panel" },
  { name: "routines", hint: "Scheduled tasks and watches" },
  { name: "goals", hint: "Work the Agent keeps doing in the background" },
  { name: "memory", hint: "What the Agent remembers for you" },
  { name: "export", aliases: ["copy"], hint: "Copy this chat as Markdown" },
  { name: "help", hint: "Show these commands" },
];

export const MODE_COMMANDS: ReadonlySet<SlashCommandName> = new Set(["build", "plan", "inspect", "engineer", "deepops"]);

function find(word: string): SlashCommand | undefined {
  const key = word.toLowerCase();
  return SLASH_COMMANDS.find(command => command.name === key || command.aliases?.includes(key));
}

/** "/plan add a dark theme" → { command: plan, text: "add a dark theme" }. Only a leading "/word" counts, so "/usr/bin" paths and URLs in a sentence stay text. */
export function parseSlashCommand(input: string): { command: SlashCommand; text: string } | null {
  const match = /^\/([A-Za-z]+)(?:\s+([\s\S]*))?$/.exec(input.trimStart());
  if (!match) return null;
  const command = find(match[1]);
  if (!command) return null;
  return { command, text: (match[2] ?? "").trim() };
}

export interface SlashSuggestion {
  /** What goes in the box when chosen. */
  insert: string;
  label: string;
  hint: string;
  /** Runs straight away when chosen instead of waiting for more text. */
  runsNow: boolean;
}

/**
 * The menu under the box. While typing the command word it lists matching
 * commands; after "/model " it lists matching models. Nothing once the
 * person is past the command (writing the request itself).
 */
export function slashSuggestions(input: string, models: ReadonlyArray<{ key: string; label: string; unavailable?: boolean }> = []): SlashSuggestion[] {
  if (!input.startsWith("/")) return [];
  const word = /^\/([A-Za-z]*)$/.exec(input);
  if (word) {
    const query = word[1].toLowerCase();
    return SLASH_COMMANDS
      .filter(command => command.name.startsWith(query) || command.aliases?.some(alias => alias.startsWith(query)))
      .map(command => ({
        insert: command.takesText ? `/${command.name} ` : `/${command.name}`,
        label: `/${command.name}`,
        hint: command.takesText ? `${command.hint} · add a ${command.takesText}` : command.hint,
        runsNow: !command.takesText,
      }));
  }
  const model = /^\/model\s+(.*)$/i.exec(input);
  if (model) {
    const query = model[1].trim().toLowerCase();
    return models
      .filter(option => !option.unavailable && (!query || option.label.toLowerCase().includes(query) || option.key.toLowerCase().includes(query)))
      .slice(0, 8)
      .map(option => ({ insert: `/model ${option.label}`, label: option.label, hint: option.key, runsNow: true }));
  }
  return [];
}

/** Best model for "/model opus": exact label or key, then label/key containing the words. */
export function matchModel<T extends { key: string; label: string; unavailable?: boolean }>(models: readonly T[], text: string): T | undefined {
  const query = text.trim().toLowerCase();
  if (!query) return undefined;
  const usable = models.filter(option => !option.unavailable);
  return usable.find(option => option.label.toLowerCase() === query || option.key.toLowerCase() === query)
    ?? usable.find(option => query.split(/\s+/).every(part => option.label.toLowerCase().includes(part) || option.key.toLowerCase().includes(part)));
}

/**
 * Plain English for the same app actions, so nobody has to learn the
 * slashes: "start a new chat", "switch to plan mode and add a status page",
 * "export this chat", "show my routines", "switch to opus". Only short,
 * clear requests count; anything else goes to the Agent as usual. A model
 * request counts only when a model actually matches, so "use pnpm" is still
 * sent to the Agent. For "details", text is "open" or "close".
 */
export function parsePlainCommand(input: string, models: ReadonlyArray<{ key: string; label: string; unavailable?: boolean }> = []): { command: SlashCommand; text: string } | null {
  const raw = input.trim();
  if (!raw || raw.startsWith("/") || raw.includes("\n")) return null;
  const clean = raw.replace(/^(?:please|can you|could you|would you|hey|ok|okay)[,\s]+/i, "").replace(/[\s,]*(?:please|thanks|thank you)?[.!?]*$/i, "").trim();
  const lower = clean.toLowerCase();
  const command = (name: SlashCommandName) => SLASH_COMMANDS.find(entry => entry.name === name)!;

  const mode = /^(?:(?:switch|change|go|move|put (?:me|it)|set it|turn)(?: back)?(?: over)? (?:to|into)|use|enter|start|let'?s use)? ?(?:the )?(plan|planning|build|building|inspect|ask|read[- ]only|engineer|engineering|deep ?ops)(?: mode)?(?:\s*(?:[,:;.]|and|then|—|-)\s*([\s\S]+))?$/i.exec(clean);
  if (mode && (/\bmode\b/i.test(clean) || /^(?:switch|change|go|move|put|set|turn|use|enter|let)/i.test(clean))) {
    const word = mode[1].toLowerCase().replace(/[\s-]/g, "");
    const name: SlashCommandName = word.startsWith("plan") ? "plan" : word.startsWith("build") ? "build" : word === "inspect" || word === "ask" || word === "readonly" ? "inspect" : word.startsWith("engineer") ? "engineer" : "deepops";
    return { command: command(name), text: (mode[2] ?? "").trim() };
  }
  if (clean.split(/\s+/).length > 9) return null;
  if (/^(?:(?:start|open|begin|make|create)(?: me)?(?: a| another)? )?(?:new|fresh|blank) (?:chat|conversation)$|^clear (?:the |this )?(?:chat|conversation)$/.test(lower)) return { command: command("new"), text: "" };
  if (/^(?:export|copy|save)(?: (?:this|the|my|our|whole|entire))*(?: chat| conversation| transcript)(?: as markdown| to (?:the |my )?clipboard)?$/.test(lower)) return { command: command("export"), text: "" };
  if (/^(?:show|open|see|view|list)(?: me)?(?: (?:my|the|all))* (?:chat history|history|(?:old|past|previous|earlier|older) (?:chats|conversations)|conversations|chats)$/.test(lower)) return { command: command("history"), text: "" };
  if (/^(?:show|open|see|view|list)(?: me)?(?: (?:my|the|all))* (?:routines|scheduled tasks|schedules|watches)$/.test(lower)) return { command: command("routines"), text: "" };
  if (/^(?:show|open|see|view|list)(?: me)?(?: (?:my|the|all|your))* (?:goals|background goals|background work)$/.test(lower)) return { command: command("goals"), text: "" };
  if (/^(?:show|open|see|view)(?: me)?(?: (?:my|the|your))* (?:memory|memories)$/.test(lower)) return { command: command("memory"), text: "" };
  const details = /^(show|open|hide|close)(?: the)? details(?: panel)?$/.exec(lower);
  if (details) return { command: command("details"), text: details[1] === "show" || details[1] === "open" ? "open" : "close" };
  const model = /^(?:switch|change)(?: the)?(?: model)? to (.+?)(?: model)?$|^use (?:the )?(.+?) model$/.exec(lower);
  if (model) {
    const name = (model[1] ?? model[2]).trim();
    if (matchModel(models, name)) return { command: command("model"), text: name };
  }
  return null;
}
