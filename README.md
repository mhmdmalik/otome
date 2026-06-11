# Otome SmartSwitch Alexa Skill Adapter

This repository contains a Node.js AWS Lambda handler that implements an **Alexa Smart Home skill endpoint** for Otome smart switches.

The handler supports:
- **Device discovery** (`Alexa.Discovery`)
- **Power control** (`Alexa.PowerController` -> `TurnOn` / `TurnOff`)
- **State reporting** (`Alexa` -> `ReportState`)

It authenticates every API request with the OAuth bearer token provided by Alexa in the directive.

---

## Architecture Overview

Alexa cloud sends Smart Home directives to your Lambda function. This function:
1. Extracts the user access token from the directive.
2. Calls Otome backend APIs using that token.
3. Maps backend device/state data into Alexa Smart Home v3 responses.

Main entrypoint:
- `index.mjs` -> `export const handler = async (event) => { ... }`

---

## Runtime and Dependencies

- Runtime: **Node.js** (ES Modules)
- External package dependencies: **none**
- Built-in module used: `crypto`
- Network dependency: Otome backend API (`BASE_URL`)

---

## Configuration

### Environment Variables

| Name | Required | Default | Description |
|---|---|---|---|
| `BASE_URL` | No | `https://dev.otome.in/api` | Base URL for Otome backend API. Trailing slash is removed automatically. |

Example:

```bash
BASE_URL=https://api.otome.in/api
```

---

## API Contract Used by Lambda

The handler expects the backend endpoints below.

### Authentication
All requests include:
- Authorization header using the OAuth access token from Alexa account linking.
- `Content-Type: application/json`

### Endpoints

#### `GET /devices/mine` (preferred)
Returns user devices.

Expected response shape:
- Either an array of devices
- Or an object with `devices` array

Each device should include at least:
- `deviceId` (or `id` / `_id` fallback)
- `name` (optional)
- `houseId` (optional)

#### Fallback path (if `/devices/mine` fails)
1. `GET /houses/mine`
2. For each house: `GET /houses/{houseId}/devices`

#### `GET /status/{deviceId}`
Used for both control pre-check and report-state.

Expected fields:
- `online` (boolean)
- `state` (boolean, where true = ON)

#### `POST /control`
Used to change device power state.

Request body:
```json
{
  "deviceId": "<device-id>",
  "command": "POWER_ON | POWER_OFF",
  "requestId": "<uuid>",
  "timestamp": 1700000000000
}
```

---

## Alexa Directive Support

### 1) Discovery
- Trigger: `namespace = Alexa.Discovery`, `name = Discover`
- Output: `Discover.Response` with endpoints
- Endpoint mapping:
  - `endpointId` format: `house_<houseId>_device_<deviceId>`
  - `displayCategories`: `LIGHT`
  - Capabilities:
    - `Alexa.PowerController` (retrievable)
    - `Alexa.EndpointHealth` (retrievable)
    - `Alexa`

### 2) Power Control
- Trigger: `namespace = Alexa.PowerController`, `name = TurnOn | TurnOff`
- Flow:
  1. Extract device ID from endpoint ID
  2. Check online status (`GET /status/{deviceId}`)
  3. If offline -> `ENDPOINT_UNREACHABLE`
  4. If online -> send `/control` command
  5. Return Alexa `Response` with updated `powerState`

### 3) Report State
- Trigger: `namespace = Alexa`, `name = ReportState`
- Flow:
  1. Extract device ID
  2. Fetch status
  3. If offline -> `ENDPOINT_UNREACHABLE`
  4. Else return `StateReport` with `powerState`

---

## Endpoint ID Parsing Rules

Device ID extraction from `endpointId` follows this order:
1. If contains `_device_`, use substring after `_device_`
2. Else if contains `:`, use substring after `:`
3. Else use full `endpointId`

This keeps compatibility with multiple endpoint ID formats.

---

## Error Handling Behavior

The handler returns Alexa-compatible errors:

- Missing/invalid token or upstream `401`:
  - `type: INVALID_AUTHORIZATION_CREDENTIAL`
  - `message: Invalid token`

- Device offline:
  - `type: ENDPOINT_UNREACHABLE`
  - `message: Device offline`

- Unexpected errors:
  - `type: INTERNAL_ERROR`
  - `message: <actual error message>`

Other notes:
- If backend returns non-JSON, request fails with explicit error.
- Unsupported directives throw `Unsupported directive` and are returned as `INTERNAL_ERROR`.

---

## Local Validation

This repository currently has no configured test/lint scripts.

Basic syntax check:

```bash
node --check index.mjs
```

---

## Deployment Notes

Typical deployment target is AWS Lambda:

1. Create Lambda with Node.js runtime.
2. Set handler file to `index.mjs` and export `handler`.
3. Configure `BASE_URL` if production API differs from default.
4. Connect Lambda ARN to Alexa Smart Home skill endpoint.
5. Ensure account linking is configured so Alexa sends a valid bearer token.

---

## Repository Layout

- `index.mjs` - Smart Home directive handler and backend adapter logic
- `README.md` - Project documentation

---

## Security Considerations

- Never log raw bearer tokens.
- Use HTTPS backend endpoints only.
- Keep `BASE_URL` controlled per environment.
- Validate backend auth and device ownership server-side.
