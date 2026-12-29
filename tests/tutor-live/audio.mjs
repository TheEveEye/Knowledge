import wrtc from "@roamhq/wrtc";
import { randomUUID } from "node:crypto";
import { ScriptedPeer, until } from "./peer.mjs";

const { RTCPeerConnection, nonstandard: { RTCAudioSource, RTCAudioSink } } = wrtc;

// The optional audio test also negotiates WebRTC and sends real Opus
// packets through the native app. The transcripts remain scripted.
export class AudioPeer extends ScriptedPeer {
  get open() { return this.channel?.readyState === "open"; }
  peer = new RTCPeerConnection({ iceServers: [] });
  source = new RTCAudioSource();
  track = this.source.createTrack();
  incoming = 0;
  sent = 0;
  speech = Buffer.alloc(0);
  position = 0;
  async answer({ session, transport }) {
    this.admit(session, transport);
    const channel = this.channel = this.peer.createDataChannel("oai-events", { negotiated: true, id: transport.dcid });
    channel.onmessage = ({ data }) => {
      if (channel.readyState !== "open") return;
      this.receive(data);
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
  close() {
    if (this.channel) this.channel.onmessage = this.channel.onopen = null;
    clearInterval(this.clock);
    this.sink?.stop();
    this.track.stop();
    this.channel?.close();
    this.peer.close();
  }
}
