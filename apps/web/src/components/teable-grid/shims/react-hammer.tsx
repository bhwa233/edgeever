import type { ReactNode } from "react";

type ReactHammerProps = {
  children?: ReactNode;
  [key: string]: unknown;
};

// TouchLayer uses react-hammerjs which relies on legacy ReactDOM.findDOMNode.
// On React 19, passthrough keeps TouchLayer cleanly tree-shakeable and crash-free.
export default function ReactHammer({ children }: ReactHammerProps) {
  return <>{children}</>;
}
