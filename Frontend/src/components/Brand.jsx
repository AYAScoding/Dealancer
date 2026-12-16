import { Link } from "react-router-dom";

export default function Brand() {
  return (
    <Link className="wordmark" to="/" aria-label="Dealancer home">
      <img className="brand-full" src="/dealancer-forest.svg" alt="" />
      <img className="brand-compact" src="/dealancer-emblem-forest.svg" alt="" />
    </Link>
  );
}
