import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { useLocation, useOutlet } from "react-router-dom";

export default function AuthContent() {
  const { pathname } = useLocation();
  const outlet = useOutlet();
  const reduced = useReducedMotion();
  const signup = pathname === "/register";
  return (
    <>
      <motion.aside className="auth-intro" key={pathname}
        initial={reduced ? false : { opacity: 0, y: 5 }} animate={{ opacity: 1, y: 0 }}
        transition={{ duration: reduced ? 0 : 0.2 }}>
        <h2>{signup ? <>Make your <em>next move.</em></> : pathname === "/login" ? <>Pick up where you <em>left off.</em></> : "Account access"}</h2>
        <span>{signup ? "Turn your skills into opportunities, or find the talent to bring your ideas to life." : pathname === "/login" ? "Your projects, connections and opportunities are waiting." : "Manage access to your Dealancer account."}</span>
      </motion.aside>
    <motion.div className="legacy-page auth-content" layout={reduced ? false : "size"}
      style={{ position: "relative" }} transition={{ duration: reduced ? 0 : 0.22 }}>
      <AnimatePresence mode="popLayout" initial={false}>
        <motion.div key={pathname}
          initial={reduced ? false : { opacity: 0, x: 10 }}
          animate={{ opacity: 1, x: 0 }}
          exit={{ opacity: 0, pointerEvents: "none" }}
          transition={{ duration: reduced ? 0 : 0.16 }}>
          {outlet}
        </motion.div>
      </AnimatePresence>
    </motion.div>
    </>
  );
}
