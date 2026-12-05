"use client";

import { useState, useRef, useEffect } from "react";
import { usePathname } from "next/navigation";
import { useSession } from "next-auth/react";
import Link from "next/link";
import {
  PaperAirplaneIcon,
  ChatBubbleLeftRightIcon,
  XMarkIcon,
  ClipboardDocumentIcon,
} from "@heroicons/react/24/outline";
import { SparklesIcon } from "@heroicons/react/24/solid";
import { SUPPORT_EMAIL } from "@/lib/constants/company";
import { DictationButton } from "@/components/dictation/DictationButton";
import { appendTranscript } from "@/lib/dictation/dictation";
import { containsSupportSecret, SUPPORT_SECRET_NOTICE } from "@/lib/support/secretQuestion";
import { stageSupportContactDraft, SUPPORT_CONTACT_HREF } from "@/lib/support/contactDraft";
import { classifySupportAction, SUPPORT_ACTION_INFO, type SupportAction } from "@/lib/support/supportActions";
import { ConfirmAction } from "@/components/support/ConfirmAction";

interface Message {
  id: string;
  role: "user" | "assistant";
  content: string;
  timestamp: Date;
  /** Cited public sources for grounded answers. */
  sources?: { title: string; href: string }[];
  /** The question this answer responds to (lets the person ask for an AI answer). */
  question?: string;
  mode?: "grounded" | "ai" | "support";
  /** V19 Support offered an in-policy refund the signed-in owner can confirm. */
  refundConfirm?: { token: string; amount: string };
  /** V19 Support answered: signed token for the "Did this solve it?" buttons. */
  ratingToken?: string;
  /** No confident docs answer: offer a hand-off to support. */
  unsure?: boolean;
  /** Signed-in member asked for more access: show the request form. */
  accessForm?: boolean;
  /** Signed-in member asked for something Ask Axiom can do: offer that one governed action. */
  supportAction?: SupportAction;
}

const MSG_KEY = "visionxix-ai-widget-messages";

const REMOVED_SECRET = "[removed: looked like a secret]";

function sanitizeMessage(message: Message): Message {
  const content = containsSupportSecret(message.content) ? REMOVED_SECRET : message.content;
  const question = typeof message.question === "string" && !containsSupportSecret(message.question) ? message.question : undefined;
  return { ...message, content, question };
}

function loadMessages(): Message[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = localStorage.getItem(MSG_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as (Omit<Message, "timestamp"> & { timestamp: string })[];
    return parsed.slice(-30).flatMap(m => {
      if (!m || typeof m.content !== "string") return [];
      const timestamp = new Date(m.timestamp);
      if (!Number.isFinite(timestamp.getTime())) return [];
      return [sanitizeMessage({ ...m, timestamp })];
    });
  } catch {
    return [];
  }
}

function saveMessages(msgs: Message[]) {
  if (typeof window === "undefined") return;
  try {
    const toSave = msgs.slice(-30).map((m) => ({ ...sanitizeMessage(m), timestamp: m.timestamp.toISOString() }));
    localStorage.setItem(MSG_KEY, JSON.stringify(toSave));
  } catch {}
}

const SUGGESTIONS = [
  "Can V19 govern Cursor or Claude Code?",
  "What happens before V19 can deploy to production?",
  "How does AI pricing work?",
  "Are credentials stored?",
];

const SUPPORT_SUGGESTIONS = [
  "I can't sign in",
  "My verification email never arrived",
  "Is V19 having problems right now?",
  "I'd like a refund for an unused credit pack",
];

const internalSourceHref = /^(\/(?:[a-z0-9-]+(?:\/[a-z0-9-]+)*)?)(?:#([a-z0-9-]+))?$/;

function focusSourceHeading(fragment?: string) {
  const section = fragment ? document.getElementById(fragment) : null;
  const main = document.querySelector<HTMLElement>("main");
  const heading = section
    ? section.querySelector<HTMLElement>("h1,h2,h3,h4,h5,h6") ?? section
    : main?.querySelector<HTMLElement>("h1") ?? main;
  if (!heading) return;
  if (!heading.hasAttribute("tabindex")) heading.tabIndex = -1;
  heading.focus({ preventScroll: true });
}

export default function AIChatWidget() {
  const pathname = usePathname();
  const { status: sessionStatus } = useSession();
  const inDocumentation = pathname === "/docs" || pathname?.startsWith("/docs/");
  const [open, setOpen] = useState(false);
  const [messages, setMessages] = useState<Message[]>([]);
  const [mounted, setMounted] = useState(false);
  const [input, setInput] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // "Talk to V19 Support": messages go to the AI support agent, which can act on the account within policy.
  const [supportMode, setSupportMode] = useState(false);
  const [conversationId, setConversationId] = useState<string | null>(null);
  const [supportEmail, setSupportEmail] = useState("");
  const scrollRef = useRef<HTMLDivElement>(null);
  const launcherRef = useRef<HTMLButtonElement>(null);
  const titleRef = useRef<HTMLHeadingElement>(null);
  const pendingSource = useRef<{ path: string; fragment?: string } | null>(null);

  useEffect(() => {
    setMounted(true);
  }, []);
  useEffect(() => {
    if (mounted) setMessages(loadMessages());
  }, [mounted]);
  useEffect(() => {
    if (mounted && messages.length > 0) saveMessages(messages);
  }, [mounted, messages]);
  useEffect(() => {
    if (!open || !scrollRef.current) return;
    const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    scrollRef.current.scrollTo({ top: scrollRef.current.scrollHeight, behavior: reducedMotion ? "instant" : "smooth" });
  }, [open, messages]);
  useEffect(() => {
    if (open) titleRef.current?.focus({ preventScroll: true });
  }, [open]);

  useEffect(() => {
    const source = pendingSource.current;
    pendingSource.current = null;
    if (source?.path === pathname && window.location.hash === (source.fragment ? `#${source.fragment}` : "")) {
      focusSourceHeading(source.fragment);
    }
  }, [pathname]);

  function openCitedSource(href: string) {
    const match = internalSourceHref.exec(href);
    if (!match) return;
    const [, path, fragment] = match;
    if (path === pathname) focusSourceHeading(fragment);
    else pendingSource.current = { path, fragment };
    setOpen(false);
  }

  function closeChat() {
    setOpen(false);
    launcherRef.current?.focus({ preventScroll: true });
  }

  if (pathname?.startsWith("/operator/onboarding")) return null;
  if (["/dashboard", "/control", "/account", "/auth"].some(prefix => pathname?.startsWith(prefix))) return null;

  const sendMessage = async () => {
    const text = input.trim();
    if (!text || loading) return;

    setInput("");
    setError(null);
    const hasSecret = containsSupportSecret(text);
    const userMsg: Message = {
      id: crypto.randomUUID(),
      role: "user",
      content: hasSecret ? REMOVED_SECRET : text,
      timestamp: new Date(),
    };
    if (hasSecret) {
      const notice: Message = {
        id: crypto.randomUUID(),
        role: "assistant",
        content: SUPPORT_SECRET_NOTICE,
        timestamp: new Date(),
        sources: [{ title: "Security", href: "/security" }],
        mode: "grounded",
      };
      setMessages((prev) => [...prev, userMsg, notice]);
      return;
    }
    setMessages((prev) => [...prev, userMsg]);
    setLoading(true);

    if (supportMode) {
      try {
        const res = await fetch("/api/support/agent", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ message: text, ...(conversationId ? { conversationId } : {}), ...(sessionStatus !== "authenticated" && supportEmail ? { email: supportEmail.trim() } : {}) }) });
        const data = await res.json().catch(() => null);
        if (!data?.ok) { setError(data?.error === "email_required" ? "Add your email address so V19 Support can follow up." : data?.error === "rate_limited" ? "Too many messages. Please wait a minute." : "V19 Support is unavailable right now. Please try again."); return; }
        if (data.conversationId) setConversationId(String(data.conversationId));
        if (data.reply) setMessages((prev) => [...prev, { id: crypto.randomUUID(), role: "assistant", content: String(data.reply), timestamp: new Date(), mode: "support", ...(data.refundConfirm ? { refundConfirm: { token: String(data.refundConfirm.token), amount: String(data.refundConfirm.amount) } } : {}), ...(typeof data.ratingToken === "string" ? { ratingToken: data.ratingToken } : {}) }]);
      } catch { setError("Network error. Please check your connection."); } finally { setLoading(false); }
      return;
    }

    try {
      // Grounded support answers: public docs only, always cited, no AI model call.
      const res = await fetch("/api/support/answer", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ question: text }),
      });
      const data = await res.json();

      if (!res.ok || !data?.ok) {
        setError(data?.error === "rate_limited" ? "Too many questions. Please wait a minute." : "Something went wrong. Please try again.");
        return;
      }
      // Never keep a message that looked like a secret, not even in this browser.
      if (data.guard === "secret_pasted") setMessages((prev) => prev.map((m) => (m.id === userMsg.id ? { ...m, content: REMOVED_SECRET } : m)));
      // Skip the account lookup for a known anonymous session. The server
      // still verifies authority when sign-in is pending or confirmed.
      if (data.guard !== "secret_pasted" && sessionStatus !== "unauthenticated") {
        const acct = await fetch("/api/support/account-answer", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ question: text }) }).then((r) => (r.ok ? r.json() : null)).catch(() => null);
        if (acct?.ok && acct.answered) { data.answer = acct.answer; data.sources = acct.sources; data.accessForm = acct.intent === "access_request"; }
        // Offering is not permission: the server re-checks role and exact confirmation.
        if (acct?.ok) data.supportAction = classifySupportAction(text) ?? undefined;
      }

      const assistantMsg: Message = {
        id: crypto.randomUUID(),
        role: "assistant",
        content: data.answer ?? "",
        timestamp: new Date(),
        sources: Array.isArray(data.sources) ? data.sources.slice(0, 3).map((x: { title: string; href: string }) => ({ title: String(x.title), href: String(x.href) })) : [],
        question: data.guard ? undefined : text,
        mode: "grounded",
        unsure: data.status === "suggestions" && !data.accessForm,
        accessForm: Boolean(data.accessForm),
        supportAction: data.supportAction,
      };
      setMessages((prev) => [...prev, assistantMsg]);
    } catch {
      setError("Network error. Please check your connection.");
    } finally {
      setLoading(false);
    }
  };

  /** Explicit, per-click AI answer from the cited docs (signed-in, prepaid credits). */
  const askAi = async (question: string) => {
    if (loading) return;
    setLoading(true); setError(null);
    try {
      const res = await fetch("/api/support/ai-answer", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ question }) });
      if (res.status === 401) { setError("Sign in to your workspace to use AI answers."); return; }
      const data = await res.json().catch(() => null);
      if (!data?.ok && data?.error === "workspace_ai_disabled") { setError("AI is turned off for this workspace. An admin can turn it on in settings."); return; }
      if (!data?.ok && data?.error === "workspace_ai_credit_pool_exhausted") { setError("No prepaid AI credit is available for this workspace."); return; }
      if (!data?.answer) { setError("Could not get an AI answer. The docs answer above still applies."); return; }
      setMessages((prev) => [...prev, { id: crypto.randomUUID(), role: "assistant", content: data.answer, timestamp: new Date(), sources: Array.isArray(data.sources) ? data.sources.slice(0, 3) : [], mode: data.mode === "ai" ? "ai" : "grounded" }]);
    } catch { setError("Network error. Please check your connection."); } finally { setLoading(false); }
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.nativeEvent.isComposing || e.nativeEvent.keyCode === 229) return;
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      sendMessage();
    }
  };

  const copyResponse = (text: string) => {
    navigator.clipboard?.writeText(text);
  };

  return (
    <>
      <button
        type="button"
        ref={launcherRef}
        tabIndex={open ? -1 : 0}
        onClick={() => setOpen(true)}
        aria-label="Open V19 Assistant"
        aria-haspopup="dialog"
        aria-expanded={open}
        className={`fixed bottom-4 right-4 z-9998 ${inDocumentation ? "flex" : "hidden"} min-h-11 items-center gap-2.5 rounded-full border border-white/8 bg-[#171717]/90 px-3.5 py-2 text-zinc-200 shadow-[0_14px_40px_-20px_rgba(0,0,0,0.9)] backdrop-blur-xl transition-all hover:border-white/16 hover:bg-brand-ink-card hover:text-white focus:outline-hidden focus:ring-2 focus:ring-brand-coral/50 md:bottom-6 md:right-6 md:flex`}
      >
        <div className="relative flex h-7 w-7 items-center justify-center rounded-full border border-white/[0.07] bg-white/[0.035]">
          <ChatBubbleLeftRightIcon className="h-3.5 w-3.5 text-zinc-300" />
          <span className="absolute -right-0.5 -top-0.5 h-1.5 w-1.5 rounded-full bg-emerald-300 ring-2 ring-[#171717]" />
        </div>
        <span className="pr-1 text-[12px] font-medium tracking-[-0.01em]">Ask V19</span>
      </button>

      {open && (
        <div
          className={`fixed inset-x-3 bottom-3 z-9999 ${inDocumentation ? "flex" : "hidden"} max-h-[calc(100dvh-1.5rem)] flex-col overflow-hidden rounded-2xl glass-dark docs-support-panel shadow-xl md:bottom-6 md:right-6 md:left-auto md:flex md:w-[420px] md:max-h-[calc(100vh-8rem)]`}
          role="dialog"
          aria-labelledby="v19-assistant-title"
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return;
            if (event.key !== "Escape" || event.defaultPrevented) return;
            event.preventDefault();
            closeChat();
          }}
        >
          <div className="border-b border-white/8 bg-[#171717] px-4 pb-3 pt-3.5">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <div className="flex h-8 w-8 items-center justify-center rounded-lg border border-white/10 bg-white/[0.04]">
                  <SparklesIcon className="h-4 w-4 text-zinc-200" />
                </div>
                <div>
                  <h2 id="v19-assistant-title" ref={titleRef} tabIndex={-1} className="text-sm font-semibold text-zinc-50 focus:outline-none">V19 Assistant</h2>
                  <p className="text-xs text-zinc-400">{supportMode ? "AI support that can fix account and billing issues" : "Answers from V19's docs, with sources"}</p>
                </div>
              </div>
              <button
                type="button"
                onClick={closeChat}
                aria-label="Close chat"
                className="grid min-h-11 min-w-11 place-items-center rounded-lg p-1.5 text-zinc-400 hover:bg-white/[0.06] hover:text-zinc-100 md:min-h-8 md:min-w-8"
              >
                <XMarkIcon className="h-5 w-5" />
              </button>
            </div>
            <div role="group" aria-label="Who answers" className="mt-3 grid grid-cols-2 gap-1 rounded-lg border border-white/8 bg-black/30 p-1 text-xs">
              <button type="button" aria-pressed={!supportMode} onClick={() => setSupportMode(false)} className={`min-h-8 rounded-md px-2 font-medium transition-colors ${!supportMode ? "bg-white/[0.09] text-zinc-50" : "text-zinc-400 hover:text-zinc-100"}`}>Docs answers</button>
              <button type="button" aria-pressed={supportMode} onClick={() => setSupportMode(true)} className={`min-h-8 rounded-md px-2 font-medium transition-colors ${supportMode ? "bg-white/[0.09] text-zinc-50" : "text-zinc-400 hover:text-zinc-100"}`}>Talk to V19 Support</button>
            </div>
          </div>

          <div
            ref={scrollRef}
            role="log"
            aria-label="Conversation"
            tabIndex={0}
            className="flex min-h-0 flex-1 flex-col overflow-y-auto bg-white/2 p-4 md:max-h-[320px] md:min-h-[240px]"
          >
            {messages.length === 0 ? (
              <div className="flex flex-1 flex-col items-center justify-center text-center">
                <div className="mb-3 flex h-11 w-11 items-center justify-center rounded-xl border border-white/8 bg-white/[0.03]">
                  <ChatBubbleLeftRightIcon className="h-5 w-5 text-zinc-400" />
                </div>
                <p className="text-sm font-medium text-zinc-50">{supportMode ? "What can V19 Support fix for you?" : "Ask V19"}</p>
                <p className="mt-1 max-w-[30ch] text-xs leading-5 text-zinc-400">{supportMode ? "Sign-in, verification, live status and refunds within policy. Never share passwords or keys here." : "Answers from V19's public docs, with sources. Never share passwords or keys here."}</p>
                <div className="mt-4 flex flex-wrap justify-center gap-2">
                  {(supportMode ? SUPPORT_SUGGESTIONS : SUGGESTIONS).map((s) => (
                    <button
                      key={s}
                      onClick={() => setInput(s)}
                      className="rounded-lg border border-white/8 bg-white/[0.03] px-3 py-1.5 text-left text-xs text-zinc-300 hover:border-white/20 hover:text-zinc-50 focus-visible:text-zinc-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-zinc-300"
                    >
                      {s}
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              <div className="space-y-3">
                {messages.map((m) => (
                  <div
                    key={m.id}
                    className={`flex chat-msg-enter ${m.role === "user" ? "justify-end" : "justify-start"}`}
                  >
                    <div
                      className={`rounded-2xl text-sm ${
                        m.role === "user"
                          ? "max-w-[85%] rounded-br-md bg-white/[0.09] px-3 py-2 text-zinc-50"
                          : "w-full px-0.5 py-1 text-zinc-100"
                      }`}
                    >
                      {m.role === "assistant" && (
                        <div className="mb-1 flex items-center justify-between gap-2">
                          <span className="text-[11px] font-medium text-zinc-500">{m.mode === "support" ? "V19 Support · AI assistant" : m.mode === "ai" ? "Ask V19 · AI answer from the cited docs" : "Ask V19 · from the docs"}</span>
                          <button
                            onClick={() => copyResponse(m.content)}
                            aria-label="Copy"
                            className="rounded-sm p-0.5 text-zinc-500 hover:bg-white/[0.06] hover:text-zinc-100"
                          >
                            <ClipboardDocumentIcon className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      )}
                      <p className="whitespace-pre-wrap leading-relaxed">{m.content}</p>
                      {m.role === "assistant" && m.accessForm && <AccessRequestForm />}
                      {m.role === "assistant" && m.refundConfirm && <ConfirmAction endpoint="/api/support/confirm-refund" body={{ token: m.refundConfirm.token, source: "chat" }} label={`Confirm refund of ${m.refundConfirm.amount}`} doneText="Done. The refund is on its way to your card." />}
                      {m.role === "assistant" && m.supportAction && <SupportActionCard action={m.supportAction} />}
                      {m.role === "assistant" && m.ratingToken && <ChatRating token={m.ratingToken} onReply={(reply, token) => setMessages((prev) => [...prev, { id: crypto.randomUUID(), role: "assistant", content: reply, timestamp: new Date(), mode: "support", ...(token ? { ratingToken: token } : {}) }])} />}
                      {m.role === "assistant" && m.mode === "grounded" && m.question && m.unsure && (
                        <Link href={SUPPORT_CONTACT_HREF} onNavigate={() => {
                          stageSupportContactDraft(m.question!);
                          setOpen(false);
                        }} className="mt-2 mr-3 inline-block text-[11px] text-zinc-300 underline underline-offset-2 hover:text-white">Review a support request</Link>
                      )}
                      {m.role === "assistant" && m.mode === "grounded" && m.question && (
                        <button type="button" onClick={() => void askAi(m.question!)} disabled={loading} className="mt-2 text-[11px] text-zinc-400 underline underline-offset-2 hover:text-white disabled:opacity-50">Get a fuller AI answer (signed-in workspaces; uses prepaid credits)</button>
                      )}
                      {m.role === "assistant" && m.sources && m.sources.length > 0 && (
                        <ul aria-label="Sources" className="mt-2 flex flex-wrap gap-x-3 gap-y-1 border-t border-white/6 pt-2 text-[11px]">
                          {m.sources.map((src) => internalSourceHref.test(src.href) ? <li key={src.href + src.title}><Link href={src.href} onNavigate={() => openCitedSource(src.href)} className="text-zinc-400 underline underline-offset-2 hover:text-white">{src.title}</Link></li> : null)}
                        </ul>
                      )}
                    </div>
                  </div>
                ))}
                {loading && (
                  <div className="flex justify-start">
                    <div role="status" aria-label={supportMode ? "V19 Support is replying" : "Finding an answer"} className="flex gap-1 px-0.5 py-2">
                      <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-zinc-400" />
                      <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-zinc-400 [animation-delay:0.2s]" />
                      <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-zinc-400 [animation-delay:0.4s]" />
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>

          <div className="border-t border-white/8 bg-[#141414] p-3">
            {error && <p role="alert" className="mb-2 text-xs text-red-300">{error}</p>}
            {supportMode && sessionStatus !== "authenticated" && (
              <input type="email" value={supportEmail} onChange={(e) => setSupportEmail(e.target.value)} placeholder="Your email, so we can follow up" aria-label="Your email" autoComplete="email" className="mb-2 w-full rounded-lg border border-white/8 bg-black/30 px-3 py-2 text-xs text-zinc-100 placeholder:text-zinc-500 focus:border-white/25 focus:outline-none" />
            )}
            <div className="flex items-center gap-2">
              <input
                type="text"
                value={input}
                onChange={(e) => setInput(e.target.value)}
                onKeyDown={handleKeyDown}
                placeholder={supportMode ? "Tell V19 Support what's wrong…" : "Ask about setup, security, pricing…"}
                aria-label="Ask V19 a question"
                readOnly={loading}
                className="min-w-0 flex-1 rounded-xl border border-white/8 bg-black/30 px-3 py-2.5 text-base text-zinc-50 placeholder:text-zinc-500 transition-colors focus:border-white/25 focus:outline-hidden md:text-sm"
              />
              <DictationButton disabled={loading} onPhrase={(p) => setInput((cur) => appendTranscript(cur, p))} />
              <button
                onClick={sendMessage}
                disabled={!input.trim() || loading}
                className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-zinc-50 text-zinc-950 transition-colors hover:bg-white disabled:cursor-not-allowed disabled:bg-white/[0.08] disabled:text-zinc-500"
                aria-label="Send"
              >
                <PaperAirplaneIcon className="h-4 w-4" />
              </button>
            </div>
            {supportMode && <p className="mt-2 text-[11px] leading-4 text-zinc-500">V19 Support is an AI assistant. Money outside our refund policy, legal and irreversible matters go to a person. You can also email {SUPPORT_EMAIL}.</p>}
          </div>
        </div>
      )}
    </>
  );
}

/** Records a role request for workspace admins to review in Members. */
function AccessRequestForm() {
  const [role, setRole] = useState("operator");
  const [reason, setReason] = useState("");
  const [state, setState] = useState<{ kind: "recorded"; message: string; referenceId?: string } | { kind: "error"; message: string } | null>(null);
  const [busy, setBusy] = useState(false);
  async function send() {
    setBusy(true);
    try {
      const response = await fetch("/api/support/access-request", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ requestedRole: role, reason }) });
      const r = await response.json();
      if (response.ok && r?.ok === true) {
        setState({ kind: "recorded", message: r.message, referenceId: r.referenceId });
      } else {
        setState({ kind: "error", message: r?.error === "already_has_role" ? "You already have that role or a higher one."
          : r?.error === "reason_required" ? "Add a short reason." : "Could not confirm that the request was recorded." });
      }
    } catch {
      setState({ kind: "error", message: "Could not confirm that the request was recorded." });
    } finally {
      setBusy(false);
    }
  }
  if (state?.kind === "recorded") return (
    <p role="status" className="mt-2 break-words text-[11px] text-emerald-300">
      {state.message}{state.referenceId && <span className="mt-1 block">Reference {state.referenceId}</span>}
    </p>
  );
  return (
    <div className="mt-2 space-y-1.5 border-t border-white/6 pt-2 text-[11px]">
      <label className="block text-zinc-400" htmlFor="ask-axiom-role">Role you need</label>
      <select id="ask-axiom-role" value={role} onChange={(e) => setRole(e.target.value)} className="w-full rounded-sm border border-white/10 bg-black/30 px-2 py-1">{["operator", "security_reviewer", "finance_viewer", "admin"].map((r) => <option key={r} value={r}>{r.replace("_", " ")}</option>)}</select>
      <label className="block text-zinc-400" htmlFor="ask-axiom-reason">Why</label>
      <input id="ask-axiom-reason" value={reason} onChange={(e) => setReason(e.target.value)} maxLength={500} className="w-full rounded-sm border border-white/10 bg-black/30 px-2 py-1" placeholder="e.g. I approve staging releases for the web team" />
      <button type="button" disabled={busy} onClick={() => void send()} className="rounded-sm bg-zinc-100 px-2 py-1 font-medium text-zinc-950 disabled:opacity-50">Ask an admin</button>
      {state?.kind === "error" && <p role="alert" className="text-rose-300">{state.message}</p>}
    </div>
  );
}

const ACTION_ERRORS: Record<string, string> = {
  role_not_allowed: "Your role cannot run this. Ask a workspace admin.",
  rate_limited: "Too many requests. Please wait a minute.",
  seal_conflict: "Another seal finished at the same moment. Try again.",
};

/** One governed action, shown with exactly what it does; runs only after the person confirms it. */
function SupportActionCard({ action }: { action: SupportAction }) {
  const info = SUPPORT_ACTION_INFO[action];
  const [confirming, setConfirming] = useState(false); const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);
  async function run() {
    setBusy(true);
    const r = await fetch("/api/support/action", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action, confirmed: action }) }).then((x) => x.json()).catch(() => null);
    setResult(r?.ok ? { ok: true, text: String(r.message) } : { ok: false, text: ACTION_ERRORS[r?.error] ?? "Could not run this action." });
    setBusy(false); setConfirming(false);
  }
  if (result) return <p role={result.ok ? "status" : "alert"} className={`mt-2 text-[11px] ${result.ok ? "text-emerald-300" : "text-rose-300"}`}>{result.text}{result.ok && <> <Link href={action === "list_expiring_keys" ? "/control/api-keys" : "/control/trust-tools"} className="underline">{action === "list_expiring_keys" ? "API keys" : "Trust tools"}</Link></>}</p>;
  return (
    <div className="mt-2 space-y-1.5 border-t border-white/6 pt-2 text-[11px]">
      {!confirming ? (
        <button type="button" onClick={() => setConfirming(true)} className="rounded-sm border border-white/15 px-2 py-1 font-medium text-zinc-100 hover:bg-white/5">{info.label}</button>
      ) : (
        <>
          <p className="text-zinc-300">{info.confirmText}</p>
          <div className="flex gap-1.5">
            <button type="button" disabled={busy} onClick={() => void run()} className="rounded-sm bg-zinc-100 px-2 py-1 font-medium text-zinc-950 disabled:opacity-50">Confirm: {info.label.toLowerCase()}</button>
            <button type="button" disabled={busy} onClick={() => setConfirming(false)} className="rounded-sm px-2 py-1 text-zinc-400 hover:text-zinc-200">Cancel</button>
          </div>
        </>
      )}
    </div>
  );
}

const RATE_ERRORS: Record<string, string> = {
  invalid: "This rating has expired. Just type what's still wrong below.",
  needs_comment: "Tell V19 Support in a few words what's still wrong.",
  rate_limited: "Too many tries. Please wait a minute.",
};

/** "Did this solve it?" under one V19 Support answer. "No" asks what's still wrong; the new answer appears below. */
function ChatRating({ token, onReply }: { token: string; onReply: (reply: string, ratingToken: string | null) => void }) {
  const [state, setState] = useState<"ask" | "explain" | "busy" | "done">("ask");
  const [note, setNote] = useState("");
  const [message, setMessage] = useState<string | null>(null);
  async function send(value: "solved" | "not_solved") {
    setState("busy"); setMessage(null);
    const r = await fetch("/api/support/rate", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ token, value, comment: value === "not_solved" ? note : "" }) }).then((x) => x.json()).catch(() => null);
    if (!r?.ok) { setState(value === "not_solved" ? "explain" : "ask"); setMessage(RATE_ERRORS[r?.error] ?? "That didn't go through. Try again."); return; }
    setState("done");
    if (typeof r.reply === "string" && r.reply) onReply(r.reply, typeof r.ratingToken === "string" ? r.ratingToken : null);
    setMessage(r.result === "escalated" ? "Passed to a person on our team." : value === "solved" ? "Thanks for letting us know." : r.result === "unchanged" ? "Already recorded." : "Here's a new answer.");
  }
  if (state === "done") return <p role="status" className="mt-2 text-[11px] text-zinc-400">{message}</p>;
  return (
    <div className="mt-2 space-y-1.5 border-t border-white/6 pt-2 text-[11px]">
      {state !== "explain" ? (
        <div className="flex items-center gap-1.5">
          <span className="text-zinc-400">Did this solve it?</span>
          <button type="button" disabled={state === "busy"} onClick={() => void send("solved")} className="rounded-sm border border-white/15 px-2 py-0.5 font-medium text-zinc-100 hover:bg-white/5 disabled:opacity-50">Yes</button>
          <button type="button" disabled={state === "busy"} onClick={() => setState("explain")} className="rounded-sm border border-white/15 px-2 py-0.5 font-medium text-zinc-100 hover:bg-white/5 disabled:opacity-50">No</button>
        </div>
      ) : (
        <form onSubmit={(e) => { e.preventDefault(); void send("not_solved"); }} className="space-y-1.5">
          <label className="block text-zinc-300" htmlFor={`rate-${token.slice(-8)}`}>What&apos;s still wrong?</label>
          <input id={`rate-${token.slice(-8)}`} value={note} onChange={(e) => setNote(e.target.value)} maxLength={2000} minLength={5} required className="w-full rounded-sm border border-white/15 bg-black/30 px-2 py-1 text-zinc-100 focus:border-white/40 focus:outline-none" />
          <div className="flex gap-1.5">
            <button type="submit" className="rounded-sm bg-zinc-100 px-2 py-1 font-medium text-zinc-950">Send</button>
            <button type="button" onClick={() => setState("ask")} className="rounded-sm px-2 py-1 text-zinc-400 hover:text-zinc-200">Cancel</button>
          </div>
        </form>
      )}
      {message && <p role="alert" className="text-rose-300">{message}</p>}
    </div>
  );
}
