import { useContext, useEffect, useLayoutEffect, useRef, useState } from "react";
import { Link, useLocation } from "react-router-dom";
import {
  Layers, FileText, UserRound, Settings,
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
  Search,
  X,
} from "lucide-react";
import { AuthContext } from "../context/AuthContext";
import Brand from "./Brand";
import RouteContent from "./RouteContent";
import ThemeSelector from "./ThemeSelector";
import { Disclosure } from "./ui";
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
  const client = user?.role === "CLIENT";
  const home = client ? "/client/dashboard" : "/freelancer/dashboard";
  const links = client ? [
    { to: home, label: "Overview", icon: Home },
    { to: home + "?tab=work", label: "My jobs", icon: BriefcaseBusiness },
    { to: home + "?tab=proposals", label: "Proposals", icon: Layers },
    { to: home + "?tab=contracts", label: "Contracts", icon: FileText },
    { to: "/profile", label: "Profile", icon: UserRound },
    { to: "/client/settings", label: "Settings", icon: Settings },
  ] : [
    { to: home, label: "Home", icon: Home },
    { to: "/search", label: "Search", icon: Search },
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
  const currentPath = `${location.pathname}${location.search}`;
  const activeSection = [...links, ...(client ? [] : groups.flatMap((group) => group.items))].find(
    ({ to }) => to === currentPath || (to === location.pathname && to !== home),
  );
  const pageName = activeSection?.label || (
    location.pathname.startsWith("/jobs/") ? "Job details" :
    location.pathname === "/profile" ? "My profile" :
    location.pathname === "/messages" ? "Messages" : "Home"
  );
  function navLink(to, label, Icon) {
    const active = activeSection?.to === to ||
      (to === "/messages" && location.pathname === to);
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
  return (
    <div className={`workspace ${client ? "client-shell" : ""} ${collapsed ? "nav-collapsed" : ""}`}>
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
          <Brand />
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
          className={`nav-profile ${location.pathname === "/profile" ? "active" : ""}`}
          aria-current={location.pathname === "/profile" ? "page" : undefined}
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
          {!client && <div className="nav-work-groups">
            {groups.map(({ label, icon: Icon, items }) => {
              const active = items.some((item) => item === activeSection) ||
                (label === "Opportunities" && location.pathname.startsWith("/jobs/"));
              const isExpanded = expanded[label] ?? active;
              return (
                <div key={label}>
                  <button
                    className={`nav-link nav-group ${active ? "active" : ""}`}
                    title={label}
                    aria-label={label}
                    aria-expanded={isExpanded && !collapsed}
                    aria-controls={`nav-${label}`}
                    onClick={() => {
                      setCollapsed(false);
                      setExpanded((previous) => ({
                        ...previous,
                        [label]: collapsed || !isExpanded,
                      }));
                    }}
                  >
                    <Icon size={21} />
                    <span className="nav-text">{label}</span>
                    {isExpanded ? (
                      <ChevronDown size={17} className="nav-text" />
                    ) : (
                      <ChevronRight size={17} className="nav-text" />
                    )}
                  </button>
                  <Disclosure id={`nav-${label}`} open={isExpanded} className="nav-disclosure">
                    <div className="nav-submenu">
                      {items.map(({ to, label }) => navLink(to, label))}
                    </div>
                  </Disclosure>
                </div>
              );
            })}
            {navLink("/messages", "Messages", MessageSquare)}
          </div>}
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
              onClick={() => {
                setCollapsed(false);
                setMenuPath(location.pathname);
              }}
              aria-label="Open navigation"
              aria-expanded={open}
              aria-controls="workspace-navigation"
            >
              <Menu size={21} />
            </button>
            <span>Workspace</span>
            <span className="breadcrumb-slash">/</span>
            <strong>{pageName}</strong>
          </div>
          <div className="topbar-actions">
            <ThemeSelector />
          </div>
        </header>
        <RouteContent className="workspace-body" />
      </div>
    </div>
  );
}
