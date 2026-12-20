import { Link, Navigate, useSearchParams } from "react-router-dom";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { NotificationFeed } from "../components/Notifications";
import { PageHeader, Tabs } from "../components/ui";

const filters = [{ value: "all", label: "All" }, { value: "unread", label: "Unread" }];

function historyPath(unreadOnly, page = 1) {
  const query = new URLSearchParams();
  if (unreadOnly) query.set("unread", "true");
  if (page > 1) query.set("page", String(page));
  return `/notifications${query.size ? `?${query}` : ""}`;
}

export default function NotificationHistory() {
  const [params, setParams] = useSearchParams();
  const unreadOnly = params.get("unread") === "true";
  const requested = Number(params.get("page"));
  const page = Number.isSafeInteger(requested) && requested > 0 ? requested : 1;

  function pagination(data) {
    if (!data) return <Navigate replace to={historyPath(unreadOnly)} />;
    if (!data.previous && !data.next) return null;
    return <nav className="notification-pagination" aria-label="Notification pages">
      {data.previous && <Link className="button button-secondary" to={historyPath(unreadOnly, page - 1)}>
        <ChevronLeft size={16} aria-hidden="true" /> Previous
      </Link>}
      <span aria-current="page">Page {page}</span>
      {data.next && <Link className="button button-secondary" to={historyPath(unreadOnly, page + 1)}>
        Next <ChevronRight size={16} aria-hidden="true" />
      </Link>}
    </nav>;
  }

  return <main className="notification-history">
    <PageHeader title="Notifications" />
    <div className="notification-filters">
      <Tabs tabs={filters} value={unreadOnly ? "unread" : "all"}
        onChange={value => setParams(value === "unread" ? { unread: "true" } : {})} />
    </div>
    <NotificationFeed key={`${page}:${unreadOnly}`} page={page} unreadOnly={unreadOnly}
      renderPagination={pagination} />
  </main>;
}
