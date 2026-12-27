"use client";

import Link from "next/link";
import { FormEvent, useRef, useState } from "react";

interface Activity {
  toolName: string;
  state: "started" | "completed" | "failed";
  input?: string;
  result?: string;
}

interface ChatMessage {
  id: string;
  role: "user" | "assistant";
  text: string;
  activities: Activity[];
}

interface StreamEvent {
  event: string;
  data: unknown;
}

type PromptKind = "leaf" | "flame" | "search" | "cart";

const suggestedPrompts: Array<{
  title: string;
  description: string;
  prompt: string;
  kind: PromptKind;
}> = [
  {
    title: "Find vegetarian food",
    description: "Fresh ideas, plant-forward",
    prompt: "Find vegetarian food",
    kind: "leaf",
  },
  {
    title: "Find spicy food",
    description: "Bring a little heat",
    prompt: "Find spicy food",
    kind: "flame",
  },
  {
    title: "Explore restaurants",
    description: "See what is on the menu",
    prompt: "Explore restaurants",
    kind: "search",
  },
  {
    title: "View my cart",
    description: "Pick up where you left off",
    prompt: "Show me my cart",
    kind: "cart",
  },
];

function PromptIcon({ kind }: { kind: PromptKind }) {
  return (
    <svg
      aria-hidden="true"
      className="h-5 w-5"
      fill="none"
      stroke="currentColor"
      strokeLinecap="round"
      strokeLinejoin="round"
      strokeWidth="1.7"
      viewBox="0 0 24 24"
    >
      {kind === "leaf" && (
        <>
          <path d="M20 4c-8-.5-15 3.2-15 10a6 6 0 0 0 6 6c6.8 0 10.5-7 9-16Z" />
          <path d="M7 17c2.5-3 5.5-5.3 10-7" />
        </>
      )}
      {kind === "flame" && (
        <path d="M12 22a8 8 0 0 0 8-8c0-4.8-3.3-7.8-7-12 0 4-2 5.5-4 7.5C7 11.5 4 14 4 17a8 8 0 0 0 8 5Zm0-3a3 3 0 0 0 3-3c0-1.5-1.1-2.8-3-4.5-.3 2-3 3-3 4.5a3 3 0 0 0 3 3Z" />
      )}
      {kind === "search" && (
        <>
          <circle cx="10.8" cy="10.8" r="6.8" />
          <path d="m16 16 4.5 4.5" />
        </>
      )}
      {kind === "cart" && (
        <>
          <path d="M3 4h2l2.4 11.2a2 2 0 0 0 2 1.6h8.7a2 2 0 0 0 2-1.6L22 8H6" />
          <circle cx="10" cy="20" r="1" />
          <circle cx="18" cy="20" r="1" />
        </>
      )}
    </svg>
  );
}

function FoodIllustration() {
  return (
    <div
      aria-hidden="true"
      className="relative mx-auto aspect-[1.12] w-full max-w-[27rem]"
    >
      <div className="absolute inset-[8%] rounded-full bg-[#e7eee2]" />
      <div className="absolute left-[9%] top-[18%] h-12 w-12 rounded-2xl bg-[#e5b867] shadow-lg shadow-[#caa958]/20" />
      <div className="absolute right-[11%] top-[13%] h-8 w-8 rounded-full bg-[#d97c5e] shadow-lg shadow-[#d97c5e]/20" />
      <div className="absolute bottom-[13%] left-[12%] h-7 w-7 rounded-full bg-[#8ba87a]" />
      <svg className="absolute inset-0 h-full w-full" viewBox="0 0 440 390">
        <ellipse cx="220" cy="207" fill="#dce5d8" rx="173" ry="137" />
        <ellipse
          cx="220"
          cy="193"
          fill="#fffdf8"
          rx="160"
          ry="126"
          stroke="#e6e8df"
          strokeWidth="3"
        />
        <ellipse cx="220" cy="193" fill="#f3eee2" rx="126" ry="94" />
        <path
          d="M112 183c9 61 51 105 108 105s99-44 108-105H112Z"
          fill="#315a42"
        />
        <ellipse cx="220" cy="184" fill="#d9a354" rx="108" ry="32" />
        <path
          d="M141 181c20-23 39 22 60-1s39 20 59-2 30 16 42 1"
          fill="none"
          stroke="#f4d18c"
          strokeLinecap="round"
          strokeWidth="8"
        />
        <path
          d="M154 165c14-16 28 17 44 1s31 16 47 0 27 13 39 1"
          fill="none"
          stroke="#f4d18c"
          strokeLinecap="round"
          strokeWidth="6"
        />
        <circle cx="177" cy="188" r="8" fill="#d96e4c" />
        <circle cx="249" cy="174" r="9" fill="#d96e4c" />
        <circle cx="278" cy="194" r="7" fill="#8aa477" />
        <path d="M203 158c-8-20 4-28 16-31 3 15-3 26-16 31Z" fill="#6f9360" />
        <path d="M216 159c3-19 17-24 30-21-4 15-15 22-30 21Z" fill="#86a875" />
        <path d="M197 163c-13-13-10-26-2-35 11 11 12 24 2 35Z" fill="#9bb487" />
      </svg>
      <div className="absolute bottom-[10%] right-[8%] flex h-14 w-14 items-center justify-center rounded-2xl border border-white/80 bg-white/90 text-[#315a42] shadow-xl shadow-[#233b2c]/10 backdrop-blur">
        <PromptIcon kind="leaf" />
      </div>
    </div>
  );
}

function readEvent(block: string): StreamEvent | null {
  let event = "message";
  let data = "";
  for (const line of block.split(/\r?\n/)) {
    if (line.startsWith("event:")) event = line.slice(6).trim();
    if (line.startsWith("data:")) data += line.slice(5).trim();
  }
  if (!data) return null;
  try {
    return { event, data: JSON.parse(data) as unknown };
  } catch {
    throw new Error("The assistant returned an invalid stream event.");
  }
}

async function readError(response: Response): Promise<string> {
  try {
    const body = (await response.json()) as {
      error?: { message?: string } | null;
    };
    return body.error?.message ?? "The request could not be completed.";
  } catch {
    return "The request could not be completed.";
  }
}

export default function Home() {
  const [authenticated, setAuthenticated] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [city, setCity] = useState("");
  const [diet, setDiet] = useState("");
  const [allergens, setAllergens] = useState("");
  const [budget, setBudget] = useState("500");
  const [message, setMessage] = useState("");
  const [conversationId, setConversationId] = useState<string>();
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const submissionInFlight = useRef(false);

  function showAssistantError(assistantId: string, message: string) {
    setError(message);
    setMessages((current) =>
      current.map((item) =>
        item.id === assistantId && !item.text
          ? { ...item, text: message }
          : item,
      ),
    );
  }

  async function startSession(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      const response = await fetch("/api/session/bootstrap", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify({
          city,
          diet: diet.trim() || undefined,
          allergens: allergens
            .split(",")
            .map((allergen) => allergen.trim())
            .filter(Boolean),
          budget: Number(budget),
        }),
      });
      if (!response.ok) throw new Error(await readError(response));
      setAuthenticated(true);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not start a session.");
    } finally {
      setBusy(false);
    }
  }

  async function submitMessage(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submissionInFlight.current) return;
    const currentMessage = message.trim();
    if (!currentMessage || busy) return;

    const userMessage: ChatMessage = {
      id: crypto.randomUUID(),
      role: "user",
      text: currentMessage,
      activities: [],
    };
    const assistantId = crypto.randomUUID();
    submissionInFlight.current = true;

    try {
      setMessages((current) => [
        ...current,
        userMessage,
        { id: assistantId, role: "assistant", text: "", activities: [] },
      ]);
      setMessage("");
      setBusy(true);
      setError("");

      const response = await fetch("/api/agent/messages", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify({
          message: currentMessage,
          ...(conversationId ? { conversationId } : {}),
        }),
      });
      if (!response.ok) throw new Error(await readError(response));
      if (!response.body) throw new Error("The assistant response stream is unavailable.");

      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      let streamError = "";
      const handleEvent = (streamEvent: StreamEvent | null) => {
        if (!streamEvent || typeof streamEvent.data !== "object" || streamEvent.data === null) return;
        const data = streamEvent.data as Record<string, unknown>;
        if (streamEvent.event === "conversation" && typeof data.conversationId === "string") {
          setConversationId(data.conversationId);
        } else if (streamEvent.event === "text" && typeof data.text === "string") {
          setMessages((current) =>
            current.map((item) =>
              item.id === assistantId ? { ...item, text: item.text + data.text } : item,
            ),
          );
        } else if (streamEvent.event === "activity" && typeof data.toolName === "string") {
          const activity: Activity = {
            toolName: data.toolName,
            state:
              data.state === "completed" || data.state === "failed"
                ? data.state
                : "started",
            ...(typeof data.input === "string" ? { input: data.input } : {}),
            ...(typeof data.result === "string" ? { result: data.result } : {}),
          };
          setMessages((current) =>
            current.map((item) =>
              item.id === assistantId
                ? { ...item, activities: [...item.activities, activity] }
                : item,
            ),
          );
        } else if (streamEvent.event === "error" && typeof data.message === "string") {
          streamError = data.message;
        }
      };

      while (true) {
        const { done, value } = await reader.read();
        buffer += decoder.decode(value, { stream: !done });
        const blocks = buffer.split(/\r?\n\r?\n/);
        buffer = blocks.pop() ?? "";
        for (const block of blocks) handleEvent(readEvent(block));
        if (done) break;
      }
      if (streamError) showAssistantError(assistantId, streamError);
    } catch (caught) {
      showAssistantError(
        assistantId,
        caught instanceof Error ? caught.message : "The assistant request failed.",
      );
    } finally {
      submissionInFlight.current = false;
      setBusy(false);
    }
  }

  async function logout() {
    setBusy(true);
    setError("");
    try {
      const response = await fetch("/api/session/logout", {
        method: "POST",
        credentials: "same-origin",
      });
      if (!response.ok) throw new Error(await readError(response));
      setAuthenticated(false);
      setConversationId(undefined);
      setMessages([]);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not end the session.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="relative isolate min-h-screen overflow-hidden bg-[#f7f8f4] text-[#20372e]">
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -left-40 -top-48 h-[32rem] w-[32rem] rounded-full bg-[#e7efe3]/80 blur-3xl"
      />
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -right-48 top-40 h-[30rem] w-[30rem] rounded-full bg-[#f4ead4]/70 blur-3xl"
      />

      <header className="relative z-10 mx-auto flex max-w-7xl items-center justify-between px-5 py-5 sm:px-8 lg:px-12">
        <Link aria-label="Twiggy Genie home" className="flex items-center gap-3" href="/">
          <span className="flex h-11 w-11 items-center justify-center rounded-2xl bg-[#315a42] text-white shadow-lg shadow-[#315a42]/15">
            <svg
              aria-hidden="true"
              className="h-6 w-6"
              fill="none"
              stroke="currentColor"
              strokeLinecap="round"
              strokeLinejoin="round"
              strokeWidth="1.7"
              viewBox="0 0 24 24"
            >
              <path d="M20 4c-8-.5-15 3.2-15 10a6 6 0 0 0 6 6c6.8 0 10.5-7 9-16Z" />
              <path d="M7 17c2.5-3 5.5-5.3 10-7" />
            </svg>
          </span>
          <span>
            <span className="block text-lg font-semibold tracking-tight">Twiggy Genie</span>
            <span className="block text-xs font-medium text-[#748477]">Food, thoughtfully found</span>
          </span>
        </Link>
        <div className="flex items-center gap-3">
          {authenticated && (
            <>
              <span className="hidden items-center gap-2 rounded-full border border-[#dfe8dc] bg-white/80 px-3 py-2 text-xs font-semibold text-[#54715b] sm:flex">
                <span className="h-2 w-2 rounded-full bg-[#76a477]" />
                Your session is active
              </span>
              <button
                className="rounded-full border border-[#d6e0d3] bg-white/80 px-4 py-2 text-sm font-semibold text-[#315a42] transition hover:border-[#315a42] hover:bg-white disabled:cursor-not-allowed disabled:opacity-50"
                disabled={busy}
                onClick={logout}
                type="button"
              >
                Log out
              </button>
            </>
          )}
          {!authenticated && (
            <span className="rounded-full border border-[#dfe8dc] bg-white/70 px-3 py-2 text-xs font-semibold text-[#54715b]">
              Your personal food companion
            </span>
          )}
        </div>
      </header>

      <div className="relative z-10 mx-auto max-w-7xl px-5 pb-10 sm:px-8 lg:px-12">
        {!authenticated ? (
          <section className="grid min-h-[calc(100vh-6rem)] items-center gap-8 py-5 lg:grid-cols-[1.05fr_0.95fr] lg:gap-14">
            <div className="flex flex-col justify-center">
              <span className="mb-5 inline-flex w-fit items-center gap-2 rounded-full border border-[#dce7d8] bg-white/80 px-3.5 py-2 text-xs font-bold uppercase tracking-[0.16em] text-[#56745d] shadow-sm">
                <span className="h-2 w-2 rounded-full bg-[#8baa78]" />
                A calmer way to choose
              </span>
              <h1 className="max-w-2xl text-4xl font-semibold leading-[1.08] tracking-[-0.045em] text-[#20372e] sm:text-5xl lg:text-[3.65rem]">
                Good food feels even better when it finds you.
              </h1>
              <p className="mt-5 max-w-xl text-base leading-7 text-[#68786c] sm:text-lg">
                Tell Twiggy Genie what you are craving. Explore real restaurants,
                discover menus, and shape your order at your own pace.
              </p>
              <div className="mt-2">
                <FoodIllustration />
              </div>
              <div className="mt-1 flex flex-wrap gap-x-6 gap-y-2 text-sm font-medium text-[#597260]">
                <span className="inline-flex items-center gap-2">
                  <span className="h-1.5 w-1.5 rounded-full bg-[#79a170]" />
                  Built around your preferences
                </span>
                <span className="inline-flex items-center gap-2">
                  <span className="h-1.5 w-1.5 rounded-full bg-[#d69a5d]" />
                  You stay in control
                </span>
              </div>
            </div>

            <section className="rounded-[2rem] border border-[#e2e8df] bg-white/90 p-6 shadow-[0_24px_80px_-36px_rgba(32,55,46,0.28)] backdrop-blur sm:p-9">
              <div className="mb-7">
                <span className="mb-4 flex h-12 w-12 items-center justify-center rounded-2xl bg-[#edf3e9] text-[#315a42]">
                  <PromptIcon kind="leaf" />
                </span>
                <p className="text-xs font-bold uppercase tracking-[0.16em] text-[#799079]">
                  Your table, your way
                </p>
                <h2 className="mt-2 text-2xl font-semibold tracking-tight text-[#20372e] sm:text-3xl">
                  Set up your food profile
                </h2>
                <p className="mt-2 text-sm leading-6 text-[#718075]">
                  Share a few details so your session starts with what matters to you.
                </p>
              </div>

              <form className="space-y-4" onSubmit={startSession}>
                <label className="grid gap-2 text-sm font-semibold text-[#405a49]">
                  Your city
                  <input
                    className="rounded-xl border border-[#dce5d9] bg-[#fcfdfa] px-4 py-3 text-[#20372e] outline-none transition placeholder:text-[#a0aca0] focus:border-[#709172] focus:ring-4 focus:ring-[#709172]/10"
                    placeholder="e.g. Bengaluru"
                    required
                    value={city}
                    onChange={(event) => setCity(event.target.value)}
                  />
                </label>
                <label className="grid gap-2 text-sm font-semibold text-[#405a49]">
                  Dietary preference
                  <input
                    className="rounded-xl border border-[#dce5d9] bg-[#fcfdfa] px-4 py-3 text-[#20372e] outline-none transition placeholder:text-[#a0aca0] focus:border-[#709172] focus:ring-4 focus:ring-[#709172]/10"
                    placeholder="Optional"
                    value={diet}
                    onChange={(event) => setDiet(event.target.value)}
                  />
                </label>
                <label className="grid gap-2 text-sm font-semibold text-[#405a49]">
                  Allergens to avoid
                  <input
                    className="rounded-xl border border-[#dce5d9] bg-[#fcfdfa] px-4 py-3 text-[#20372e] outline-none transition placeholder:text-[#a0aca0] focus:border-[#709172] focus:ring-4 focus:ring-[#709172]/10"
                    placeholder="Comma separated, optional"
                    value={allergens}
                    onChange={(event) => setAllergens(event.target.value)}
                  />
                </label>
                <label className="grid gap-2 text-sm font-semibold text-[#405a49]">
                  Budget per order
                  <span className="relative">
                    <span className="absolute left-4 top-1/2 -translate-y-1/2 text-sm text-[#859486]">₹</span>
                    <input
                      className="w-full rounded-xl border border-[#dce5d9] bg-[#fcfdfa] py-3 pl-9 pr-4 text-[#20372e] outline-none transition focus:border-[#709172] focus:ring-4 focus:ring-[#709172]/10"
                      min="0"
                      required
                      step="1"
                      type="number"
                      value={budget}
                      onChange={(event) => setBudget(event.target.value)}
                    />
                  </span>
                </label>
                {error && (
                  <p className="rounded-xl border border-[#f1d5cd] bg-[#fff7f4] px-4 py-3 text-sm text-[#a34f3d]" role="alert">
                    {error}
                  </p>
                )}
                <button
                  className="group flex w-full items-center justify-center gap-2 rounded-xl bg-[#315a42] px-5 py-3.5 font-semibold text-white shadow-lg shadow-[#315a42]/15 transition hover:-translate-y-0.5 hover:bg-[#274b36] hover:shadow-xl disabled:cursor-not-allowed disabled:opacity-50"
                  disabled={busy}
                  type="submit"
                >
                  {busy ? "Starting..." : "Start ordering"}
                  {!busy && (
                    <svg aria-hidden="true" className="h-4 w-4 transition-transform group-hover:translate-x-1" fill="none" viewBox="0 0 20 20">
                      <path d="M4 10h12m-5-5 5 5-5 5" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.8" />
                    </svg>
                  )}
                </button>
                <p className="pt-1 text-center text-xs leading-5 text-[#89968b]">
                  Your session uses a secure HttpOnly cookie. Your authentication token is never shown to this page.
                </p>
              </form>
            </section>
          </section>
        ) : (
          <>
            <section className="grid items-center gap-3 pb-5 pt-4 sm:gap-5 lg:grid-cols-[1fr_0.78fr] lg:pb-8">
              <div className="py-5">
                <span className="mb-4 inline-flex items-center gap-2 rounded-full border border-[#dce7d8] bg-white/75 px-3.5 py-2 text-xs font-bold uppercase tracking-[0.16em] text-[#56745d] shadow-sm">
                  <span className="h-2 w-2 rounded-full bg-[#8baa78]" />
                  Your AI dining companion
                </span>
                <h1 className="max-w-2xl text-4xl font-semibold leading-[1.08] tracking-[-0.045em] text-[#20372e] sm:text-5xl lg:text-[3.5rem]">
                  Your next favorite meal starts with a craving.
                </h1>
                <p className="mt-4 max-w-2xl text-base leading-7 text-[#68786c]">
                  Find a place, explore the menu, and make the choice that feels right.
                  Twiggy Genie is here to help with every thoughtful bite.
                </p>
              </div>
              <div className="hidden lg:block">
                <FoodIllustration />
              </div>
            </section>

            <section className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_19rem]">
              <div className="overflow-hidden rounded-[1.75rem] border border-[#e2e8df] bg-white shadow-[0_24px_80px_-40px_rgba(32,55,46,0.28)]">
                <div className="flex items-center justify-between border-b border-[#edf0e9] px-5 py-4 sm:px-7">
                  <div className="flex items-center gap-3">
                    <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#edf3e9] text-[#315a42]">
                      <svg aria-hidden="true" className="h-5 w-5" fill="none" viewBox="0 0 24 24">
                        <path d="M12 3 13.8 9.2 20 11l-6.2 1.8L12 19l-1.8-6.2L4 11l6.2-1.8L12 3Z" stroke="currentColor" strokeLinejoin="round" strokeWidth="1.5" />
                        <path d="m19 15 .9 2.1L22 18l-2.1.9L19 21l-.9-2.1L16 18l2.1-.9L19 15Z" fill="currentColor" />
                      </svg>
                    </span>
                    <div>
                      <h2 className="font-semibold text-[#263d30]">Your conversation</h2>
                      <p className="text-xs text-[#849187]">A little help finding something delicious</p>
                    </div>
                  </div>
                  <span className="hidden rounded-full bg-[#f1f6ef] px-3 py-1.5 text-xs font-semibold text-[#55765b] sm:inline-flex">
                    Private session
                  </span>
                </div>

                {messages.length === 0 ? (
                  <div className="px-5 py-8 sm:px-8 sm:py-10">
                    <div className="mx-auto max-w-xl text-center">
                      <span className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-[#f5f0e4] text-[#b17e3f]">
                        <svg aria-hidden="true" className="h-7 w-7" fill="none" viewBox="0 0 24 24">
                          <path d="M12 3.5c0 4.1-2.2 5.8-4.2 7.8A6 6 0 1 0 18 15.5c0-3.1-1.9-6.3-6-12Z" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.5" />
                          <path d="M9 16a3 3 0 0 0 3 3" stroke="currentColor" strokeLinecap="round" strokeWidth="1.5" />
                        </svg>
                      </span>
                      <p className="mt-5 text-xs font-bold uppercase tracking-[0.16em] text-[#82917f]">
                        Start with a craving
                      </p>
                      <h3 className="mt-2 text-2xl font-semibold tracking-tight text-[#263d30]">
                        What sounds good today?
                      </h3>
                      <p className="mx-auto mt-2 max-w-md text-sm leading-6 text-[#7a887e]">
                        Choose a starting point or tell Twiggy Genie exactly what you have in mind.
                      </p>
                    </div>
                    <div className="mx-auto mt-7 grid max-w-2xl gap-3 sm:grid-cols-2">
                      {suggestedPrompts.map((item) => (
                        <button
                          className="group flex items-center gap-3 rounded-2xl border border-[#e7ebe3] bg-[#fdfdfa] p-4 text-left transition hover:-translate-y-0.5 hover:border-[#b7cbb2] hover:bg-[#f5f8f2] hover:shadow-lg hover:shadow-[#315a42]/5 disabled:cursor-not-allowed disabled:opacity-50"
                          disabled={busy}
                          key={item.title}
                          onClick={() => setMessage(item.prompt)}
                          type="button"
                        >
                          <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-[#edf3e9] text-[#456a4d] transition group-hover:bg-[#e4eddf]">
                            <PromptIcon kind={item.kind} />
                          </span>
                          <span className="min-w-0 flex-1">
                            <span className="block text-sm font-semibold text-[#334b39]">{item.title}</span>
                            <span className="mt-0.5 block text-xs text-[#89958a]">{item.description}</span>
                          </span>
                          <svg aria-hidden="true" className="h-4 w-4 shrink-0 text-[#9aa79b] transition group-hover:translate-x-1 group-hover:text-[#456a4d]" fill="none" viewBox="0 0 20 20">
                            <path d="M4 10h12m-5-5 5 5-5 5" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.6" />
                          </svg>
                        </button>
                      ))}
                    </div>
                  </div>
                ) : (
                  <section aria-live="polite" className="max-h-[58vh] min-h-[20rem] space-y-6 overflow-y-auto bg-[#fbfcfa] px-4 py-6 sm:px-7 sm:py-8">
                    {messages.map((item) => (
                      <article
                        className={`flex items-end gap-2.5 sm:gap-3 ${
                          item.role === "user" ? "justify-end" : "justify-start"
                        }`}
                        key={item.id}
                      >
                        {item.role === "assistant" && (
                          <span className="mb-1 flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-[#315a42] text-white shadow-sm">
                            <svg aria-hidden="true" className="h-4 w-4" fill="none" viewBox="0 0 24 24">
                              <path d="M20 4c-8-.5-15 3.2-15 10a6 6 0 0 0 6 6c6.8 0 10.5-7 9-16Z" stroke="currentColor" strokeLinejoin="round" strokeWidth="1.6" />
                              <path d="M7 17c2.5-3 5.5-5.3 10-7" stroke="currentColor" strokeLinecap="round" strokeWidth="1.6" />
                            </svg>
                          </span>
                        )}
                        <div
                          className={`max-w-[88%] rounded-2xl px-4 py-3.5 shadow-sm sm:max-w-[82%] ${
                            item.role === "user"
                              ? "rounded-br-md bg-[#315a42] text-white shadow-[#315a42]/10"
                              : "rounded-bl-md border border-[#e8ece5] bg-white text-[#33473a]"
                          }`}
                        >
                          <p className="whitespace-pre-wrap text-sm leading-6">
                            {item.text ||
                              (busy && item.role === "assistant" ? (
                                <span className="inline-flex items-center gap-2 text-[#7c8b7e]">
                                  Thinking
                                  <span className="flex gap-1">
                                    <span className="h-1 w-1 animate-pulse rounded-full bg-[#789178]" />
                                    <span className="h-1 w-1 animate-pulse rounded-full bg-[#789178] [animation-delay:150ms]" />
                                    <span className="h-1 w-1 animate-pulse rounded-full bg-[#789178] [animation-delay:300ms]" />
                                  </span>
                                </span>
                              ) : "")}
                          </p>
                          {item.activities.length > 0 && (
                            <div className={`mt-3 space-y-2 border-t pt-2 ${
                              item.role === "user" ? "border-white/20" : "border-[#edf0e9]"
                            }`}>
                              {item.activities.map((activity, index) => (
                                <details className="text-xs text-[#617166]" key={`${activity.toolName}-${index}`}>
                                  <summary className="cursor-pointer list-inside font-semibold transition hover:text-[#315a42]">
                                    <span className={`mr-1.5 inline-block h-1.5 w-1.5 rounded-full ${
                                      activity.state === "completed"
                                        ? "bg-[#78a274]"
                                        : activity.state === "failed"
                                          ? "bg-[#cf705a]"
                                          : "animate-pulse bg-[#d3a75e]"
                                    }`} />
                                    {activity.state === "started" ? "Running" : activity.state === "failed" ? "Failed" : "Completed"}: {activity.toolName}
                                  </summary>
                                  {activity.input && <pre className="mt-2 whitespace-pre-wrap break-words rounded-lg bg-[#f7f8f4] p-2.5 font-mono text-[11px]">{activity.input}</pre>}
                                  {activity.result && <pre className="mt-2 max-h-48 overflow-auto whitespace-pre-wrap break-words rounded-lg bg-[#f7f8f4] p-2.5 font-mono text-[11px]">{activity.result}</pre>}
                                </details>
                              ))}
                            </div>
                          )}
                        </div>
                        {item.role === "user" && (
                          <span className="mb-1 flex h-8 w-8 shrink-0 items-center justify-center rounded-xl border border-[#dce5d9] bg-white text-xs font-bold text-[#65816d]">
                            You
                          </span>
                        )}
                      </article>
                    ))}
                  </section>
                )}

                {error && (
                  <p className="mx-5 mb-4 rounded-xl border border-[#f1d5cd] bg-[#fff7f4] px-4 py-3 text-sm text-[#a34f3d] sm:mx-7" role="alert">
                    {error}
                  </p>
                )}
                <form className="border-t border-[#edf0e9] bg-white p-4 sm:p-5" onSubmit={submitMessage}>
                  <div className="flex items-center gap-2 rounded-2xl border border-[#dce5d9] bg-[#fbfcfa] p-1.5 pl-4 transition focus-within:border-[#709172] focus-within:ring-4 focus-within:ring-[#709172]/10 sm:gap-3">
                    <input
                      aria-label="Message Twiggy Genie"
                      className="min-w-0 flex-1 bg-transparent py-2.5 text-sm text-[#263d30] outline-none placeholder:text-[#9aa69b]"
                      disabled={busy}
                      id="chat-message"
                      placeholder="Tell us what you are craving..."
                      value={message}
                      onChange={(event) => setMessage(event.target.value)}
                    />
                    <button
                      aria-label="Send message"
                      className="flex h-11 shrink-0 items-center justify-center gap-2 rounded-xl bg-[#315a42] px-4 text-sm font-semibold text-white shadow-md shadow-[#315a42]/15 transition hover:-translate-y-0.5 hover:bg-[#274b36] disabled:cursor-not-allowed disabled:opacity-45 disabled:hover:translate-y-0"
                      disabled={busy || !message.trim()}
                      type="submit"
                    >
                      <span className="hidden sm:inline">Send</span>
                      <svg aria-hidden="true" className="h-4 w-4" fill="none" viewBox="0 0 20 20">
                        <path d="m3 3 14 7-14 7 2.5-7L3 3Zm2.5 7H17" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.6" />
                      </svg>
                    </button>
                  </div>
                  <p className="mt-3 text-center text-[11px] leading-5 text-[#98a297]">
                    Orders are only placed after you review and confirm the final preview.
                  </p>
                </form>
              </div>

              <aside className="space-y-4">
                <section className="rounded-[1.5rem] border border-[#e2e8df] bg-white p-5 shadow-[0_18px_60px_-38px_rgba(32,55,46,0.3)] sm:p-6">
                  <div className="flex items-center justify-between">
                    <div>
                      <p className="text-xs font-bold uppercase tracking-[0.14em] text-[#82917f]">Made for you</p>
                      <h2 className="mt-1 text-lg font-semibold text-[#263d30]">Dining profile</h2>
                    </div>
                    <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#edf3e9] text-[#456a4d]">
                      <PromptIcon kind="leaf" />
                    </span>
                  </div>
                  <dl className="mt-5 space-y-4">
                    <div className="flex items-start justify-between gap-3 border-b border-[#f0f2ed] pb-3">
                      <dt className="text-sm text-[#849187]">City</dt>
                      <dd className="text-right text-sm font-semibold text-[#405a49]">{city || "Not set"}</dd>
                    </div>
                    <div className="flex items-start justify-between gap-3 border-b border-[#f0f2ed] pb-3">
                      <dt className="text-sm text-[#849187]">Diet</dt>
                      <dd className="text-right text-sm font-semibold text-[#405a49]">{diet.trim() || "No preference"}</dd>
                    </div>
                    <div className="flex items-start justify-between gap-3 border-b border-[#f0f2ed] pb-3">
                      <dt className="text-sm text-[#849187]">Allergens</dt>
                      <dd className="max-w-[9rem] text-right text-sm font-semibold text-[#405a49]">{allergens.trim() || "None added"}</dd>
                    </div>
                    <div className="flex items-start justify-between gap-3">
                      <dt className="text-sm text-[#849187]">Order budget</dt>
                      <dd className="text-right text-sm font-semibold text-[#405a49]">₹{Number(budget).toLocaleString("en-IN")}</dd>
                    </div>
                  </dl>
                  <p className="mt-5 rounded-xl bg-[#f5f8f2] px-3.5 py-3 text-xs leading-5 text-[#6e806f]">
                    These preferences are part of your current session.
                  </p>
                </section>

                <section className="rounded-[1.5rem] border border-[#e3eade] bg-[#eef4ea] p-5 sm:p-6">
                  <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-white/80 text-[#456a4d]">
                    <svg aria-hidden="true" className="h-5 w-5" fill="none" viewBox="0 0 24 24">
                      <path d="M12 3 20 6v5c0 5-3.4 8.2-8 10-4.6-1.8-8-5-8-10V6l8-3Z" stroke="currentColor" strokeLinejoin="round" strokeWidth="1.5" />
                      <path d="m8.5 12 2.2 2.2 4.8-4.8" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.6" />
                    </svg>
                  </span>
                  <h2 className="mt-4 font-semibold text-[#334b39]">Thoughtful by design</h2>
                  <p className="mt-2 text-sm leading-6 text-[#6c7e6c]">
                    Explore at your pace. You will always see an order preview and confirm before anything is placed.
                  </p>
                </section>
              </aside>
            </section>
          </>
        )}
      </div>
    </main>
  );
}
