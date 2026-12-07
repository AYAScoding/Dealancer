import { motion, useReducedMotion } from "motion/react";
import { useContext, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import {
  ArrowUpRight,
  Code2,
  Cloud,
  BrainCircuit,
  ShieldCheck,
  Search,
  BarChart3,
  PencilRuler,
} from "lucide-react";
import { AuthContext } from "../context/AuthContext";
import Brand from "../components/Brand";
import ThemeSelector from "../components/ThemeSelector";

const disciplines = [
  { icon: Code2, title: "Web Development", description: "Sites, apps & APIs", art: "web" },
  { icon: BarChart3, title: "Data", description: "Analytics & pipelines", art: "data" },
  { icon: Cloud, title: "Cloud", description: "Infrastructure & deployment", art: "cloud" },
  { icon: PencilRuler, title: "UI/UX", description: "Interfaces & design systems", art: "design" },
  { icon: BrainCircuit, title: "AI", description: "Models & evaluation", art: "ai" },
];
const steps = [
  ["Post or find a job", "Publish a brief or discover a project that fits your skills."],
  ["Review proposals", "Compare approaches, budgets, and delivery timelines."],
  ["Start a contract", "Accept a proposal to turn the agreed terms into a contract."],
  ["Complete the work", "Track your active contracts and mark finished projects complete."],
];

export default function LandingPage() {
  const { user } = useContext(AuthContext);
  const [query, setQuery] = useState("");
  const reduced = useReducedMotion();
  const navigate = useNavigate();
  const home =
    user?.role === "CLIENT" ? "/client/dashboard" : "/freelancer/dashboard";
  function search(event) {
    event.preventDefault();
    navigate(
      user
        ? `/jobs?q=${encodeURIComponent(query)}`
        : `/login?next=${encodeURIComponent(`/jobs?q=${encodeURIComponent(query)}`)}`,
    );
  }
  return (
    <div className="public-page marketplace-story">
      <header className="public-nav">
        <Brand />
        <nav aria-label="Public navigation">
          <Link className="nav-extra" to={user ? home : "/register?role=CLIENT"}>Hire talent</Link>
          <Link className="nav-extra" to={user ? home : "/register?role=FREELANCER"}>Find work</Link>
          <a className="nav-extra" href="#expertise">Explore expertise</a>
          <a className="nav-extra" href="#how">How it works</a>
          {!user && <Link to="/login">Log in</Link>}
          <Link
            className={`button button-primary ${user ? "" : "nav-register"}`}
            to={user ? home : "/register"}
          >
            {user ? "Open workspace" : "Get started"}
            <ArrowUpRight size={16} />
          </Link>
          <ThemeSelector />
          <details className="mobile-public-menu"><summary aria-label="Marketplace navigation">Menu</summary>
            <div><Link to={user ? home : "/register?role=CLIENT"}>Hire talent</Link>
            <Link to={user ? home : "/register?role=FREELANCER"}>Find work</Link>
            <Link to={user ? home : "/register"}>{user ? "My workspace" : "Create account"}</Link></div>
          </details>
        </nav>
      </header>
      <main>
        <section className="hero">
          <div className="hero-content">
            <p className="eyebrow">Freelance marketplace</p>
            <h1>{["Independent talent.", "Extraordinary work."].map((line, i) => <span className="headline-mask" key={line}><motion.span initial={reduced ? false : { y: "100%" }} animate={{ y: 0 }} transition={{ duration: .55, delay: i * .09 }}>{i ? <em>{line}</em> : line} </motion.span></span>)}</h1>
            <p>
              Find a project worth your skills, or bring in independent talent to
              build what’s next.
            </p>
            <div className="hero-links">
              <Link
                className="button button-primary"
                to={user?.role === "CLIENT" ? "/client/jobs/new" : "/register?role=CLIENT"}
              >
                {user?.role === "CLIENT" ? "Post a job" : "Hire talent"} <ArrowUpRight size={16} aria-hidden="true" />
              </Link>
              <Link className="button button-secondary" to={user?.role === "FREELANCER" ? "/jobs" : "/register?role=FREELANCER"}>
                Find work <ArrowUpRight size={16} aria-hidden="true" />
              </Link>
            </div>
          </div>
          <div className="portrait-deck hero-art">
            {disciplines.slice(0, 3).map(({title, art, description, icon: Icon}, i) => (
              <figure className="portrait" key={art}>
                <motion.img src={`/studio-${art}.webp`} alt={`${title} professional at work`}
                  initial={reduced ? false : {scale:1.07}} animate={{scale:1}} transition={{duration:.65, delay:i*.07}} />
                <figcaption><Icon size={20}/><span><strong>{title}</strong><small>{description}</small></span></figcaption>
              </figure>
            ))}
          </div>
        </section>
        <section className="public-section" id="expertise">
          <h2>Explore expertise</h2>
          <div className="discipline-grid">
            {disciplines.map(({ icon: Icon, title, description, art }) => (
              <div className="discipline" key={title}>
                <Icon size={25} />
                <h3>{title}</h3>
                <p>{description}</p><img className="service-photo" src={art === "ai" ? "/neural-network.svg" : `/expertise-${art}.webp`} alt="" loading="lazy" />
              </div>
            ))}
          </div>
        </section>
        <section className="work-gallery public-section">
          <div><p className="eyebrow">Project examples</p><h2>What could you build?</h2><p>Explore the kinds of digital work you can commission.</p></div>
          {["Responsive storefront", "Analytics dashboard", "Cloud deployment"].map((title,i) => <article key={title}>
            <div className={`work-sample sample-${i}`} aria-hidden="true">
              {i===0 ? <><small>FORM / OBJECT</small><img src="/print-studio.webp" alt="" /></> : i===1 ? <><small>Revenue by month</small><div className="sample-bars">{[31,46,38,64,58,77,93].map(v=><i key={v} style={{height:v+"%"}} />)}</div></> : <><Cloud/><span>Gateway</span><span>Application cluster</span><span>Database</span></>}
            </div><h3>{title}</h3></article>)}
        </section>
        <section className="process public-section" id="how">
          <div><p className="eyebrow">How it works</p><h2>From idea to completed work.</h2></div>
          <ol>{steps.map(([title,desc],i)=><li key={title}><b>{i+1}</b><div><h3>{title}</h3><p>{desc}</p></div></li>)}</ol>
          <img src="/workspace.jpg" alt="Sunlit shared workspace" loading="lazy"/>
        </section>
        <section className="audiences public-section"><h2>Built for clients and freelancers.</h2><div>
          <article><h3>Hire the right specialist.</h3><p>Post a brief, compare proposals and choose your collaborator.</p><Link to={user ? home : "/register?role=CLIENT"}>Hire talent ↗</Link></article>
          <article><h3>Find work that fits you.</h3><p>Explore open briefs, propose your terms and manage contracts.</p><Link to={user ? home : "/register?role=FREELANCER"}>Find work ↗</Link></article></div>
        </section>
        <section className="security-story public-section"><div><p className="eyebrow">Account protection</p><h2>A marketplace you can count on.</h2>
          <p><ShieldCheck/>Email verification</p><p><ShieldCheck/>Optional authenticator codes</p><p><ShieldCheck/>Agreed project terms recorded in contracts</p></div>
          <img src="/studio-cloud.webp" alt="Engineer using a laptop beside server racks" loading="lazy"/></section>
        <section className="public-cta">
          <div>
            <h2>Ready to create extraordinary work?</h2>
            <p>Post a job, review proposals, and manage the contract in your workspace.</p>
          </div>
          <Link
            className="button button-primary"
            to={user ? home : "/register"}
          >
            {user ? "Go to workspace" : "Join Dealancer"}
            <ArrowUpRight size={17} />
          </Link>
            {user?.role !== "CLIENT" && <form className="hero-search" onSubmit={search}>
              <Search size={20} aria-hidden="true" />
              <input
                aria-label="Search opportunities"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="What would you like to work on?"
              />
              <button className="button button-primary" type="submit">
                Explore
                <ArrowUpRight size={16} />
              </button>
            </form>}
        </section>
      </main>
      <footer className="public-footer">
        <Brand />
        <span>&copy; {new Date().getFullYear()} Dealancer</span>
      </footer>
    </div>
  );
}
