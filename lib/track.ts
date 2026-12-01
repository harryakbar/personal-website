// Client-side visitor tracking. Sends small beacons to /api/track, which
// forwards them to Telegram. Nothing here identifies a person: visitor and
// session ids are random, and "who" comes from ?ref= links you hand out.

export type TrackEvent = {
  type: "visit" | "click";
  path: string;
  label?: string;
  href?: string;
  referrer?: string;
  ref?: string;
  utm?: string;
  visitor: string;
  session: string;
  returning: boolean;
  pageInSession: number;
};

const ENDPOINT = "/api/track";
const REF_KEY = "ha_ref";
const UTM_KEY = "ha_utm";
const REFERRER_KEY = "ha_referrer";
const SESSION_KEY = "ha_session";
const PAGES_KEY = "ha_pages";
const VISITOR_KEY = "ha_visitor";

const randomId = () => Math.random().toString(36).slice(2, 8);

function safeGet(storage: () => Storage, key: string): string | null {
  try {
    return storage().getItem(key);
  } catch {
    return null;
  }
}

function safeSet(storage: () => Storage, key: string, value: string) {
  try {
    storage().setItem(key, value);
  } catch {
    // Private mode or blocked storage: tracking still works, just less sticky.
  }
}

const local = () => window.localStorage;
const session = () => window.sessionStorage;

/** Reads ?ref= and utm_* once per session so later pages keep the source. */
export function captureSource(search: string, referrer: string) {
  const params = new URLSearchParams(search);
  const ref = params.get("ref");
  if (ref) safeSet(session, REF_KEY, ref.slice(0, 60));

  const utm = ["utm_source", "utm_medium", "utm_campaign"]
    .map((k) => params.get(k))
    .filter(Boolean)
    .join(" / ");
  if (utm) safeSet(session, UTM_KEY, utm.slice(0, 120));

  if (safeGet(session, REFERRER_KEY) === null) {
    let external = "";
    try {
      if (referrer && new URL(referrer).host !== window.location.host) {
        external = referrer;
      }
    } catch {
      external = "";
    }
    safeSet(session, REFERRER_KEY, external.slice(0, 200));
  }
}

function identity() {
  let visitor = safeGet(local, VISITOR_KEY);
  const returning = visitor !== null;
  if (!visitor) {
    visitor = randomId();
    safeSet(local, VISITOR_KEY, visitor);
  }
  let sessionId = safeGet(session, SESSION_KEY);
  if (!sessionId) {
    sessionId = randomId();
    safeSet(session, SESSION_KEY, sessionId);
  }
  return { visitor, session: sessionId, returning };
}

function send(event: TrackEvent) {
  const body = JSON.stringify(event);
  try {
    if (navigator.sendBeacon) {
      const blob = new Blob([body], { type: "application/json" });
      if (navigator.sendBeacon(ENDPOINT, blob)) return;
    }
  } catch {
    // fall through to fetch
  }
  fetch(ENDPOINT, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body,
    keepalive: true,
  }).catch(() => undefined);
}

function base(type: TrackEvent["type"], path: string): TrackEvent {
  const id = identity();
  return {
    type,
    path,
    referrer: safeGet(session, REFERRER_KEY) || undefined,
    ref: safeGet(session, REF_KEY) || undefined,
    utm: safeGet(session, UTM_KEY) || undefined,
    visitor: id.visitor,
    session: id.session,
    // A visitor seen before this session counts as returning.
    returning: id.returning && safeGet(session, PAGES_KEY) === null,
    pageInSession: Number(safeGet(session, PAGES_KEY) || 0),
  };
}

export function trackVisit(path: string) {
  const pages = Number(safeGet(session, PAGES_KEY) || 0) + 1;
  const event = base("visit", path);
  safeSet(session, PAGES_KEY, String(pages));
  send({ ...event, pageInSession: pages });
}

export function trackClick(path: string, label: string, href: string) {
  send({ ...base("click", path), label: label.slice(0, 80), href });
  const w = window as unknown as { gtag?: (...args: unknown[]) => void };
  w.gtag?.("event", "cta_click", { label, href });
}

/** Label for a clicked link, or null when the link is not worth an alert. */
export function clickLabel(anchor: HTMLAnchorElement): string | null {
  const explicit = anchor.dataset.track;
  if (explicit) return explicit;
  const href = anchor.getAttribute("href") || "";
  const outbound =
    href.startsWith("mailto:") ||
    (/^https?:\/\//.test(href) && anchor.host !== window.location.host);
  if (!outbound) return null;
  return (anchor.textContent || href).replace(/\s+/g, " ").trim() || href;
}

const IGNORED_PATHS = [/^\/api\//, /^\/_next\//];

/** Wires visits and link clicks. Returns a cleanup function. */
export function startTracking(
  getPath: () => string,
  onRouteChange: (cb: (url: string) => void) => () => void,
) {
  if (process.env.NODE_ENV !== "production") return () => undefined;

  captureSource(window.location.search, document.referrer);
  const visit = (url: string) => {
    const path = url.split("?")[0].split("#")[0];
    if (IGNORED_PATHS.some((re) => re.test(path))) return;
    trackVisit(path);
  };
  visit(getPath());
  const stopRoutes = onRouteChange(visit);

  const onClick = (e: MouseEvent) => {
    const target = e.target as Element | null;
    const anchor = target?.closest?.("a") as HTMLAnchorElement | null;
    if (!anchor) return;
    const label = clickLabel(anchor);
    if (label) trackClick(getPath(), label, anchor.href);
  };
  document.addEventListener("click", onClick, { capture: true });

  return () => {
    stopRoutes();
    document.removeEventListener("click", onClick, { capture: true });
  };
}
