export class MurmureUnreachable extends Error {}

export class Murmure {
  constructor(port, request = (...a) => fetch(...a)) {
    this.base = `http://127.0.0.1:${port}`;
    this.request = request;
  }

  /** true if the API responds and accepts this extension */
  async available() {
    try {
      // Empty form: rejected with 400, without starting a transcription
      const r = await this.request(`${this.base}/api/transcribe`, {
        method: "POST",
        body: new FormData(),
      });
      return r.status === 400;
    } catch {
      return false;
    }
  }

  async transcribe(wav) {
    const body = new FormData();
    body.append("audio", wav, "chunk.wav");
    let response;
    try {
      response = await this.request(`${this.base}/api/transcribe`, { method: "POST", body });
    } catch (e) {
      throw new MurmureUnreachable(e.message);
    }
    if (response.status === 403) throw new MurmureUnreachable("request refused (403)");
    const result = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(result.error ?? `error ${response.status}`);
    return (result.text ?? "").trim();
  }
}

// Murmure rejects requests carrying an extension origin. The rule only targets the requests
// of this extension to Murmure: the rejection stays active for web pages.
export async function allowMurmure(port) {
  await browser.declarativeNetRequest.updateSessionRules({
    removeRuleIds: [1],
    addRules: [
      {
        id: 1,
        condition: {
          urlFilter: `|http://127.0.0.1:${port}/`,
          initiatorDomains: [location.hostname],
          resourceTypes: ["xmlhttprequest"],
        },
        action: {
          type: "modifyHeaders",
          requestHeaders: [{ header: "origin", operation: "remove" }],
        },
      },
    ],
  });
}
