import crypto from "crypto";
import {
  getDevices,
  getDeviceStatus,
  controlDevice,
  normalizeDeviceId,
  normalizeHouseId,
  normalizeRoomName,
  normalizePowerState,
  isOnline,
} from "../services/otome.mjs";

function getGoogleToken(event) {
  return (
    event?.headers?.authorization ||
    event?.headers?.Authorization ||
    event?.authorization ||
    null
  );
}

function googleErrorResponse(requestId, errorCode, message) {
  return {
    requestId,
    payload: {
      errorCode,
      status: "ERROR",
      message,
    },
  };
}

function toGoogleDevice(device) {
  const deviceId = normalizeDeviceId(device);
  const houseId = normalizeHouseId(device);
  const roomHint = normalizeRoomName(device);

  return {
    id: `house_${houseId}_device_${deviceId}`,
    type: "action.devices.types.SWITCH",
    traits: ["action.devices.traits.OnOff"],
    name: {
      name: device?.name || `Switch ${deviceId}`,
    },
    roomHint: roomHint || undefined,
    willReportState: false,
    deviceInfo: {
      manufacturer: "Otome",
      model: "SmartSwitch",
    },
    customData: {
      deviceId,
      houseId,
    },
  };
}

async function handleSync(event) {
  const devices = await getDevices(event);

  return {
    requestId: event?.body?.requestId || event?.requestId || crypto.randomUUID(),
    payload: {
      agentUserId: "otome-user",
      devices: Array.isArray(devices) ? devices.map(toGoogleDevice) : [],
    },
  };
}

async function handleQuery(event) {
  const body = event?.body || {};
  const requestId = body?.requestId || event?.requestId;
  const deviceIds =
    body?.inputs?.[0]?.payload?.devices?.map((d) => d.id) || [];

  const result = {};

  for (const endpointId of deviceIds) {
    const deviceId = endpointId.includes("_device_")
      ? endpointId.split("_device_")[1]
      : endpointId;

    const status = await getDeviceStatus(deviceId, event);

    result[endpointId] = {
      online: isOnline(status),
      on: normalizePowerState(status) === "ON",
    };
  }

  return {
    requestId,
    payload: {
      devices: result,
    },
  };
}

async function handleExecute(event) {
  const body = event?.body || {};
  const requestId = body?.requestId || event?.requestId;
  const commands = body?.inputs?.[0]?.payload?.commands || [];
  const output = [];

  for (const command of commands) {
    const exec = command?.execution?.[0];
    const desiredOn = exec?.params?.on;
    const deviceList = command?.devices || [];

    for (const target of deviceList) {
      const endpointId = target?.id;
      const deviceId = endpointId.includes("_device_")
        ? endpointId.split("_device_")[1]
        : endpointId;

      try {
        const status = await getDeviceStatus(deviceId, event);

        if (!isOnline(status)) {
          output.push({
            ids: [endpointId],
            status: "ERROR",
            errorCode: "deviceOffline",
          });
          continue;
        }

        await controlDevice(deviceId, Boolean(desiredOn), event);

        output.push({
          ids: [endpointId],
          status: "SUCCESS",
          states: {
            online: true,
            on: Boolean(desiredOn),
          },
        });
      } catch {
        output.push({
          ids: [endpointId],
          status: "ERROR",
          errorCode: "hardError",
        });
      }
    }
  }

  return {
    requestId,
    payload: {
      commands: output,
    },
  };
}

export async function handleGoogle(event) {
  try {
    const body = event?.body || {};
    const token = getGoogleToken(event);

    if (!token) {
      const err = new Error("Missing token");
      err.statusCode = 401;
      throw err;
    }

    const intent = body?.inputs?.[0]?.intent;

    if (intent === "action.devices.SYNC") {
      return await handleSync(event);
    }

    if (intent === "action.devices.QUERY") {
      return await handleQuery(event);
    }

    if (intent === "action.devices.EXECUTE") {
      return await handleExecute(event);
    }

    throw new Error("Unsupported Google intent");
  } catch (err) {
    console.error("[GOOGLE ERROR]", err);

    return googleErrorResponse(
      event?.body?.requestId || event?.requestId,
      err.statusCode === 401 ? "authFailure" : "hardError",
      err.message || "Internal error"
    );
  }
}