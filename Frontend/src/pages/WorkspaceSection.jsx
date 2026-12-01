import { useContext } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { AuthContext } from "../context/AuthContext";
import { Badge, EmptyState, PageHeader, Tabs } from "../components/ui";
import JobMarketplace from "./JobMarketplace";

const sections = {
  notifications: [
    "Notifications",
    "Job alerts are coming soon",
    "Personalized alerts for relevant job postings are not available yet.",
  ],
  finances: [
    "Finances",
    "Payments are not available yet",
    "Billing, payouts, and transaction history will appear here when payments are introduced.",
  ],
  messages: [
    "Messages",
    "Messaging is coming soon",
    "Direct conversations with clients and freelancers are not available yet.",
  ],
};

export default function WorkspaceSection({ section }) {
  const { user } = useContext(AuthContext);
  const [params, setParams] = useSearchParams();
  const home =
    user?.role === "CLIENT" ? "/client/dashboard" : "/freelancer/dashboard";
  if (section === "search") {
    const mode =
      params.get("view") || (user?.role === "CLIENT" ? "talent" : "jobs");
    return (
      <>
        <Tabs
          value={mode}
          onChange={(view) => setParams({ view })}
          tabs={[
            { value: "jobs", label: "Jobs" },
            { value: "talent", label: "Talent" },
          ]}
        />
        {mode === "jobs" ? (
          <JobMarketplace />
        ) : (
          <>
            <PageHeader
              title="Find talent"
              description="Discover independent professionals for your next project."
            />
            <Badge>Coming soon</Badge>
            <EmptyState
              title="Talent search is on the way"
              description="Freelancer discovery is not connected yet. Post a job to receive proposals today."
            >
              <Link
                className="button button-secondary"
                to={user?.role === "CLIENT" ? "/client/jobs/new" : "/profile"}
              >
                {user?.role === "CLIENT" ? "Post a job" : "My profile"}
              </Link>
            </EmptyState>
          </>
        )}
      </>
    );
  }
  const [title, heading, description] = sections[section];
  return (
    <>
      <PageHeader title={title} />
      <Badge>Coming soon</Badge>
      <EmptyState title={heading} description={description}>
        <Link
          className="button button-secondary"
          to={section === "notifications" ? "/search?view=jobs" : home}
        >
          {section === "notifications" ? "Browse jobs" : "Back to home"}
        </Link>
      </EmptyState>
    </>
  );
}
