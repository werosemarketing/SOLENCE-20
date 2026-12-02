import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { transformSync } from "esbuild";

const compiled = transformSync(readFileSync("client/lib/live-transport.ts", "utf8"), {
  loader: "ts", format: "cjs",
}).code;

async function setup(permissionDenied = false) {
  const events: any[] = [];
  const microphone = { enabled: true, stopped: false, stop() { this.stopped = true; } };
  const stream = { getTracks: () => [microphone], getAudioTracks: () => [microphone] };
  class Target {
    handlers = new Map<string, ((event: any) => void)[]>();
    addEventListener(type: string, handler: (event: any) => void) {
      this.handlers.set(type, [...this.handlers.get(type) ?? [], handler]);
    }
    emit(type: string, event = {}) { this.handlers.get(type)?.forEach(fn => fn(event)); }
  }
  const channel = Object.assign(new Target(), { closed: false, close() { this.closed = true; } });
  let peer: any;
  class Peer extends Target {
    closed = false;
    connectionState = "new";
    constructor() { super(); peer = this; }
    createDataChannel() { return channel; }
    addTrack() {}
    async createOffer() { return { sdp: "v=0\r\n" }; }
    async setLocalDescription() {}
    async setRemoteDescription() {}
    close() { this.closed = true; }
  }
  const audio = {
    autoplay: false, srcObject: null, played: false, removed: false,
    async play() { this.played = true; },
    pause() { this.played = false; },
    remove() { this.removed = true; },
  };
  const module = { exports: {} as any };
  runInNewContext(compiled, {
    module, exports: module.exports, window: {}, RTCPeerConnection: Peer,
    Error, MediaStream: class {},
    document: { createElement: () => audio },
    navigator: { mediaDevices: { getUserMedia: async () => {
      if (permissionDenied) throw Object.assign(new Error("Denied"), { name: "NotAllowedError" });
      return stream;
    } } },
  });
  const transport = await module.exports.createLiveTransport({
    event: (event: unknown) => events.push(event),
    disconnected: () => events.push({ type: "disconnected" }),
  });
  return { transport, peer, channel, audio, microphone, events };
}

test("browser realtime plays remote audio, exposes mute, and releases the microphone on hangup", async () => {
  const app = await setup();
  assert.equal(await app.transport.offer(), "v=0\r\n");
  await app.transport.answer("v=0\r\n");
  app.peer.emit("track", { streams: [{}] });
  await Promise.resolve();
  assert.equal(app.audio.played, true);
  app.transport.mute(true);
  assert.equal(app.microphone.enabled, false);
  app.transport.mute(false);
  assert.equal(app.microphone.enabled, true);
  app.channel.emit("message", { data: '{"type":"response.done"}' });
  assert.equal(app.events[0].type, "response.done");
  app.transport.close();
  app.transport.close();
  assert.equal(app.microphone.stopped, true);
  assert.equal(app.audio.srcObject, null);
  assert.equal(app.peer.closed, true);
  assert.equal(app.channel.closed, true);
  app.peer.emit("track", { streams: [{}] });
  assert.equal(app.audio.played, false, "late events cannot reactivate playback");
});

test("browser microphone denial is actionable and closes the connection", async () => {
  const app = await setup(true);
  await assert.rejects(app.transport.offer(), /Microphone permission is needed/);
  assert.equal(app.peer.closed, true);
  assert.equal(app.channel.closed, true);
});

test("cancelling browser permission setup stops any microphone acquired afterward", async () => {
  const app = await setup();
  app.transport.close();
  await assert.rejects(app.transport.offer(), /Call cancelled/);
  assert.equal(app.microphone.stopped, true);
});
