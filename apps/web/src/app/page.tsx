"use client";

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
    <main className="min-h-screen bg-[#f4f6f0] px-4 py-8 text-[#20372e] sm:px-8">
      <div className="mx-auto flex min-h-[calc(100vh-4rem)] w-full max-w-4xl flex-col overflow-hidden rounded-3xl border border-[#dce5d9] bg-white shadow-xl shadow-[#20372e]/5">
        <header className="flex items-center justify-between border-b border-[#e5ebe2] px-6 py-5 sm:px-8">
          <div>
            <p className="text-sm font-semibold uppercase tracking-[0.2em] text-[#65816d]">
              Twiggy Genie
            </p>
            <h1 className="mt-1 text-2xl font-semibold">Your food, thoughtfully found.</h1>
          </div>
          {authenticated && (
            <button
              className="rounded-full border border-[#cdd9cc] px-4 py-2 text-sm font-medium hover:bg-[#f4f6f0] disabled:opacity-50"
              disabled={busy}
              onClick={logout}
              type="button"
            >
              Log out
            </button>
          )}
        </header>

        {!authenticated ? (
          <form className="mx-auto flex w-full max-w-xl flex-1 flex-col justify-center gap-5 p-6 sm:p-10" onSubmit={startSession}>
            <div>
              <h2 className="text-xl font-semibold">Set up your food profile</h2>
              <p className="mt-2 text-sm leading-6 text-[#60736a]">
                Your session is stored in a secure, HttpOnly cookie. Your authentication token is never shown to this page.
              </p>
            </div>
            <label className="grid gap-2 text-sm font-medium">
              City
              <input className="rounded-xl border border-[#d5dfd2] px-4 py-3 outline-none focus:border-[#4e795b]" required value={city} onChange={(event) => setCity(event.target.value)} />
            </label>
            <label className="grid gap-2 text-sm font-medium">
              Dietary preference
              <input className="rounded-xl border border-[#d5dfd2] px-4 py-3 outline-none focus:border-[#4e795b]" placeholder="Vegetarian, vegan, etc. (optional)" value={diet} onChange={(event) => setDiet(event.target.value)} />
            </label>
            <label className="grid gap-2 text-sm font-medium">
              Allergens
              <input className="rounded-xl border border-[#d5dfd2] px-4 py-3 outline-none focus:border-[#4e795b]" placeholder="Peanuts, dairy (comma separated)" value={allergens} onChange={(event) => setAllergens(event.target.value)} />
            </label>
            <label className="grid gap-2 text-sm font-medium">
              Budget (₹)
              <input className="rounded-xl border border-[#d5dfd2] px-4 py-3 outline-none focus:border-[#4e795b]" min="0" required step="1" type="number" value={budget} onChange={(event) => setBudget(event.target.value)} />
            </label>
            <button className="rounded-xl bg-[#315a42] px-5 py-3 font-semibold text-white hover:bg-[#244834] disabled:opacity-50" disabled={busy} type="submit">
              {busy ? "Starting..." : "Start ordering"}
            </button>
          </form>
        ) : (
          <>
            <section aria-live="polite" className="flex-1 space-y-5 overflow-y-auto bg-[#fbfcfa] p-5 sm:p-8">
              {messages.length === 0 && (
                <div className="mx-auto mt-12 max-w-lg text-center">
                  <h2 className="text-xl font-semibold">What sounds good?</h2>
                  <p className="mt-2 text-sm leading-6 text-[#60736a]">
                    Ask for restaurants, explore a menu, or manage your cart. Twiggy Genie will always show an order preview and wait for your confirmation before placing it.
                  </p>
                </div>
              )}
              {messages.map((item) => (
                <article
                  className={`max-w-[88%] rounded-2xl px-4 py-3 ${
                    item.role === "user"
                      ? "ml-auto bg-[#315a42] text-white"
                      : "mr-auto border border-[#e1e9dd] bg-white"
                  }`}
                  key={item.id}
                >
                  <p className="whitespace-pre-wrap text-sm leading-6">
                    {item.text || (busy && item.role === "assistant" ? "Thinking..." : "")}
                  </p>
                  {item.activities.length > 0 && (
                    <div className="mt-3 space-y-2 border-t border-[#e7ece4] pt-2">
                      {item.activities.map((activity, index) => (
                        <details className="text-xs text-[#53675b]" key={`${activity.toolName}-${index}`}>
                          <summary className="cursor-pointer font-semibold">
                            {activity.state === "started" ? "Running" : activity.state === "failed" ? "Failed" : "Completed"}: {activity.toolName}
                          </summary>
                          {activity.input && <pre className="mt-2 whitespace-pre-wrap break-words">{activity.input}</pre>}
                          {activity.result && <pre className="mt-2 max-h-48 overflow-auto whitespace-pre-wrap break-words">{activity.result}</pre>}
                        </details>
                      ))}
                    </div>
                  )}
                </article>
              ))}
            </section>
            {error && <p className="px-6 py-2 text-sm text-red-700" role="alert">{error}</p>}
            <form className="flex gap-3 border-t border-[#e5ebe2] bg-white p-4 sm:p-6" onSubmit={submitMessage}>
              <input
                aria-label="Message Twiggy Genie"
                className="min-w-0 flex-1 rounded-xl border border-[#d5dfd2] px-4 py-3 outline-none focus:border-[#4e795b]"
                disabled={busy}
                placeholder="Find spicy vegetarian food in Chandigarh..."
                value={message}
                onChange={(event) => setMessage(event.target.value)}
              />
              <button className="rounded-xl bg-[#315a42] px-5 font-semibold text-white hover:bg-[#244834] disabled:opacity-50" disabled={busy || !message.trim()} type="submit">
                Send
              </button>
            </form>
          </>
        )}
        {!authenticated && error && <p className="px-6 pb-6 text-sm text-red-700" role="alert">{error}</p>}
      </div>
    </main>
  );
}
