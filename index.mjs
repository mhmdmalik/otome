import { handleAlexa } from "./alexa/handler.mjs";
import { handleGoogle } from "./google/handler.mjs";
import { handleOAuthAuthorize, handleOAuthToken } from "./oauth.mjs";

function isHttpEvent(event) {
  return Boolean(event?.rawPath || event?.requestContext?.http || event?.httpMethod);
}

function getPath(event) {
  return event?.rawPath || event?.path || "";
}

function parseBody(event) {
  if (!event?.body) {
    return event && typeof event === "object" ? event : {};
  }

  let rawBody = event.body;

  if (event.isBase64Encoded && typeof rawBody === "string") {
    rawBody = Buffer.from(rawBody, "base64").toString("utf-8");
  }

  if (typeof rawBody === "object") {
    return rawBody;
  }

  if (typeof rawBody === "string") {
    const headers = event.headers || {};
    const contentType = headers["content-type"] || headers["Content-Type"] || "";

    if (contentType.includes("application/x-www-form-urlencoded")) {
      return Object.fromEntries(new URLSearchParams(rawBody));
    }

    try {
      return JSON.parse(rawBody);
    } catch {
      return {}; 
    }
  }

  return {};
}

function httpJson(statusCode, payload, extraHeaders = {}) {
  return {
    statusCode,
    headers: {
      "content-type": "application/json; charset=utf-8",
      ...extraHeaders,
    },
    body: JSON.stringify(payload),
  };
}

function normalizeHttpResult(result) {
  if (result && typeof result === "object" && "statusCode" in result) {
    return result;
  }
  return httpJson(200, result ?? {});
}

export const handler = async (event) => {
  const body = parseBody(event);
  const path = getPath(event);

  const isHttp = isHttpEvent(event);

  try {
    if (path.startsWith("/oauth/authorize")) {
      return await handleOAuthAuthorize(event);
    }

    if (path.startsWith("/oauth/token")) {
      return await handleOAuthToken(event);
    }

    if (path.startsWith("/alexa")) {
      const result = await handleAlexa({ ...event, body });
      return isHttp ? normalizeHttpResult(result) : result;
    }

    if (path.startsWith("/google")) {
      const result = await handleGoogle({ ...event, body });
      return isHttp ? normalizeHttpResult(result) : result;
    }

    if (body?.directive) {
      return await handleAlexa({ ...event, body });
    }

    if (body?.inputs) {
      return await handleGoogle({ ...event, body });
    }

    if (path === "/health") {
      return isHttp ? httpJson(200, { ok: true }) : { ok: true };
    }

    return isHttp
      ? httpJson(404, { error: "Unknown route" })
      : { error: "Unknown route" };
  } catch (err) {
    console.error("[INDEX ERROR]", err);
    const payload = { error: err.message || "Internal error" };
    return isHttp ? httpJson(err.statusCode || 500, payload) : payload;
  }
};