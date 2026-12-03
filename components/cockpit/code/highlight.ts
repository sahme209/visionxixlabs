/**
 * Light syntax highlighting for the V19 Code file and diff views. Pure and
 * line-based, so it works on single diff lines too. It only colours
 * comments, strings, numbers and keywords; anything unrecognised is plain
 * text, never dropped.
 */

export type TokenKind = "plain" | "comment" | "string" | "number" | "keyword" | "type";
export interface Token { text: string; kind: TokenKind }

type Family = "c" | "hash" | "markup" | "none";

const KEYWORDS = new Set([
  "abstract", "as", "async", "await", "break", "case", "catch", "class", "const", "continue", "def", "default", "defer", "del",
  "do", "elif", "else", "enum", "export", "extends", "extension", "false", "final", "finally", "fn", "for", "from", "func", "function",
  "go", "guard", "if", "impl", "implements", "import", "in", "interface", "is", "let", "match", "mod", "module", "mut", "new", "nil",
  "None", "not", "null", "of", "or", "and", "override", "package", "private", "protected", "pub", "public", "raise", "readonly",
  "return", "self", "Self", "static", "struct", "super", "switch", "this", "throw", "throws", "trait", "true", "True", "False",
  "try", "type", "typeof", "undefined", "use", "var", "void", "where", "while", "with", "yield", "lambda", "pass", "func", "chan",
  "select", "range", "map", "satisfies", "keyof", "declare", "namespace", "unsafe", "loop", "elsif", "end", "begin", "then", "fi",
  "esac", "done", "local", "echo", "resource", "variable", "output", "provider", "data", "model", "datasource", "generator",
]);

export function familyOf(path: string): Family {
  const name = (path.split("/").pop() ?? path).toLowerCase();
  if (/^(dockerfile|makefile|gemfile|podfile|rakefile)/.test(name)) return "hash";
  const ext = name.includes(".") ? name.split(".").pop()! : "";
  if (["ts", "tsx", "js", "jsx", "mjs", "cjs", "java", "kt", "kts", "swift", "c", "h", "cc", "cpp", "hpp", "m", "mm", "cs", "go", "rs", "scala", "dart", "php", "css", "scss", "prisma", "proto", "graphql", "json", "jsonc"].includes(ext)) return "c";
  if (["py", "rb", "sh", "bash", "zsh", "yml", "yaml", "toml", "tf", "tfvars", "hcl", "r", "pl", "ps1", "conf", "ini", "env", "gitignore", "dockerignore"].includes(ext)) return "hash";
  if (["html", "xml", "svg", "plist", "vue", "svelte"].includes(ext)) return "markup";
  return "none";
}

const WORD = /^[A-Za-z_$][A-Za-z0-9_$]*/;
const NUMBER = /^(0x[0-9a-fA-F_]+|\d[\d_]*(\.\d+)?([eE][+-]?\d+)?)/;

/** Tokenises one line. `inBlock` carries an open `/* … *\/` comment across lines. */
export function highlightLine(line: string, family: Family, inBlock = false): { tokens: Token[]; inBlock: boolean } {
  if (family === "none") return { tokens: [{ text: line, kind: "plain" }], inBlock: false };
  const tokens: Token[] = [];
  const push = (text: string, kind: TokenKind) => {
    if (!text) return;
    const last = tokens[tokens.length - 1];
    if (last && last.kind === kind) last.text += text;
    else tokens.push({ text, kind });
  };
  let i = 0;
  let block = inBlock;
  if (family === "markup") {
    const comment = /<!--.*?(-->|$)/g;
    let last = 0;
    for (const match of line.matchAll(comment)) {
      push(line.slice(last, match.index), "plain");
      push(match[0], "comment");
      last = (match.index ?? 0) + match[0].length;
    }
    push(line.slice(last), "plain");
    return { tokens, inBlock: false };
  }
  while (i < line.length) {
    const rest = line.slice(i);
    if (block) {
      const end = rest.indexOf("*/");
      if (end < 0) { push(rest, "comment"); return { tokens, inBlock: true }; }
      push(rest.slice(0, end + 2), "comment");
      i += end + 2;
      block = false;
      continue;
    }
    if (family === "c" && rest.startsWith("//")) { push(rest, "comment"); break; }
    if (family === "c" && rest.startsWith("/*")) { block = true; push("/*", "comment"); i += 2; continue; }
    if (family === "hash" && rest[0] === "#" && !/^#[!{]/.test(rest)) { push(rest, "comment"); break; }
    const ch = rest[0];
    if (ch === "\"" || ch === "'" || ch === "`") {
      let j = 1;
      while (j < rest.length && rest[j] !== ch) j += rest[j] === "\\" ? 2 : 1;
      push(rest.slice(0, j + 1), "string");
      i += j + 1;
      continue;
    }
    const number = /[A-Za-z0-9_$]/.test(line[i - 1] ?? "") ? null : NUMBER.exec(rest);
    if (number) { push(number[0], "number"); i += number[0].length; continue; }
    const word = WORD.exec(rest);
    if (word) {
      const text = word[0];
      push(text, KEYWORDS.has(text) ? "keyword" : /^[A-Z][a-z0-9]+[A-Za-z0-9]*$/.test(text) ? "type" : "plain");
      i += text.length;
      continue;
    }
    push(ch, "plain");
    i += 1;
  }
  return { tokens, inBlock: block };
}

export const TOKEN_CLASS: Record<TokenKind, string> = {
  plain: "",
  comment: "text-zinc-500 italic",
  string: "text-emerald-300",
  number: "text-amber-200",
  keyword: "text-violet-300",
  type: "text-sky-300",
};
