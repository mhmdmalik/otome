import crypto from "crypto";
import {
  getDevices,
  getDeviceStatus,
  controlDevice,
  normalizeDeviceId,
  normalizeHouseId,
  normalizePowerState,
  isOnline,
} from "../services/otome.mjs";

function getUserToken(event) {
  return (
    event?.directive?.endpoint?.scope?.token ||
    event?.directive?.payload?.scope?.token
  );
}

function makeMessageId(event) {
  return event?.directive?.header?.messageId || crypto.randomUUID();
}

function extractDeviceId(endpointId) {
  if (!endpointId) return "";

  if (endpointId.includes("_device_")) {
    return endpointId.split("_device_")[1];
  }

  if (endpointId.includes(":")) {
    return endpointId.split(":")[1];
  }

  return endpointId.replace(/^device_/, "");
}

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
      endpoint: endpointId ? { endpointId } : undefined,
      payload: {
        type,
        message,
      },
    },
  };
}

async function handleDiscovery(event) {
  const token = getUserToken(event);
  if (!token) {
    const err = new Error("Missing token");
    err.statusCode = 401;
    throw err;
  }

  const devices = await getDevices(event);
  const endpoints = Array.isArray(devices)
    ? devices.map((device) => {
        const deviceId = normalizeDeviceId(device);
        const houseId = normalizeHouseId(device);
        const roomName = device?.roomName || device?.__room?.name || "";

        return {
          endpointId: `house_${houseId}_device_${deviceId}`,
          manufacturerName: "Otome",
          friendlyName: device?.name || `Switch ${deviceId}`,
          description: "Smart Switch",
          displayCategories: ["LIGHT"],
          cookie: {
            deviceId,
            houseId,
            roomName,
          },
          capabilities: [
            {
              type: "AlexaInterface",
              interface: "Alexa.PowerController",
              version: "3",
              properties: {
                supported: [{ name: "powerState" }],
                retrievable: true,
                proactivelyReported: false,
              },
            },
            {
              type: "AlexaInterface",
              interface: "Alexa.EndpointHealth",
              version: "3",
              properties: {
                supported: [{ name: "connectivity" }],
                retrievable: true,
                proactivelyReported: false,
              },
            },
            {
              type: "AlexaInterface",
              interface: "Alexa",
              version: "3",
            },
          ],
        };
      })
    : [];

  return {
    event: {
      header: {
        namespace: "Alexa.Discovery",
        name: "Discover.Response",
        payloadVersion: "3",
        messageId: makeMessageId(event),
      },
      payload: {
        endpoints,
      },
    },
  };
}

async function handlePowerControl(event) {
  const directive = event.directive;
  const endpointId = directive?.endpoint?.endpointId;
  const correlationToken = directive?.header?.correlationToken;
  const deviceId = extractDeviceId(endpointId);
  const turnOn = directive?.header?.name === "TurnOn";

  const status = await getDeviceStatus(deviceId, event);
  if (!isOnline(status)) {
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
      endpoint: {
        endpointId,
      },
      payload: {},
    },
  };
}

async function handleReportState(event) {
  const endpointId = event?.directive?.endpoint?.endpointId;
  const correlationToken = event?.directive?.header?.correlationToken;
  const deviceId = extractDeviceId(endpointId);

  const status = await getDeviceStatus(deviceId, event);
  if (!isOnline(status)) {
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
          value: normalizePowerState(status),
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
      endpoint: {
        endpointId,
      },
      payload: {},
    },
  };
}

export async function handleAlexa(event) {
  try {
    const ns = event?.directive?.header?.namespace;
    const name = event?.directive?.header?.name;

    if (ns === "Alexa.Discovery" && name === "Discover") {
      return await handleDiscovery(event);
    }

    if (ns === "Alexa.PowerController" && (name === "TurnOn" || name === "TurnOff")) {
      return await handlePowerControl(event);
    }

    if (ns === "Alexa" && name === "ReportState") {
      return await handleReportState(event);
    }

    throw new Error("Unsupported Alexa directive");
  } catch (err) {
    console.error("[ALEXA ERROR]", err);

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
      err.message || "Internal error"
    );
  }
}