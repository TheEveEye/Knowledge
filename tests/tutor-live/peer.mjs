import assert from "node:assert/strict";
import wrtc from "@roamhq/wrtc";
import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";

const { RTCPeerConnection, nonstandard: { RTCAudioSource, RTCAudioSink } } = wrtc;

export async function until(description, predicate, timeout = 12000) {
  const end = performance.now() + timeout;
  do {
    const value = await predicate();
    if (value) return value;
    await delay(50);
  } while (performance.now() < end);
  throw Error("Timed out waiting for " + description);
}

// Only the model is scripted. The offer, channel, audio packets, acks, app journal,
// illustration HTTP requests and visibility confirmations cross the real connections.
export class LocalLive {
  peer = new RTCPeerConnection({ iceServers: [] });
  source = new RTCAudioSource();
  track = this.source.createTrack();
  incoming = 0;
  events = [];
  sent = 0;
  speech = Buffer.alloc(0);
  position = 0;
  async answer({ session, transport }) {
    assert.equal(this.channel, undefined, "A session must never auto-reconnect");
    assert.equal(session.store, false);
    assert.equal(session.model, "gpt-live-1.2");
    assert.equal(transport.dcid, 4);
    assert.match(transport.sdp, /H264\/90000/i);
    assert.equal(transport.type, "webrtc");
    const channel = this.channel = this.peer.createDataChannel("oai-events", { negotiated: true, id: transport.dcid });
    channel.onmessage = ({ data }) => {
      if (channel.readyState !== "open") return;
      const event = JSON.parse(typeof data === "string" ? data : Buffer.from(data).toString());
      this.events.push(event);
      if (event.type === "session.close") this.emit({ type: "session.closed" });
      else if (event.type.endsWith(".append")) this.emit({
        type: event.type + "ed", client_event_id: event.event_id, delegation_id: event.delegation_id,
      });
    };
    channel.onopen = () => {
      this.emit({ type: "session.started", session: { model: session.model } });
      // Test audio only. There is no mic, audio output, speech model or recording.
      const samples = new Int16Array(480), bytes = Buffer.from(samples.buffer);
      this.clock = setInterval(() => {
        samples.fill(0);
        if (this.position < this.speech.length) {
          this.position += this.speech.copy(bytes, 0, this.position, this.position + bytes.length);
        }
        this.source.onData({ samples, sampleRate: 48000, numberOfFrames: 480, channelCount: 1, bitsPerSample: 16 });
        this.sent++;
      }, 10);
    };
    this.peer.ontrack = ({ track }) => {
      if (track.kind !== "audio") return;
      this.sink = new RTCAudioSink(track);
      this.sink.ondata = ({ samples }) => { if (samples.some(x => Math.abs(x) > 10)) this.incoming++; };
    };
    // This local peer only subscribes to voice and events. Reject the
    // unneeded H.264 sender slot. Tutor drawings use HTTP, never video.
    const offer = transport.sdp.replace(/m=video \d+ /, "m=video 0 ")
      .replace(/a=bundle-only\r\n/g, "");
    await this.peer.setRemoteDescription({ type: "offer", sdp: offer });
    this.peer.addTrack(this.track);
    await this.peer.setLocalDescription(await this.peer.createAnswer());
    await until("ICE gathering", () => this.peer.iceGatheringState === "complete", 4000);
    return Response.json({ session: { id: randomUUID(), model: session.model },
      transport: { type: "webrtc", sdp: this.peer.localDescription.sdp } });
  }
  emit(event) {
    assert.equal(this.channel.readyState, "open");
    this.channel.send(JSON.stringify({ event_id: randomUUID(), ...event }));
  }
  say(role, delta, start_ms, end_ms) {
    this.emit({ type: "session." + (role === "student" ? "input" : "output") + "_transcript.delta", delta, start_ms, end_ms });
  }
  heard(pattern) { return this.events.some(event => pattern.test(event.content ?? event.instructions ?? "")); }
  close() {
    if (this.channel) this.channel.onmessage = this.channel.onopen = null;
    clearInterval(this.clock);
    this.sink?.stop();
    this.track.stop();
    this.channel?.close();
    this.peer.close();
  }
}
