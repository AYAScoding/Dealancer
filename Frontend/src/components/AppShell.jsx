import { useContext, useEffect, useLayoutEffect, useRef, useState } from "react";
import { Link, Outlet, useLocation } from "react-router-dom";
import {
  Bell,
  Home,
  ChevronRight,
  ChevronDown,
  TrendingUp,
  DollarSign,
  MessageSquare,
  PanelLeftClose,
  PanelLeftOpen,
  BriefcaseBusiness,
  LogOut,
  Menu,
  Moon,
  Search,
  Sun,
  X,
} from "lucide-react";
import { AuthContext } from "../context/AuthContext";
import { Button } from "./ui";
import api from "../services/api";

export default function AppShell() {
  const { user, logout } = useContext(AuthContext);
  const location = useLocation();
  const [collapsed, setCollapsed] = useState(false);
  const [expanded, setExpanded] = useState({});
  const [photo, setPhoto] = useState("");
  useEffect(() => {
    if (!user) return;
    const controller = new AbortController();
    api
      .get("/auth/me/profile/", { signal: controller.signal })
      .then(({ data }) => setPhoto(data.photo || ""))
      .catch(() => {});
    return () => controller.abort();
  }, [user, location.pathname]);
  const [menuPath, setMenuPath] = useState(null);
  const navRef = useRef(null);
  const menuButtonRef = useRef(null);
  const closeButtonRef = useRef(null);
  const open = menuPath === location.pathname;
  useLayoutEffect(() => {
    if (!open) return;
    const nav = navRef.current;
    const trigger = menuButtonRef.current;
    const media = window.matchMedia("(max-width: 760px)");
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    closeButtonRef.current.focus();
    const focusable = () =>
      [...nav.querySelectorAll('a[href], button:not(:disabled), [tabindex="0"]')]
        .filter((element) =>
          element.getClientRects().length && getComputedStyle(element).visibility !== "hidden",
        );
    const handleKey = (event) => {
      if (event.key === "Escape") {
        event.preventDefault();
        setMenuPath(null);
      }
      if (event.key !== "Tab") return;
      const items = focusable();
      const first = items[0];
      const last = items[items.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last?.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first?.focus();
      }
    };
    const keepFocusInside = (event) => {
      if (!nav.contains(event.target)) closeButtonRef.current?.focus();
    };
    const closeOnDesktop = () => {
      if (!media.matches) setMenuPath(null);
    };
    document.addEventListener("keydown", handleKey);
    document.addEventListener("focusin", keepFocusInside);
    media.addEventListener("change", closeOnDesktop);
    return () => {
      document.removeEventListener("keydown", handleKey);
      document.removeEventListener("focusin", keepFocusInside);
      media.removeEventListener("change", closeOnDesktop);
      document.body.style.overflow = overflow;
      // Route changes and breakpoint changes must not leave focus on a hidden control.
      if (trigger?.getClientRects().length) trigger.focus();
      else nav.querySelector('a[href]')?.focus();
    };
  }, [open]);
  const [dark, setDark] = useState(
    () => document.documentElement.dataset.theme === "dark",
  );
  const client = user?.role === "CLIENT";
  const home = client ? "/client/dashboard" : "/freelancer/dashboard";
  const links = [
    { to: "/search", label: "Search", icon: Search },
    { to: home, label: "Home", icon: Home },
    { to: "/notifications", label: "Notifications", icon: Bell },
  ];
  const groups = [
    {
      label: "Opportunities",
      icon: TrendingUp,
      items: client
        ? [
            { to: "/client/jobs/new", label: "Post a job" },
            { to: `${home}?tab=work`, label: "My job posts" },
          ]
        : [
            { to: "/jobs", label: "Find work" },
            { to: `${home}?tab=work`, label: "My proposals" },
          ],
    },
    {
      label: "Contracts",
      icon: BriefcaseBusiness,
      items: [{ to: `${home}?tab=contracts`, label: "My contracts" }],
    },
    {
      label: "Finances",
      icon: DollarSign,
      items: [
        {
          to: "/finances",
          label: client ? "Billing & payments" : "Earnings & payments",
        },
      ],
    },
  ];
  function navLink(to, label, Icon) {
    const active =
      `${location.pathname}${location.search}` === to ||
      (to === "/search" && location.pathname === "/search");
    return (
      <Link
        key={to}
        to={to}
        title={label}
        aria-current={active ? "page" : undefined}
        className={`nav-link ${active ? "active" : ""}`}
        onClick={() => setMenuPath(null)}
      >
        {Icon && <Icon size={21} />}
        <span className="nav-text">{label}</span>
      </Link>
    );
  }
  function toggleTheme() {
    const next = !dark;
    setDark(next);
    document.documentElement.dataset.theme = next ? "dark" : "light";
    try {
      localStorage.setItem("dealancer-theme", next ? "dark" : "light");
    } catch {
      /* Theme still works without storage. */
    }
  }
  return (
    <div className={`workspace ${collapsed ? "nav-collapsed" : ""}`}>
      {open && (
        <button
          className="nav-scrim"
          aria-label="Close navigation"
          tabIndex={-1}
          aria-hidden="true"
          onClick={() => setMenuPath(null)}
        />
      )}
      <aside
        ref={navRef}
        id="workspace-navigation"
        role={open ? "dialog" : undefined}
        aria-modal={open ? true : undefined}
        className={`workspace-nav ${open ? "is-open" : ""}`}
        aria-label="Main navigation"
      >
        <div className="nav-brand">
          <Link to="/" className="wordmark">
            <BriefcaseBusiness size={23} />
            <span className="nav-text">Dealancer</span>
            <span className="brand-dot" />
          </Link>
          <button
            className="desktop-collapse icon-button"
            aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
            title={collapsed ? "Expand sidebar" : "Collapse sidebar"}
            onClick={() => setCollapsed(!collapsed)}
          >
            {collapsed ? (
              <PanelLeftOpen size={20} />
            ) : (
              <PanelLeftClose size={20} />
            )}
          </button>
          <button
            className="mobile-close icon-button"
            ref={closeButtonRef}
            aria-label="Close navigation"
            onClick={() => setMenuPath(null)}
          >
            <X size={20} />
          </button>
        </div>
        <Link
          to="/profile"
          className="nav-profile"
          title="My profile"
          aria-label="My profile"
          onClick={() => setMenuPath(null)}
        >
          <div className="avatar">
            {photo ? (
              <img src={photo} alt="" onError={() => setPhoto("")} />
            ) : (
              <>
                {user?.first_name?.[0]}
                {user?.last_name?.[0]}
              </>
            )}
          </div>
          <div className="nav-text profile-name">
            <strong>
              {user?.first_name} {user?.last_name}
            </strong>
            <span>{client ? "Client account" : "Freelancer account"}</span>
          </div>
          <ChevronRight size={18} className="nav-text" />
        </Link>
        <nav aria-label="Workspace">
          {links.map(({ to, label, icon }) => navLink(to, label, icon))}
          <div className="nav-work-groups">
            {groups.map(({ label, icon: Icon, items }) => (
              <div key={label}>
                <button
                  className={`nav-link nav-group ${items.some((item) => item.to === `${location.pathname}${location.search}`) ? "active" : ""}`}
                  title={label}
                  aria-label={label}
                  aria-expanded={Boolean(expanded[label]) && !collapsed}
                  aria-controls={`nav-${label}`}
                  onClick={() => {
                    setCollapsed(false);
                    setExpanded({ ...expanded, [label]: !expanded[label] });
                  }}
                >
                  <Icon size={21} />
                  <span className="nav-text">{label}</span>
                  {expanded[label] ? (
                    <ChevronDown size={17} className="nav-text" />
                  ) : (
                    <ChevronRight size={17} className="nav-text" />
                  )}
                </button>
                {expanded[label] && (
                  <div id={`nav-${label}`} className="nav-submenu">
                    {items.map(({ to, label }) => navLink(to, label))}
                  </div>
                )}
              </div>
            ))}
            {navLink("/messages", "Messages", MessageSquare)}
          </div>
        </nav>
        <div className="nav-footer">
          <button
            className="nav-link"
            onClick={logout}
            title="Sign out"
            aria-label="Sign out"
          >
            <LogOut size={18} />
            <span className="nav-text">Sign out</span>
          </button>
        </div>
      </aside>
      <div className="workspace-main" inert={open}>
        <header className="workspace-topbar">
          <div className="topbar-leading">
            <button
              className="mobile-menu icon-button"
              ref={menuButtonRef}
              onClick={() => setMenuPath(location.pathname)}
              aria-label="Open navigation"
              aria-expanded={open}
              aria-controls="workspace-navigation"
            >
              <Menu size={21} />
            </button>
            <span>Workspace</span>
            <span className="breadcrumb-slash">/</span>
            <strong>
              {links.find((item) => item.to === location.pathname)?.label ||
                (location.pathname === "/profile"
                  ? "My profile"
                  : location.pathname === "/finances"
                    ? "Finances"
                    : location.pathname === "/messages"
                      ? "Messages"
                      : "Workspace")}
            </strong>
          </div>
          <div className="topbar-actions">
            <span className="workspace-status">
              <span className="status-dot" />
              Ready for what's next
            </span>
            <Button
              variant="ghost"
              onClick={toggleTheme}
              aria-label={dark ? "Switch to light mode" : "Switch to dark mode"}
              title={dark ? "Light mode" : "Dark mode"}
            >
              {dark ? <Sun size={18} /> : <Moon size={18} />}
            </Button>
          </div>
        </header>
        <div className="workspace-body" key={location.pathname}>
          <Outlet />
        </div>
      </div>
    </div>
  );
}
