import { Link } from "react-router-dom";

export default function Brand() {
  return (
    <Link className="wordmark" to="/" aria-label="Dealancer home">
      <img className="brand-full" src="/dealancer-wordmark.webp" alt="" />
      <img className="brand-compact" src="/dealancer-symbol.webp" alt="" />
    </Link>
  );
}
