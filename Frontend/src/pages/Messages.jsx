import { useCallback, useContext, useEffect, useLayoutEffect, useRef, useState } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { ArrowLeft, ArrowUpRight, LockKeyhole, MessageCircle, Search, Send, X } from "lucide-react";
import { AuthContext } from "../context/AuthContext";
import { MessagingContext } from "../context/MessagingContext";
import { Alert, Button, LoadingState } from "../components/ui";
import api from "../services/api";
import { apiError } from "../services/collections";
import { bidThreadPath, canPoll, isUuid, loadStartContext, messagePath, pageParams, threadPath } from "../services/messaging";
import usePolling from "../services/usePolling";
import "./messages.css";

const MAX_MESSAGE = 5000;
const EMPTY_DRAFT = { body: "", key: null };
const dateFormat = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric" });
const timeFormat = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" });
const dayKey = value => new Date(value).toDateString();
const timeLabel = (value, today) => dayKey(value) === today ? timeFormat.format(new Date(value)) : dateFormat.format(new Date(value));
const nearBottom = element => element && element.scrollHeight - element.scrollTop - element.clientHeight < 40;

function Avatar({ name, photo, small }) {
  const [failed, setFailed] = useState("");
  const initials = name?.trim().split(/\s+/).filter(Boolean).slice(0, 2).map(word => [...word][0]).join("").toUpperCase();
  return <span className={`avatar msg-avatar${small ? " msg-avatar-small" : ""}`} aria-hidden="true">
    {photo && photo !== failed ? <img alt="" src={photo} onError={() => setFailed(photo)}/> : initials || "?"}
  </span>;
}

function SearchBox({ value, onChange, label, placeholder }) {
  return <div className="msg-search" role="search" aria-label={label}>
    <Search size={18} aria-hidden="true"/>
    <input type="search" aria-label={label} placeholder={placeholder} value={value} maxLength={100}
      onChange={event => onChange(event.target.value)}/>
  </div>;
}

function useSearchValue(text) {
  const [value, setValue] = useState("");
  useEffect(() => {
    const timer = setTimeout(() => setValue(text.trim()), 250);
    return () => clearTimeout(timer);
  }, [text]);
  return value;
}

function Inbox({ selected, version, unread }) {
  const [today] = useState(() => dayKey(Date.now()));
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(1);
  const [result, setResult] = useState(null);
  const [error, setError] = useState("");
  const term = useSearchValue(query);
  const key = JSON.stringify([term, page]);
  const current = result?.key === key ? result.data : null;
  const load = useCallback(async signal => {
    if (term.length === 1) return;
    try {
      const { data } = await api.get("/conversations/", { params: { page, q: term || undefined }, signal });
      if (!signal.aborted) {
        setResult({ key, data });
        setError("");
      }
    } catch (error) {
      if (!signal.aborted && error.response?.status === 404 && page > 1) { setPage(1); return; }
      if (!signal.aborted) setError("Could not refresh conversations.");
      throw error;
    }
  }, [key, page, term]);
  const wake = usePolling(load, 15000);
  useEffect(() => { if (version || unread) wake(); }, [version, unread, wake]);
  const waitingForQuery = query.trim() !== term;

  return <aside className="msg-inbox msg-panel" aria-label="Conversations">
    <div className="msg-inbox-top">
      <h2>Conversations</h2>
      <SearchBox value={query} onChange={value => { setQuery(value); setPage(1); setError(""); }}
        label="Search conversations" placeholder="Search people, projects, or messages"/>
    </div>
    <div className="msg-inbox-list">
      {error && <Alert>{error} <button type="button" onClick={wake}>Retry</button></Alert>}
      {query.trim().length === 1 ? <p className="msg-note">Enter at least two characters to search.</p>
        : waitingForQuery || (!current && !error) ? <LoadingState label="Loading conversations"/>
        : current && (!current.results.length ? <p className="msg-note">{term ? "No matching conversations." : "No conversations yet. Open a proposal or contract to find its messages."}</p>
          : current.results.map(item => {
            const name = item.counterpart.display_name || "Project participant";
            return <Link key={item.id} to={`/messages/${item.id}`} className="msg-inbox-row"
              aria-current={selected === item.id ? "page" : undefined}>
              <Avatar name={name} photo={item.counterpart.photo_url}/>
              <span className="msg-row-copy"><strong>{name}</strong><span>{item.job_title}</span>
                <small>{item.last_message?.body}</small></span>
              <span className="msg-row-meta"><time dateTime={item.last_message_at}>{timeLabel(item.last_message_at, today)}</time>
                {item.unread_count > 0 && <span className="msg-count" aria-label={`${item.unread_count} unread`}>{item.unread_count}</span>}
              </span>
            </Link>;
          }))}
    </div>
    {!waitingForQuery && (current?.previous || current?.next) && <div className="msg-buttons">
      <Button variant="secondary" disabled={!current.previous} onClick={() => setPage(page - 1)}>Previous</Button>
      <Button variant="secondary" disabled={!current.next} onClick={() => setPage(page + 1)}>Next</Button>
    </div>}
  </aside>;
}

function MessageRows({ messages, contact, user, photo }) {
  const [today] = useState(() => dayKey(Date.now()));
  return <ol className="msg-history">
    {messages.map((message, index) => {
      const own = message.sender_id === user.id;
      const date = dayKey(message.created_at);
      const who = own ? "You" : contact.display_name || "Project participant";
      return <li key={message.id}>
        {(!index || dayKey(messages[index - 1].created_at) !== date) && <div className="msg-date">{date === today ? "Today" : dateFormat.format(new Date(message.created_at))}</div>}
        <div className={`msg-event${own ? " msg-own" : ""}`}>
          <Avatar small name={own ? `${user.first_name} ${user.last_name}` : who} photo={own ? photo : contact.photo_url}/>
          <div className="msg-message">
            <span className="msg-sr">{who}</span>
            <p>{message.body}</p>
            <time dateTime={message.created_at}>{timeFormat.format(new Date(message.created_at))}</time>
          </div>
        </div>
      </li>;
    })}
  </ol>;
}

function MessageSearch({ id, user, photo, contact, close }) {
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(null);
  const [params, setParams] = useState(null);
  const [error, setError] = useState("");
  const [attempt, retry] = useState(0);
  const term = useSearchValue(query);
  const continuation = params?.q === term ? params : null;
  const key = JSON.stringify([term, continuation, attempt]);
  useEffect(() => {
    if (term.length < 2) return;
    const controller = new AbortController();
    api.get(messagePath(id), { params: continuation ?? { q: term }, signal: controller.signal })
      .then(({ data }) => { if (!controller.signal.aborted) setPage({ key, data }); })
      .catch(() => { if (!controller.signal.aborted) setError(key); });
    return () => controller.abort();
  }, [id, term, continuation, key]);
  const current = query.trim() === term && page?.key === key ? page.data : null;
  return <div className="msg-search-panel">
    <div className="msg-search-bar">
      <SearchBox label="Search this conversation" placeholder="Search this conversation" value={query} onChange={setQuery}/>
      <Button variant="secondary" icon={X} onClick={close}>Close search</Button>
    </div>
    <div className="msg-stream">
      {query.trim().length < 2 ? <p className="msg-note">Enter at least two characters to search this conversation.</p>
        : error === key ? <Alert>Could not search messages. <button onClick={() => retry(n => n + 1)}>Retry</button></Alert>
        : !current ? <LoadingState label="Searching messages"/>
        : !current.results.length ? <p className="msg-note">No matching messages.</p>
        : <>
          <MessageRows messages={current.results} user={user} photo={photo} contact={contact}/>
          <div className="msg-buttons">
            {continuation && <Button variant="secondary" onClick={() => setParams(null)}>Latest results</Button>}
            {current.next && <Button variant="secondary" onClick={() => setParams(pageParams(current.next))}>Older results</Button>}
          </div>
        </>}
    </div>
  </div>;
}

function Thread({ id, bidId, contractId, user, drafts, updateDraft, openConversation, onChange }) {
  const { photo } = useContext(MessagingContext);
  const [detail, setDetail] = useState(null);
  const [messages, setMessages] = useState([]);
  const [older, setOlder] = useState(null);
  const [search, setSearch] = useState(false);
  const [pinned, setPinned] = useState(true);
  const [error, setError] = useState("");
  const [actionError, setActionError] = useState("");
  const [sending, setSending] = useState(false);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [readAttempt, setReadAttempt] = useState(0);
  const [startAttempt, setStartAttempt] = useState(0);
  const cursor = useRef(null);
  const acknowledged = useRef(null);
  const lifetime = useRef(null);
  const panel = useRef(null);
  const stream = useRef(null);
  const scrollUpdate = useRef(null);
  const sendPending = useRef(false);
  const draftId = id || bidId;
  const draft = drafts[draftId] ?? EMPTY_DRAFT;
  const size = [...draft.body].length;
  const canSend = detail?.can_send;

  useEffect(() => {
    const controller = new AbortController();
    lifetime.current = controller;
    panel.current?.focus({ preventScroll: true });
    return () => controller.abort();
  }, []);

  useEffect(() => {
    if (id) return;
    const controller = new AbortController();
    const { signal } = controller;
    async function resolve() {
      try {
        const { data } = await api.get(bidThreadPath(bidId), { signal });
        if (!signal.aborted) openConversation(data.id, bidId);
      } catch (error) {
        if (signal.aborted) return;
        if (error.response?.status !== 404) throw error;
        const context = await loadStartContext(bidId, contractId, user, signal);
        if (!signal.aborted) setDetail(context);
      }
    }
    resolve().catch(() => { if (!signal.aborted) setError("Could not open messaging for this proposal."); });
    return () => controller.abort();
  }, [id, bidId, contractId, user, openConversation, startAttempt]);

  const load = useCallback(async signal => {
    try {
      const { data } = await api.get(threadPath(id), { signal });
      if (signal.aborted) return;
      setDetail(data);
      const initial = cursor.current === null;
      let params = initial ? undefined : { after: cursor.current };
      do {
        const { data: batch } = await api.get(messagePath(id), { signal, params });
        if (signal.aborted) return;
        if (!params) setOlder(batch.next);
        if (batch.results.length) {
          if (!scrollUpdate.current && (!params || nearBottom(stream.current))) scrollUpdate.current = { end: true };
          setMessages(current => {
            const seen = new Set(current.map(message => message.id));
            return [...current, ...batch.results.filter(message => !seen.has(message.id))];
          });
          cursor.current = batch.results.at(-1).id;
          for (const message of batch.results) {
            if (message.client_message_id) updateDraft(id, current => current.key === message.client_message_id ? EMPTY_DRAFT : current);
          }
        }
        params = params && batch.next && canPoll() ? pageParams(batch.next) : null;
      } while (params);
      setError("");
      setReadAttempt(value => value + 1);
    } catch (error) {
      if (!signal.aborted) {
        if ([403, 404].includes(error.response?.status)) {
          setDetail(null);
          setMessages([]);
          setError("This conversation is unavailable.");
        } else setError("Could not refresh this conversation.");
      }
      throw error;
    }
  }, [id, updateDraft]);
  const refreshThread = usePolling(load, 5000, Boolean(id));

  useLayoutEffect(() => {
    const element = stream.current;
    const pending = scrollUpdate.current;
    if (!element) return;
    if (pending?.end) element.scrollTop = element.scrollHeight;
    if (pending?.height != null) element.scrollTop += element.scrollHeight - pending.height;
    scrollUpdate.current = null;
  }, [messages, search]);

  const last = messages.at(-1)?.id;
  useEffect(() => {
    if (!id || !last || search || !pinned || !canPoll() || !document.hasFocus()
        || !nearBottom(stream.current) || acknowledged.current === last) return;
    const controller = new AbortController();
    api.post(`${threadPath(id)}read/`, { through_message_id: last }, { signal: controller.signal })
      .then(() => {
        if (controller.signal.aborted) return;
        acknowledged.current = last;
        onChange();
      }).catch(() => {});
    return () => controller.abort();
  }, [id, last, search, pinned, onChange, readAttempt]);

  async function loadOlder() {
    if (!older || loadingOlder) return;
    setLoadingOlder(true);
    setActionError("");
    const { signal } = lifetime.current;
    try {
      const { data } = await api.get(messagePath(id), { params: pageParams(older), signal });
      if (signal.aborted) return;
      scrollUpdate.current = { height: stream.current?.scrollHeight };
      setMessages(current => {
        const seen = new Set(current.map(message => message.id));
        return [...data.results.filter(message => !seen.has(message.id)), ...current];
      });
      setOlder(data.next);
    } catch {
      if (!signal.aborted) setActionError("Could not load older messages. Try again.");
    } finally {
      if (!signal.aborted) setLoadingOlder(false);
    }
  }

  async function send(event) {
    event.preventDefault();
    if (sendPending.current || !canSend || !draft.body.trim() || size > MAX_MESSAGE) return;
    const key = draft.key || crypto.randomUUID();
    updateDraft(draftId, () => ({ body: draft.body, key }));
    setActionError("");
    sendPending.current = true;
    setSending(true);
    const { signal } = lifetime.current;
    try {
      const { data } = await api.post(id ? messagePath(id) : bidThreadPath(bidId),
        { body: draft.body, client_message_id: key }, { signal, timeout: 12000 });
      if (signal.aborted) return;
      updateDraft(draftId, current => current.key === key ? EMPTY_DRAFT : current);
      if (id) {
        scrollUpdate.current = { end: true };
        setPinned(true);
        refreshThread();
      } else openConversation(data.conversation.id, bidId);
      onChange();
    } catch (error) {
      if (signal.aborted) return;
      if (!id && error.response?.status === 409 && isUuid(error.response.data?.conversation_id)) {
        openConversation(error.response.data.conversation_id, bidId);
      } else {
        setActionError(apiError(error, "Could not send. Your draft is saved here. Try sending it again."));
        if (id) refreshThread();
        else if (error.response?.status === 409) setStartAttempt(n => n + 1);
      }
    } finally {
      sendPending.current = false;
      if (!signal.aborted) setSending(false);
    }
  }

  const name = detail?.counterpart.display_name || "Project participant";
  function closeSearch() {
    scrollUpdate.current = { end: true };
    setPinned(true);
    setSearch(false);
  }
  return <section className="msg-thread msg-panel" aria-label="Conversation" ref={panel} tabIndex={-1}>
    <Link to="/messages" className="msg-back"><ArrowLeft size={17} aria-hidden="true"/> Conversations</Link>
    {!detail ? (error ? <Alert>{error} <button onClick={id ? refreshThread : () => setStartAttempt(n => n + 1)}>Retry</button></Alert>
      : <LoadingState label="Opening conversation"/>) : <>
      <header className="msg-thread-header">
        <Avatar name={name} photo={detail.counterpart.photo_url}/>
        <div><h2>{name}</h2><p>{detail.job_title}</p></div>
        <div className="msg-thread-actions">
          <Link className="button button-secondary" to={detail.contract_id ? `/contracts/${detail.contract_id}` : `/proposals/${detail.bid_id}`}>
            <ArrowUpRight size={17} aria-hidden="true"/>{detail.contract_id ? "View contract" : "View proposal"}
          </Link>
          {id && !search && <Button variant="secondary" icon={Search} aria-label="Search messages in this conversation" onClick={() => setSearch(true)}/>}
        </div>
      </header>
      {error && <Alert>{error} <button onClick={refreshThread}>Retry</button></Alert>}
      {search ? <MessageSearch id={id} user={user} photo={photo} contact={detail.counterpart} close={closeSearch}/>
        : <div className="msg-stream" ref={stream} onScroll={event => setPinned(nearBottom(event.currentTarget))}
            tabIndex={0} role="region" aria-label="Message history">
          {older && <Button className="msg-older" variant="secondary" disabled={loadingOlder} onClick={loadOlder}>
            {loadingOlder ? "Loading older messages…" : "Load older messages"}
          </Button>}
          {messages.length ? <MessageRows messages={messages} user={user} photo={photo} contact={detail.counterpart}/>
            : id ? (!error && <LoadingState label="Loading message history"/>)
            : <p className="msg-note">{canSend ? "Send the first message to start this conversation." : "There is no conversation to view for this proposal."}</p>}
        </div>}
      {actionError && <Alert>{actionError}</Alert>}
      {!search && (canSend || draft.body ? <form className="msg-composer" onSubmit={send}>
        <textarea aria-label="Message" aria-describedby="message-count" placeholder="Type a message…" value={draft.body}
          readOnly={!canSend || sending} rows={2}
          onChange={event => {
            const value = event.target.value;
            updateDraft(draftId, current => value === current.body ? current : { body: value, key: null });
          }}/>
        {!canSend && <p className="msg-note">This conversation is read-only. You can copy your draft.</p>}
        <div className="msg-composer-bottom">
          <span id="message-count" className={size > MAX_MESSAGE ? "msg-limit" : ""}>{size.toLocaleString()} / 5,000 characters</span>
          <Button type="submit" icon={Send} disabled={!canSend || sending || !draft.body.trim() || size > MAX_MESSAGE}>
            {sending ? "Sending…" : "Send"}
          </Button>
        </div>
      </form> : <p className="msg-locked"><LockKeyhole size={15} aria-hidden="true"/>{id ? "This conversation is read-only." : "Messaging cannot be started from this proposal."}</p>)}
    </>}
  </section>;
}

function Workspace({ user }) {
  const { id } = useParams();
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const bidId = params.get("proposal");
  const contractId = params.get("contract");
  const { unread, refreshUnread } = useContext(MessagingContext);
  const [drafts, setDrafts] = useState({});
  const [version, setVersion] = useState(0);
  const updateDraft = useCallback((key, update) => {
    setDrafts(current => {
      const previous = current[key] ?? EMPTY_DRAFT;
      const next = update(previous);
      return previous === next ? current : { ...current, [key]: next };
    });
  }, []);
  const openConversation = useCallback((conversationId, proposalId) => {
    setDrafts(current => current[proposalId]?.body
      ? { ...current, [conversationId]: current[proposalId], [proposalId]: EMPTY_DRAFT } : current);
    navigate(`/messages/${conversationId}`, { replace: true });
  }, [navigate]);
  const onChange = useCallback(() => {
    refreshUnread();
    setVersion(value => value + 1);
  }, [refreshUnread]);
  const active = Boolean(id || bidId);
  const heading = useRef(null);
  const previouslyActive = useRef(active);
  useEffect(() => {
    if (previouslyActive.current && !active) heading.current?.focus({ preventScroll: true });
    previouslyActive.current = active;
  }, [active]);
  return <main className={`messages-page${active ? " msg-active" : ""}`}>
    <header className="msg-heading"><div><h1 ref={heading} tabIndex={-1}>Messages</h1>
      {unread > 0 && <span className="msg-count" aria-label={`${unread} unread messages`}>{unread}</span>}</div>
      <p>Keep in touch about proposals and contracts.</p>
    </header>
    <div className="msg-layout">
      <Inbox selected={id} version={version} unread={unread}/>
      {active ? (isUuid(id || bidId)
        ? <Thread key={id || bidId} id={id} bidId={bidId} user={user} contractId={contractId} drafts={drafts}
            updateDraft={updateDraft} openConversation={openConversation} onChange={onChange}/>
        : <section className="msg-panel msg-thread"><Link className="msg-back" to="/messages">Back to conversations</Link><Alert>Invalid conversation link.</Alert></section>)
        : <section className="msg-panel msg-thread msg-placeholder"><MessageCircle size={28} aria-hidden="true"/>
            <h2>Open a conversation</h2><p>Select a conversation to read or send messages.</p>
          </section>}
    </div>
  </main>;
}

export default function Messages() {
  const { user } = useContext(AuthContext);
  return <Workspace key={user.id} user={user}/>;
}
