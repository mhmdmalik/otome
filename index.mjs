// ─────────────────────────────────────────────────────────────
// Otome SmartSwitch — Alexa Smart Home Skill (MULTI-USER PROD)
// ─────────────────────────────────────────────────────────────

import crypto from "crypto";

const BASE_URL = (process.env.BASE_URL || "https://dev.otome.in/api").replace(/\/$/, "");

// ─────────────────────────────────────────
// GET TOKEN FROM ALEXA
// ─────────────────────────────────────────
function getUserToken(event) {
  return (
    event?.directive?.endpoint?.scope?.token ||
    event?.directive?.payload?.scope?.token
  );
}

// ─────────────────────────────────────────
// SAFE FETCH
// ─────────────────────────────────────────
async function safeFetch(url, opts = {}) {
  try {
    return await fetch(url, opts);
  } catch (err) {
    throw new Error(`[HTTP] ${opts.method || "GET"} ${url} failed`);
  }
}

async function safeJson(res, label) {
  const ct = res.headers.get("content-type") || "";

  if (!ct.includes("application/json")) {
    const raw = await res.text();
    throw new Error(`[HTTP] ${label} non-JSON: ${raw}`);
  }

  return res.json();
}

// ─────────────────────────────────────────
// API CALL (USER-SCOPED)
// ─────────────────────────────────────────
async function apiCall(method, path, event, { body } = {}) {
  const token = getUserToken(event);

  if (!token) {
    const err = new Error("Missing token");
    err.statusCode = 401;
    throw err;
  }

  const res = await safeFetch(`${BASE_URL}${path}`, {
    method,
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${token}`,
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });

  if (res.status === 401) {
    const err = new Error("Unauthorized");
    err.statusCode = 401;
    throw err;
  }

  const data = await safeJson(res, `${method} ${path}`);

  if (!res.ok) {
    throw new Error(`[API ERROR] ${method} ${path}`);
  }

  return data;
}

// ─────────────────────────────────────────
// DOMAIN
// ─────────────────────────────────────────

// Preferred API
async function getDevices(event) {
  try {
    const data = await apiCall("GET", "/devices/mine", event);
    return data.devices || data;
  } catch {
    // fallback
    const houses = await apiCall("GET", "/houses/mine", event);
    let all = [];

    for (const house of houses) {
      const houseId = house._id || house.id;
      const devices = await apiCall("GET", `/houses/${houseId}/devices`, event);
      all.push(...devices);
    }

    return all;
  }
}

async function getDeviceStatus(deviceId, event) {
  return apiCall("GET", `/status/${deviceId}`, event);
}

async function controlDevice(deviceId, state, event) {
  return apiCall("POST", "/control", event, {
    body: {
      deviceId,
      command: state ? "POWER_ON" : "POWER_OFF",
      requestId: crypto.randomUUID(),
      timestamp: Date.now(),
    },
  });
}

// ─────────────────────────────────────────
// UTIL
// ─────────────────────────────────────────
function makeMessageId(event) {
  return event?.directive?.header?.messageId || crypto.randomUUID();
}

function extractDeviceId(endpointId) {
  if (endpointId.includes("_device_")) {
    return endpointId.split("_device_")[1];
  }
  if (endpointId.includes(":")) {
    return endpointId.split(":")[1];
  }
  return endpointId;
}

// ─────────────────────────────────────────
// DISCOVERY
// ─────────────────────────────────────────
async function handleDiscovery(event) {
  const devices = await getDevices(event);

  const endpoints = devices.map((device) => {
    const deviceId = device.deviceId || device.id || device._id;
    const houseId = device.houseId || "default";

    return {
      endpointId: `house_${houseId}_device_${deviceId}`,
      manufacturerName: "Otome",
      friendlyName: device.name || `Switch ${deviceId}`,
      description: "Smart Switch",
      displayCategories: ["LIGHT"],

      capabilities: [
        {
          type: "AlexaInterface",
          interface: "Alexa.PowerController",
          version: "3",
          properties: {
            supported: [{ name: "powerState" }],
            retrievable: true,
          },
        },
        {
          type: "AlexaInterface",
          interface: "Alexa.EndpointHealth",
          version: "3",
          properties: {
            supported: [{ name: "connectivity" }],
            retrievable: true,
          },
        },
        {
          type: "AlexaInterface",
          interface: "Alexa",
          version: "3",
        },
      ],
    };
  });

  return {
    event: {
      header: {
        namespace: "Alexa.Discovery",
        name: "Discover.Response",
        payloadVersion: "3",
        messageId: makeMessageId(event),
      },
      payload: { endpoints },
    },
  };
}

// ─────────────────────────────────────────
// POWER CONTROL   
// ─────────────────────────────────────────
async function handlePowerControl(event) {
  const directive = event.directive;
  const endpointId = directive.endpoint.endpointId;
  const correlationToken = directive.header.correlationToken;

  const deviceId = extractDeviceId(endpointId);
  const turnOn = directive.header.name === "TurnOn";

  const status = await getDeviceStatus(deviceId, event);

  if (!status.online) {
    return alexaErrorResponse(
      event,
      endpointId,
      correlationToken,
      "ENDPOINT_UNREACHABLE",
      "Device offline"
    );
  }

  await controlDevice(deviceId, turnOn, event);

  return {
    context: {
      properties: [
        {
          namespace: "Alexa.PowerController",
          name: "powerState",
          value: turnOn ? "ON" : "OFF",
          timeOfSample: new Date().toISOString(),
          uncertaintyInMilliseconds: 500,
        },
      ],
    },
    event: {
      header: {
        namespace: "Alexa",
        name: "Response",
        payloadVersion: "3",
        messageId: makeMessageId(event),
        correlationToken,
      },
      endpoint: { endpointId },
      payload: {},
    },
  };
}

// ─────────────────────────────────────────
// REPORT STATE
// ─────────────────────────────────────────
async function handleReportState(event) {
  const endpointId = event.directive.endpoint.endpointId;
  const correlationToken = event.directive.header.correlationToken;

  const deviceId = extractDeviceId(endpointId);
  const status = await getDeviceStatus(deviceId, event);

  if (!status.online) {
    return alexaErrorResponse(
      event,
      endpointId,
      correlationToken,
      "ENDPOINT_UNREACHABLE",
      "Device offline"
    );
  }

  return {
    context: {
      properties: [
        {
          namespace: "Alexa.PowerController",
          name: "powerState",
          value: status.state ? "ON" : "OFF",
          timeOfSample: new Date().toISOString(),
          uncertaintyInMilliseconds: 500,
        },
      ],
    },
    event: {
      header: {
        namespace: "Alexa",
        name: "StateReport",
        payloadVersion: "3",
        messageId: makeMessageId(event),
        correlationToken,
      },
      endpoint: { endpointId },
      payload: {},
    },
  };
}
// ─────────────────────────────────────────
// ERROR
// ─────────────────────────────────────────
function alexaErrorResponse(event, endpointId, correlationToken, type, message) {
  return {
    event: {
      header: {
        namespace: "Alexa",
        name: "ErrorResponse",
        payloadVersion: "3",
        messageId: makeMessageId(event),
        correlationToken,
      },
      endpoint: { endpointId },
      payload: { type, message },
    },
  };
}

// ─────────────────────────────────────────
// MAIN
// ─────────────────────────────────────────
export const handler = async (event) => {
  try {
    const ns = event.directive.header.namespace;
    const name = event.directive.header.name;

    if (ns === "Alexa.Discovery") return handleDiscovery(event);
    if (ns === "Alexa.PowerController") return handlePowerControl(event);
    if (ns === "Alexa" && name === "ReportState") return handleReportState(event);

    throw new Error("Unsupported directive");
  } catch (err) {
    console.error("[LAMBDA ERROR]", err);

    if (err.statusCode === 401) {
      return alexaErrorResponse(
        event,
        event?.directive?.endpoint?.endpointId,
        event?.directive?.header?.correlationToken,
        "INVALID_AUTHORIZATION_CREDENTIAL",
        "Invalid token"
      );
    }

    return alexaErrorResponse(
      event,
      event?.directive?.endpoint?.endpointId,
      event?.directive?.header?.correlationToken,
      "INTERNAL_ERROR",
      err.message
    );
  }
};
