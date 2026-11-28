import { useId, useLayoutEffect, useRef, useState } from "react";
import { api } from "../api.js";

const retryPrompt = "We couldn't confirm delivery. Retry this message.";
const directRefusals = new Map([
  [400, "Check the message and try again."],
  [401, "Sign in again to send this message."],
  [403, "This conversation is blocked. Open the conversation to review it."],
  [404, "Sending is unavailable here. Switch to the right workspace and try again."],
  [409, "This send could not be confirmed. Open the conversation and check what was sent."],
]);

export function ScopedMessagesPanel({ name, scopeName, messages = [], compose, onSent, composerOnly = false }) {
  const inputId = useId();
  const statusId = useId();
  const input = useRef(null);
  const submission = useRef(null);
  const inFlight = useRef(false);
  const context = compose?.contextKey && JSON.stringify([compose.contextKey, compose.recipientUserId, compose.conversationId ?? null]);
  const activeContext = useRef(context);
  useLayoutEffect(() => {
    activeContext.current = context;
    return () => { activeContext.current = null; };
  }, [context]);
  const [draft, setDraft] = useState("");
  const [feedback, setFeedback] = useState("");
  const [pending, setPending] = useState(false);
  const [uncertain, setUncertain] = useState(false);

  const sameScope = !submission.current || context === submission.current.contextKey;
  const available = Boolean(compose?.recipientUserId && compose?.contextKey && sameScope);

  async function send(event) {
    event.preventDefault();
    if (!available || !draft.trim() || inFlight.current) return;
    const attempt = submission.current ?? {
      contextKey: context,
      body: {
        recipientUserId: compose.recipientUserId,
        workspaceContext: compose.contextKey,
        conversationId: compose.conversationId ?? null,
        requestId: crypto.randomUUID(),
        body: draft.trim(),
      },
    };
    submission.current = attempt;
    inFlight.current = true;
    setPending(true);
    setFeedback("");
    let receipt;
    try {
      receipt = await api("/api/messages/scoped-send", { method: "POST", body: JSON.stringify(attempt.body) });
      if (!receipt?.conversationId || !receipt?.messageId) throw new Error("Missing send receipt");
    } catch (error) {
      const refusal = directRefusals.get(error.status);
      if (refusal) submission.current = null;
      setUncertain(!refusal);
      setFeedback(refusal ?? retryPrompt);
      return;
    } finally {
      inFlight.current = false;
      setPending(false);
    }
    submission.current = null;
    setUncertain(false);
    setDraft("");
    if (activeContext.current !== attempt.contextKey) return;
    setFeedback("Message sent.");
    input.current?.focus();
    try {
      await onSent?.(receipt);
    } catch {
      setFeedback("Message sent. Reopen the conversation to refresh it.");
    }
  }

  return (
    <section className={composerOnly ? "scoped-messages-composer-only" : "scoped-messages-panel"}
      aria-label={composerOnly ? "Message composer" : undefined} aria-labelledby={composerOnly ? undefined : inputId + "-heading"}>
      {!composerOnly && <>
      <header className="scoped-messages-heading">
        <h2 id={inputId + "-heading"}>{name}</h2>
        {scopeName && <p>{scopeName}</p>}
      </header>
      <ol className="scoped-messages-history" aria-label="Message history">
        {messages.map(message => (
          <li key={message.id} className="scoped-messages-entry">
            <strong>{message.senderName}</strong>
            <p>{message.body}</p>
          </li>
        ))}
      </ol>
      {!messages.length && <p className="scoped-messages-empty">No messages yet.</p>}
      </>}
      {available ? (
        <form className="scoped-messages-compose" onSubmit={send} aria-busy={pending}>
          <label htmlFor={inputId}>Message</label>
          <textarea id={inputId} ref={input} value={draft} rows={2} placeholder={"Write to " + name}
            aria-describedby={statusId} readOnly={pending || uncertain}
            onChange={event => { setDraft(event.target.value); setFeedback(""); }} />
          <div className="scoped-messages-actions">
            <p id={statusId} role="status">{feedback}</p>
            <button className="om-btn om-btn--primary" type="submit" disabled={pending || !draft.trim()}>
              {pending ? "Sending…" : uncertain ? "Retry message" : "Send message"}
            </button>
          </div>
        </form>
      ) : (
        <p className="scoped-messages-read-only">
          {sameScope ? "You can read this conversation here." : "Return to the previous conversation to retry your message."}
        </p>
      )}
    </section>
  );
}

export function ScopedMessageStart({ audience, onSent }) {
  const selectId = useId();
  const [recipientId, setRecipientId] = useState("");
  const recipient = audience.recipients.find(person => person.userId === recipientId);
  return (
    <section className="scoped-messages-panel" aria-label="New message">
      <header className="scoped-messages-heading">
        <h2>New message</h2>
        <p>{audience.scopeName}</p>
      </header>
      <div className="scoped-messages-recipient">
        <label htmlFor={selectId}>To</label>
        <select id={selectId} value={recipientId} onChange={event => setRecipientId(event.target.value)}>
          <option value="">Choose a recipient</option>
          {audience.recipients.map(person => <option key={person.userId} value={person.userId}>{person.name}</option>)}
        </select>
      </div>
      {recipient && (
        <ScopedMessagesPanel key={recipient.userId} composerOnly name={recipient.name}
          compose={{ contextKey: audience.contextKey, recipientUserId: recipient.userId }}
          onSent={onSent} />
      )}
    </section>
  );
}
