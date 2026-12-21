import { motion, useReducedMotion } from "motion/react";
import { Outlet, useLocation } from "react-router-dom";

export default function RouteContent({ className }) {
  const { pathname } = useLocation();
  const reduceMotion = useReducedMotion();
  return (
    <motion.div
      className={className}
      key={pathname.startsWith("/messages/") ? "/messages" : pathname}
      initial={reduceMotion ? false : { opacity: 0.75, y: 5 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: reduceMotion ? 0 : 0.2, ease: "easeOut" }}
    >
      <Outlet />
    </motion.div>
  );
}
