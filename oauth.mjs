import crypto from "crypto";

const JSON_HEADERS = {
  "content-type": "application/json; charset=utf-8",
};

function httpJson(statusCode, payload, extraHeaders = {}) {
  return {
    statusCode,
    headers: {
      ...JSON_HEADERS,
      ...extraHeaders,
    },
    body: JSON.stringify(payload),
  };
}

export async function handleOAuthAuthorize(event) {
  const qs = event?.queryStringParameters || {};
  const redirectUri = qs.redirect_uri || qs.redirectUri || "";
  const state = qs.state || "";

  if (!redirectUri) {
    return httpJson(400, { error: "Missing redirect_uri" });
  }

  const code = crypto.randomUUID();

  const url = new URL(redirectUri);
  url.searchParams.set("code", code);
  if (state) url.searchParams.set("state", state);

  return {
    statusCode: 302,
    headers: {
      Location: url.toString(),
    },
    body: "",
  };
}

export async function handleOAuthToken(event) {
  const body =
    event?.body && typeof event.body === "string"
      ? JSON.parse(event.body)
      : event?.body || {};

  const grantType = body.grant_type || body.grantType;

  if (grantType !== "authorization_code" && grantType !== "refresh_token") {
    return httpJson(400, {
      error: "unsupported_grant_type",
    });
  }

  return httpJson(501, {
    error: "oauth_not_configured",
    message: "Wire this route to your real auth backend",
  });
}
