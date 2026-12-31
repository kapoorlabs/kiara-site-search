/**
 * Cookie-free visit counts through GoatCounter's /count endpoint.
 * We don't load its count.js: that sends the whole query string, and this page keeps the visitor's question in ?q=.
 */
export interface Visit { path: string; search: string; referrer: string; title: string; screenWidth: number; event?: boolean }

export function countUrl(code: string, visit: Visit): string | null {
  if (!/^[a-z0-9-]+$/i.test(code)) return null;
  const campaign = new URLSearchParams([...new URLSearchParams(visit.search)].filter(([key]) => key.startsWith("utm_")));
  const params = new URLSearchParams({ p: visit.path, t: visit.title, s: String(visit.screenWidth) });
  if (visit.referrer) params.set("r", visit.referrer);
  if (campaign.size) params.set("q", `?${campaign}`);
  if (visit.event) params.set("e", "true");
  params.set("rnd", Math.random().toString(36).slice(2, 7));
  return `https://${code}.goatcounter.com/count?${params}`;
}

/** Counts this page view and returns a function that counts named events. Does nothing without a site code. */
export function startAnalytics(code: string | undefined): ((event: string) => void) | null {
  if (!code || navigator.webdriver) return null;
  const send = (path: string, event: boolean) => {
    const url = countUrl(code, {
      path, event,
      title: event ? path : document.title,
      search: location.search,
      referrer: event ? "" : document.referrer,
      screenWidth: screen.width,
    });
    if (url) navigator.sendBeacon(url);
  };
  send(location.pathname, false);
  return (event) => send(event, true);
}
