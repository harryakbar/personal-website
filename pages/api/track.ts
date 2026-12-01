import type { NextApiRequest, NextApiResponse } from "next";

import {
  describeDevice,
  formatMessage,
  isBot,
  sendTelegram,
  VisitInfo,
} from "../../lib/notify";

const ALLOWED_HOSTS = ["harryakbar.dev", "www.harryakbar.dev", "localhost"];

const str = (v: unknown, max: number) =>
  typeof v === "string" && v.trim() ? v.trim().slice(0, max) : undefined;

function header(req: NextApiRequest, name: string) {
  const v = req.headers[name];
  return Array.isArray(v) ? v[0] : v;
}

function allowedOrigin(req: NextApiRequest) {
  const origin = header(req, "origin") || header(req, "referer");
  if (!origin) return false;
  try {
    const host = new URL(origin).hostname;
    return ALLOWED_HOSTS.includes(host) || host.endsWith(".vercel.app");
  } catch {
    return false;
  }
}

export default async function handler(
  req: NextApiRequest,
  res: NextApiResponse,
) {
  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    return res.status(405).end();
  }

  const ua = header(req, "user-agent") || "";
  if (!allowedOrigin(req) || isBot(ua)) return res.status(204).end();

  const body =
    typeof req.body === "string" ? safeJson(req.body) : (req.body ?? {});
  const type = body.type === "click" ? "click" : "visit";
  const path = str(body.path, 200);
  const visitor = str(body.visitor, 12);
  const session = str(body.session, 12);
  if (!path || !visitor || !session) return res.status(400).end();

  const city = header(req, "x-vercel-ip-city");
  const info: VisitInfo = {
    type,
    path,
    label: str(body.label, 80),
    href: str(body.href, 300),
    referrer: str(body.referrer, 200),
    ref: str(body.ref, 60),
    utm: str(body.utm, 120),
    visitor,
    session,
    returning: body.returning === true,
    pageInSession: Math.max(0, Math.min(999, Number(body.pageInSession) || 0)),
    country: header(req, "x-vercel-ip-country"),
    city: city ? safeDecode(city) : undefined,
    device: describeDevice(ua),
  };

  // Await so the serverless function isn't frozen before Telegram is called.
  await sendTelegram(formatMessage(info));
  return res.status(204).end();
}

function safeJson(s: string) {
  try {
    return JSON.parse(s);
  } catch {
    return {};
  }
}

function safeDecode(s: string) {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
}
