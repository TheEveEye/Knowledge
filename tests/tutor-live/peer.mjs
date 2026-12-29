import assert from "node:assert/strict";
import { WebSocketServer, WebSocket } from "ws";
import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";

export async function until(description, predicate, timeout = 12000) {
  const end = performance.now() + timeout;
  do {
    const value = await predicate();
    if (value) return value;
    await delay(50);
  } while (performance.now() < end);
  throw Error("Timed out waiting for " + description);
}

// Both test paths drive the same Live transcript, delegation and acknowledgment
// protocol. They share the app's production journal, board and close handling.
export class ScriptedPeer {
  events = [];
  admitted = false;
  admit(session, transport) {
    assert.equal(this.admitted, false, "A session must never auto-reconnect");
    assert.equal(session.store, false);
    assert.equal(session.model, "gpt-live-1.2");
    assert.equal(transport.dcid, 4);
    assert.match(transport.sdp, /H264\/90000/i);
    assert.equal(transport.type, "webrtc");
    this.admitted = true;
  }
  receive(data) {
    const event = JSON.parse(typeof data === "string" ? data : Buffer.from(data).toString());
    this.events.push(event);
    if (event.type === "session.close") this.emit({ type: "session.closed" });
    else if (event.type.endsWith(".append")) this.emit({
      type: event.type + "ed", client_event_id: event.event_id, delegation_id: event.delegation_id,
    });
  }
  emit(event) {
    assert.equal(this.open, true);
    this.channel.send(JSON.stringify({ event_id: randomUUID(), ...event }));
  }
  say(role, delta, start_ms, end_ms) {
    this.emit({ type: "session." + (role === "student" ? "input" : "output") + "_transcript.delta", delta, start_ms, end_ms });
  }
  heard(pattern) { return this.events.some(event => pattern.test(event.content ?? event.instructions ?? "")); }
}

// A minimal offer for the real admission and receipt checks. Only the test
// server can answer it. The simulator never negotiates or opens media here.
export const textOffer = ["v=0", "m=audio 9 UDP/TLS/RTP/SAVPF 111", "a=rtpmap:111 opus/48000/2",
  "m=video 9 UDP/TLS/RTP/SAVPF 96", "a=sendonly", "a=rtpmap:96 H264/90000",
  "m=application 9 UDP/DTLS/SCTP webrtc-datachannel", ""].join("\r\n");

export class TextPeer extends ScriptedPeer {
  key = randomUUID();
  sent = 0;
  // Model an interruption of the existing connection. Never issue a new
  // admission or bypass the app's single-session close semantics.
  pauseTransport() {
    assert.ok(this.open && !this.buffered);
    this.channel.pause();
    this.buffered = [];
  }
  resumeTransport() {
    const queued = this.buffered;
    this.buffered = undefined;
    this.channel.resume();
    for (const event of queued) super.emit(event);
  }
  emit(event) {
    if (this.buffered) this.buffered.push(event);
    else super.emit(event);
  }
  get open() { return this.channel?.readyState === WebSocket.OPEN; }
  constructor(server) {
    super();
    this.socket = new WebSocketServer({
      server, path: "/rehearsal", maxPayload: 1_000_000,
      verifyClient: ({ req }) => this.admitted && !this.channel && req.headers.authorization === "Bearer " + this.key,
    });
    this.socket.on("connection", channel => {
      this.channel = channel;
      channel.on("error", error => { this.error = error; });
      channel.on("message", data => this.receive(data));
      this.emit({ type: "session.started", session: { model: this.model } });
    });
  }
  answer({ session, transport }) {
    this.admit(session, transport);
    this.model = session.model;
    this.session = session;
    assert.equal(transport.sdp, textOffer);
    return Response.json({ session: { id: randomUUID(), model: session.model },
      transport: { type: "webrtc", sdp: textOffer } });
  }
  close() {
    this.channel?.terminate();
    this.socket.close();
  }
}
