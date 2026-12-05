import { createHmac, timingSafeEqual } from "node:crypto";

export function sign(payload, secret) {
  const body = Buffer.from(JSON.stringify(payload)).toString("base64url");
  const mac = createHmac("sha256", secret).update(body).digest("base64url");
  return `${body}.${mac}`;
}

export function verify(token, secret) {
  const [body, mac] = token.split(".");
  const want = createHmac("sha256", secret).update(body).digest("base64url");
  if (mac.length !== want.length || !timingSafeEqual(Buffer.from(mac), Buffer.from(want))) return null;
  return JSON.parse(Buffer.from(body, "base64url").toString());
}
