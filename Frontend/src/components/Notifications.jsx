import { useCallback, useContext, useEffect, useId, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { Bell, Check, ChevronRight, CircleX, FileText, Handshake, Layers, Scale, X } from "lucide-react";
import { NotificationContext } from "../context/NotificationContext";
import api from "../services/api";
import { notificationDestination, notificationPath } from "../services/notifications";
import usePolling from "../services/usePolling";
import { Alert, Badge, Button, LoadingState } from "./ui";
import "./notifications.css";

const relativeTime = new Intl.RelativeTimeFormat(undefined, { numeric: "auto", style: "short" });
const fullTime = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });

function notificationTime(timestamp, now) {
  const date = new Date(timestamp);
  if (Number.isNaN(date.getTime())) return { label: "", title: "" };
  const minutes = Math.max(0, Math.floor((now - date.getTime()) / 60000));
  const title = fullTime.format(date);
  const label = minutes < 1 ? "Just now" : minutes < 60 ? relativeTime.format(-minutes, "minute")
    : minutes < 1440 ? relativeTime.format(-Math.floor(minutes / 60), "hour") : title;
  return { label, title };
}

function NotificationEventIcon({ type, compact }) {
  const size = compact ? 18 : 21;
  if (type?.startsWith("DISPUTE_")) return <Scale size={size} aria-hidden="true" />;
  if (type?.startsWith("CANCELLATION_") || type === "CONTRACT_CANCELLED") return <CircleX size={size} aria-hidden="true" />;
  if (type?.startsWith("MILESTONE_")) return <Layers size={size} aria-hidden="true" />;
  if (type?.startsWith("NEGOTIATION_") || type?.startsWith("COUNTEROFFER_") || type === "HIRED") {
    return <Handshake size={size} aria-hidden="true" />;
  }
  return <FileText size={size} aria-hidden="true" />;
}

// Mounted once per authorized account so unread state and pending requests end at sign-out.
export function NotificationProvider({ children }) {
  const [unread, setUnread] = useState(null);
  const [revision, setRevision] = useState(0);
  const generation = useRef(0);
  const writes = useRef(new Map());
  const lifetime = useRef(null);
  useEffect(() => {
    const controller = new AbortController();
    lifetime.current = controller;
    return () => controller.abort();
  }, []);

  const fetchUnread = useCallback(async signal => {
    const started = generation.current;
    const { data } = await api.get(`${notificationPath}unread/`, { signal, timeout: 10000 });
    if (!signal.aborted && started === generation.current) setUnread(data.unread_count);
  }, []);
  const refreshUnread = usePolling(fetchUnread, 15000);

  function markRead(id) {
    if (writes.current.has(id)) return writes.current.get(id);
    const { signal } = lifetime.current;
    const request = api.post(`${notificationPath}${id}/read/`, undefined, { signal, timeout: 10000 })
      .then(({ data }) => {
        if (!signal.aborted) {
          generation.current += 1;
          setRevision(n => n + 1);
          refreshUnread();
        }
        return data;
      })
      .finally(() => writes.current.delete(id));
    writes.current.set(id, request);
    return request;
  }

  return <NotificationContext.Provider value={{ unread, revision, markRead, refreshUnread }}>
    {children}
  </NotificationContext.Provider>;
}

function NotificationRow({ item, close, compact }) {
  const { markRead } = useContext(NotificationContext);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState(false);
  const [confirmed, setConfirmed] = useState(false);
  const [now] = useState(() => Date.now());
  const unread = !item.read_at && !confirmed;
  const destination = notificationDestination(item.target);
  const time = notificationTime(item.created_at, now);

  async function mark() {
    if (!unread || pending) return;
    setPending(true);
    setError(false);
    try {
      await markRead(item.id);
      setConfirmed(true);
    } catch {
      setError(true);
    } finally {
      setPending(false);
    }
  }

  const content = <>
    <span className="notification-event-icon"><NotificationEventIcon type={item.event_type} compact={compact} /></span>
    <div className="notification-row-copy">
      <h3>{item.title}</h3>
      <p>{item.summary}</p>
      {!destination && <span className="notification-unavailable">Workspace link unavailable</span>}
    </div>
    <span className="notification-row-meta">
      <time dateTime={item.created_at} title={time.title}>{time.label}</time>
      {unread && <span className="notification-unread-dot" aria-hidden="true" />}
      <span className="sr-only">{unread ? "Unread" : "Read"}</span>
      {!compact && destination && <ChevronRight size={18} aria-hidden="true" className="notification-row-arrow" />}
    </span>
  </>;
  return <li className="notification-row" data-unread={unread}>
    {destination ? <Link className="notification-row-content" to={destination} onClick={event => {
      if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      void mark();
      close?.();
    }}>{content}</Link> : <div className="notification-row-content">{content}</div>}
    {unread && <Button variant="ghost" className="notification-mark" icon={Check} disabled={pending}
      aria-label={`Mark ${item.title} as read`} title="Mark as read" onClick={mark} />}
    {error && <div className="notification-row-error" role="alert">Could not mark as read. Try again.</div>}
  </li>;
}

export function NotificationFeed({ page = 1, unreadOnly = false, compact = false, close, renderPagination }) {
  const { revision } = useContext(NotificationContext);
  const [result, setResult] = useState(null);
  const [error, setError] = useState(null);
  const key = `${page}:${unreadOnly}`;
  const data = result?.key === key ? result.data : null;
  const problem = error?.key === key ? error : null;
  const load = useCallback(async signal => {
    try {
      const { data } = await api.get(notificationPath, {
        params: { page, unread: unreadOnly ? true : undefined }, signal, timeout: 10000,
      });
      if (!signal.aborted) {
        setResult({ key, revision, data });
        setError(null);
      }
    } catch (error) {
      if (!signal.aborted) setError({ key, status: error.response?.status });
      throw error;
    }
  }, [page, unreadOnly, key, revision]);
  const retry = usePolling(load, 30000);
  if (problem?.status === 404 && page > 1) return renderPagination?.(null);
  const rows = data?.results?.slice(0, compact ? 5 : undefined);
  return <>
    {problem && <Alert>Could not load notifications. <button type="button" onClick={retry}>Retry</button></Alert>}
    {!data && !problem && <LoadingState label="Loading notifications" />}
    {rows && (rows.length ? <ul className="notification-list">
      {rows.map(item => <NotificationRow key={item.id} item={item} close={close} compact={compact} />)}
    </ul> : <div className="notification-empty" role="status">
      <Bell size={24} aria-hidden="true" />
      <strong>{unreadOnly ? "You’re all caught up" : "No notifications yet"}</strong>
      <p>{unreadOnly ? "There are no unread notifications." : "Updates about proposals and contracts will appear here."}</p>
    </div>)}
    {data && renderPagination?.(data)}
  </>;
}

export function NotificationBell() {
  const { unread, refreshUnread } = useContext(NotificationContext);
  const [open, setOpen] = useState(false);
  const root = useRef(null);
  const trigger = useRef(null);
  const title = useRef(null);
  const panelId = useId();
  const close = () => setOpen(false);

  useEffect(() => {
    if (!open) return;
    title.current?.focus({ preventScroll: true });
    const outside = event => { if (!root.current?.contains(event.target)) setOpen(false); };
    const escape = event => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      setOpen(false);
      trigger.current?.focus();
    };
    document.addEventListener("pointerdown", outside);
    document.addEventListener("focusin", outside);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("focusin", outside);
      document.removeEventListener("keydown", escape);
    };
  }, [open]);

  return <div ref={root} className="notification-anchor">
    <button ref={trigger} type="button" className="notification-bell theme-cycle"
      aria-label={unread > 0 ? `Notifications (${unread} unread)` : "Notifications"}
      aria-expanded={open} aria-controls={open ? panelId : undefined} onClick={() => {
        if (!open) refreshUnread();
        setOpen(!open);
      }}>
      <Bell size={20} aria-hidden="true" />
      {unread > 0 && <span className="notification-count" aria-hidden="true">{unread > 99 ? "99+" : unread}</span>}
    </button>
    {open && <section id={panelId} className="notification-popover" aria-labelledby={`${panelId}-title`}>
      <header className="notification-popover-heading">
        <h2 ref={title} tabIndex={-1} id={`${panelId}-title`}>Notifications</h2>
        {unread > 0 && <Badge tone="success">{unread} unread</Badge>}
        <Button variant="ghost" icon={X} className="notification-close" aria-label="Close notifications" onClick={() => {
          close();
          trigger.current?.focus();
        }} />
      </header>
      <div className="notification-recent"><NotificationFeed compact close={close} /></div>
      <footer><Link to="/notifications" onClick={close}>View all notifications</Link></footer>
    </section>}
  </div>;
}
