const BASE_URL = (process.env.BASE_URL || "https://dev.otome.in/api").replace(/\/$/, "");

function extractToken(source) {
  if (!source) return null;

  if (typeof source === "string") return source;

  return (
    source?.directive?.endpoint?.scope?.token ||
    source?.directive?.payload?.scope?.token ||
    source?.headers?.authorization ||
    source?.headers?.Authorization ||
    source?.authorization ||
    source?.Authorization ||
    null
  );
}

async function safeFetch(url, opts = {}) {
  try {
    return await fetch(url, opts);
  } catch {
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

export async function apiCall(method, path, source, { body } = {}) {
  const token = extractToken(source);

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

  if (!res.ok) {
    const text = await res.text();
    const err = new Error(text || "API Error");
    err.statusCode = res.status;
    throw err;
  }

  return safeJson(res, `${method} ${path}`);
}

export async function getDevices(source) {
  try {
    const data = await apiCall("GET", "/devices/mine", source);
    return data.devices || data || [];
  } catch (err) {
    console.log("devices/mine fallback:", err.message);

    const housesRes = await apiCall("GET", "/houses/mine", source);
    const houses = housesRes.houses || [];
    const allDevices = [];

    for (const house of houses) {
      const houseId = house._id || house.id;
      const roomsRes = await apiCall("GET", `/houses/${houseId}/rooms`, source);
      const rooms = roomsRes.rooms || [];

      for (const room of rooms) {
        const roomId = room._id || room.id;
        const boardsRes = await apiCall(
          "GET",
          `/houses/${houseId}/rooms/${roomId}/boards`,
          source
        );
        const boards = boardsRes.boards || [];

        for (const board of boards) {
          const boardId = board._id || board.id;
          const devicesRes = await apiCall(
            "GET",
            `/houses/${houseId}/rooms/${roomId}/boards/${boardId}/devices`,
            source
          );
          const devices = devicesRes.devices || [];

          for (const device of devices) {
            allDevices.push({
              ...device,
              __house: house,
              __room: room,
              __board: board,
            });
          }
        }
      }
    }

    return allDevices;
  }
}

export async function getDeviceStatus(deviceId, source) {
  return apiCall("GET", `/status/${deviceId}`, source);
}

export async function controlDevice(deviceId, state, source) {
  return apiCall("POST", "/control", source, {
    body: {
      deviceId,
      state,
    },
  });
}

export function normalizeDeviceId(device) {
  return device?.deviceId || device?.id || device?._id || "";
}

export function normalizeHouseId(device) {
  return (
    device?.houseId ||
    device?.house?._id ||
    device?.__house?._id ||
    "default"
  );
}

export function normalizeRoomName(device) {
  return device?.roomName || device?.room?.name || device?.__room?.name || "";
}

export function normalizePowerState(status) {
  const value =
    status?.state ??
    status?.powerState ??
    status?.on ??
    status?.value ??
    status?.isOn;

  if (typeof value === "boolean") return value ? "ON" : "OFF";
  if (typeof value === "string") {
    const upper = value.toUpperCase();
    if (["ON", "TRUE", "1"].includes(upper)) return "ON";
    return "OFF";
  }
  return value ? "ON" : "OFF";
}

export function isOnline(status) {
  const value =
    status?.online ??
    status?.isOnline ??
    status?.connected ??
    status?.reachable ??
    true;

  return Boolean(value);
}