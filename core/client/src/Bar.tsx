// The top of every screen: the logo leads home, the other pages are beside it, and the core's own
// screens are the small buttons at the end.
import type { ComponentChildren } from "preact";
import type { Me } from "./api";
import { Logo } from "./Logo";
import { Menu } from "./Pages";
import { useWaiting } from "./Questions";

function Icon({ to, title, at, children }: { to: string; title: string; at: string; children: ComponentChildren }) {
  return (
    <a class="icon" href={to} title={title} aria-label={title} aria-current={at === to ? "page" : undefined}>
      <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true">{children}</svg>
    </a>
  );
}

/** There while something waits for the person. It opens the list of it. */
function Waits() {
  const { needs, show } = useWaiting();
  if (!needs?.length) return null;
  const words = needs.length === 1 ? "1 waits for you" : `${needs.length} wait for you`;
  return <button type="button" class="asks" aria-haspopup="dialog" aria-label={words} onClick={() => show()}><span class="roomy">{words}</span><span class="tight">{needs.length}</span></button>;
}

export function Bar({ me, at, children }: { me: Me; at: string; children?: ComponentChildren }) {
  return (
    <header>
      <a class="logo" href="#/" aria-label="Evoker, home"><Logo /></a>
      <Menu me={me} at={at} />
      <Waits />
      <Icon to="#/agents" title="Agents" at={at}>
        <circle cx="9" cy="8" r="3.4" /><path d="M2.8 19.5c.5-3.6 2.900-5.600 6.200-5.600s5.700 2 6.200 5.600M15.800 4.900a3.400 3.400 0 0 1 0 6.200M18 14.400c1.900.8 3 2.500 3.300 5.100" />
      </Icon>
      <Icon to="#/settings" title="Settings" at={at}>
        <path d="M4 7h9M19 7h1M4 17h1M11 17h9" /><circle cx="16" cy="7" r="2.6" /><circle cx="8" cy="17" r="2.6" />
      </Icon>
      {children}
    </header>
  );
}
