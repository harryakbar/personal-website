// Server-side: turns a tracking beacon into a Telegram message.

export type VisitInfo = {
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
  country?: string;
  city?: string;
  device: string;
};

const BOT_UA =
  /bot|crawl|spider|slurp|preview|headless|lighthouse|pingdom|uptime|monitor|facebookexternalhit|embedly|quora link|whatsapp|telegram|discord|curl|wget|python|axios|node-fetch|go-http/i;

export const isBot = (ua: string) => !ua || BOT_UA.test(ua);

export function describeDevice(ua: string): string {
  const os = /iPhone|iPad/.test(ua)
    ? "iOS"
    : /Android/.test(ua)
      ? "Android"
      : /Mac OS X/.test(ua)
        ? "macOS"
        : /Windows/.test(ua)
          ? "Windows"
          : /Linux/.test(ua)
            ? "Linux"
            : "Other OS";
  const browser = /Edg\//.test(ua)
    ? "Edge"
    : /OPR\//.test(ua)
      ? "Opera"
      : /Chrome\//.test(ua)
        ? "Chrome"
        : /Firefox\//.test(ua)
          ? "Firefox"
          : /Safari\//.test(ua)
            ? "Safari"
            : "Browser";
  const kind = /Mobi|iPhone|Android/.test(ua) ? "📱" : "💻";
  return `${kind} ${browser} on ${os}`;
}

const FLAG_BASE = 0x1f1e6 - 65;
const flag = (cc?: string) =>
  cc && /^[A-Z]{2}$/.test(cc)
    ? String.fromCodePoint(...[...cc].map((c) => FLAG_BASE + c.charCodeAt(0)))
    : "🌐";

function sourceOf(referrer?: string): string {
  if (!referrer) return "Direct / unknown";
  try {
    const host = new URL(referrer).hostname.replace(/^www\./, "");
    if (/linkedin|lnkd\.in/.test(host)) return `LinkedIn (${host})`;
    if (/google\./.test(host)) return "Google search";
    if (/bing\.com|duckduckgo|yahoo\./.test(host)) return `Search (${host})`;
    if (/github\.com/.test(host)) return "GitHub";
    return host;
  } catch {
    return "Unknown";
  }
}

export function formatMessage(v: VisitInfo): string {
  const where = [v.city, v.country].filter(Boolean).join(", ") || "Unknown";
  const head =
    v.type === "click"
      ? `🖱️ Clicked "${v.label}"`
      : v.pageInSession <= 1
        ? v.returning
          ? "🔁 Returning visitor"
          : "👀 New visitor"
        : "📄 Next page";

  const lines = [
    head,
    v.ref ? `🎯 Tracked link: ${v.ref}` : "",
    `Page: ${v.path}`,
    v.type === "click" && v.href ? `Link: ${v.href}` : "",
    `From: ${sourceOf(v.referrer)}`,
    v.utm ? `Campaign: ${v.utm}` : "",
    `Where: ${flag(v.country)} ${where}`,
    `Device: ${v.device}`,
    `Visitor ${v.visitor} · session ${v.session} · page ${v.pageInSession}`,
  ];
  return lines.filter(Boolean).join("\n");
}

export async function sendTelegram(text: string): Promise<boolean> {
  const token = process.env.TELEGRAM_BOT_TOKEN;
  const chatId = process.env.TELEGRAM_CHAT_ID;
  if (!token || !chatId) return false;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 4000);
  try {
    // Plain text (no parse_mode) so visitor-supplied values can't inject markup.
    const res = await fetch(
      `https://api.telegram.org/bot${token}/sendMessage`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          chat_id: chatId,
          text,
          disable_web_page_preview: true,
        }),
        signal: controller.signal,
      },
    );
    return res.ok;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}
