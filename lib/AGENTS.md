# EarsMixer API and console integration

- Keep HTTP and WebSocket handling thin. Validate request bodies, parameters and messages at the boundary. Keep mix rules and protocol conversions in independently testable modules.
- Enforce admin sessions and musician access on the server. For access changes, verify that unauthorised clients cannot read protected data or change mixes. Reuse the existing guards in `admin-session.js`, `client-access.js` and `server/security.js` where applicable.
- Any admitted musician client may change any AUX mix the admin shows. This is intended: mixes are not owned by a device, so there is no per-AUX permission to enforce. Keep the server limited to sends of shown channels on shown mixes, and keep presence and "last changed by" working so musicians can see who else is on a mix.
- Keep the server desk-agnostic. Desk protocols live only in `lib/desk/drivers/<id>.js`, which translate to and from the mix model in `lib/desk/model.js` (level in dB from -150 to +10, pan -1 to 1, on as a boolean). The interface is described in `lib/desk/drivers/index.js`. Nothing outside a driver should use a desk's addresses or units.
- Until the client protocol is replaced, `lib/server/client-protocol.js` is the only place that converts between the model and the DiGiCo-style messages the app and browser mixer use.
- Keep each driver's address and value conversions consistent with its desk's protocol, with unit tests for them. Exercise routing and reconnect behaviour with the mock desk before hardware checks. Use a test desk or isolated session when verifying writes.
- Keep existing settings and saved templates readable after updates. Exercise older data and interrupted operations when changing persistence.
- Keep credentials, PINs, session tokens and real user data out of logs and fixtures. Use local ignored configuration for development and sanitise captured protocol data.
