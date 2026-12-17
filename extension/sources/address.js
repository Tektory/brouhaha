const GOOGLE = "https://meet.google.com";

// Google Meet and La Suite Meet have the same address form: https://<instance>/abc-defg-hij
export function roomFromUrl(address) {
  let url;
  try {
    url = new URL(address);
  } catch {
    return null;
  }
  const room = url.pathname.match(/^\/([a-z]{3}-[a-z]{4}-[a-z]{3})\/?$/)?.[1];
  if (!room || !["https:", "http:"].includes(url.protocol)) return null;
  // Firefox permission patterns do not accept a port
  const pattern = `${url.protocol}//${url.hostname}/*`;
  return { service: url.origin === GOOGLE ? "google" : "lasuite", instance: url.origin, room, pattern };
}

/**
 * Jitsi Meet room, recognised by the page itself (any instance); name: the room name
 * according to the page. null if the address is not a web page.
 */
export function jitsiRoom(address, name) {
  let url;
  try {
    url = new URL(address);
  } catch {
    return null;
  }
  if (!name || !["https:", "http:"].includes(url.protocol)) return null;
  return { service: "jitsi", instance: url.origin, room: name, pattern: `${url.protocol}//${url.hostname}/*` };
}

/** Parameters of the Brouhaha page, which starts transcribing the room; without a room, the main page */
export function pageParams(room, tab) {
  const params = new URLSearchParams();
  if (!room) return params;
  params.set("service", room.service);
  params.set("instance", room.instance);
  params.set("room", room.room);
  params.set("tab", tab); // listens in the tab; La Suite Meet: ends if it is closed or left
  params.set("start", "1");
  return params;
}
