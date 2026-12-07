import { Children, type ComponentPropsWithRef, type ReactNode } from "react";
import { createLink, Link, type LinkComponent } from "@tanstack/react-router";
import { cx } from "@utils/classNames";
import type { RunsSearch } from "@utils/runsSearchParams";
import RaceCar from "./RaceCar";
import styles from "./TopBar.module.css";

type TopBarProps = {
  // Left, after the logo: a TopBarNav (Figma Context=Library) or a Breadcrumb (Context=Run).
  // Leave out for just the logo (Figma Runs · Calendar).
  children?: ReactNode;
  // Right-aligned: e.g. Search and Avatar, or a Share Button and Avatar.
  actions?: ReactNode;
  // Every so often the logo's car drives a lap of the bar and parks again. Only the
  // Runs calendar turns this on; elsewhere the car stays parked.
  lap?: boolean;
  // Where on the Runs calendar the logo links to; absent means today.
  logoSearch?: RunsSearch;
  className?: string;
};

// Figma "Top Bar": the Orion logo (wordmark, then the race car parked on its
// baseline), linking to the Runs calendar, then page navigation, then actions.
export default function TopBar({
  children,
  actions,
  lap = false,
  logoSearch = {},
  className,
}: TopBarProps) {
  return (
    <header className={cx(styles.topBar, lap && styles.lapping, className)}>
      <Link to="/runs" search={logoSearch} className={styles.logo}>
        <span className={styles.wordmark}>Orion</span>
        <RaceCar className={styles.car} />
      </Link>
      {children && <span className={styles.divider} aria-hidden="true" />}
      {children}
      {actions && <div className={styles.actions}>{actions}</div>}
    </header>
  );
}

// The Library context's links: TopBarLinks, in order.
export function TopBarNav({ children }: { children: ReactNode }) {
  return (
    <nav aria-label="Main">
      <ul className={styles.nav}>
        {Children.toArray(children).map((child, index) => (
          <li key={index}>{child}</li>
        ))}
      </ul>
    </nav>
  );
}

function TopBarAnchor({ className, ...props }: ComponentPropsWithRef<"a">) {
  return <a className={cx(styles.link, className)} {...props} />;
}

const TopBarLinkBase = createLink(TopBarAnchor);

// A router link, highlighted while its route is open (aria-current="page").
export const TopBarLink: LinkComponent<typeof TopBarAnchor> = (props) => (
  <TopBarLinkBase activeProps={{ className: styles.active }} {...props} />
);
