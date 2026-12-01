/**
 * @jest-environment node
 */
import { describeDevice, formatMessage, isBot } from "../lib/notify";

const base = {
  type: "visit" as const,
  path: "/",
  visitor: "abc123",
  session: "s1",
  returning: false,
  pageInSession: 1,
  device: "💻 Chrome on macOS",
};

describe("notify", () => {
  it("flags bots and empty user agents", () => {
    expect(isBot("")).toBe(true);
    expect(isBot("Googlebot/2.1")).toBe(true);
    expect(isBot("LinkedInBot/1.0")).toBe(true);
    expect(
      isBot(
        "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/120 Safari/537.36",
      ),
    ).toBe(false);
  });

  it("describes devices", () => {
    expect(
      describeDevice(
        "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) Version/17.0 Mobile Safari/604.1",
      ),
    ).toBe("📱 Safari on iOS");
    expect(
      describeDevice(
        "Mozilla/5.0 (Windows NT 10.0) Chrome/120 Safari/537.36 Edg/120",
      ),
    ).toBe("💻 Edge on Windows");
  });

  it("formats a new visit from a LinkedIn recruiter link", () => {
    const msg = formatMessage({
      ...base,
      ref: "shopee-hr",
      referrer: "https://www.linkedin.com/",
      country: "SG",
      city: "Singapore",
    });
    expect(msg).toContain("👀 New visitor");
    expect(msg).toContain("🎯 Tracked link: shopee-hr");
    expect(msg).toContain("From: LinkedIn (linkedin.com)");
    expect(msg).toContain("🇸🇬 Singapore, SG");
  });

  it("formats a click", () => {
    const msg = formatMessage({
      ...base,
      type: "click",
      label: "Résumé (hero)",
      href: "https://example.com/cv.pdf",
      pageInSession: 2,
    });
    expect(msg).toContain('🖱️ Clicked "Résumé (hero)"');
    expect(msg).toContain("From: Direct / unknown");
    expect(msg).toContain("Where: 🌐 Unknown");
  });
});
