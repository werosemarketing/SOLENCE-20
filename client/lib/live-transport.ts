export type LiveTransport = {
  offer: () => Promise<string>;
  answer: (sdp: string) => Promise<void>;
  mute: (muted: boolean) => void;
  close: () => void;
};
export type LiveTransportEvents = {
  event: (event: Record<string, any>) => void;
  disconnected: () => void;
};

export async function createLiveTransport(events: LiveTransportEvents): Promise<LiveTransport> {
  if (typeof window === "undefined" || !navigator.mediaDevices?.getUserMedia ||
      typeof RTCPeerConnection === "undefined") {
    throw new Error("This browser does not support live audio. Use an up-to-date browser over HTTPS or the Solence app.");
  }
  const peer = new RTCPeerConnection();
  const channel = peer.createDataChannel("oai-events");
  const audio = document.createElement("audio");
  audio.autoplay = true;
  let stream: MediaStream | undefined;
  let closed = false;
  const close = () => {
    if (closed) return;
    closed = true;
    stream?.getTracks().forEach(track => track.stop());
    audio.pause();
    audio.srcObject = null;
    audio.remove();
    channel.close();
    peer.close();
  };
  channel.addEventListener("message", event => {
    if (closed) return;
    try { events.event(JSON.parse(String(event.data))); } catch { /* Ignore malformed provider events. */ }
  });
  channel.addEventListener("close", () => { if (!closed) events.disconnected(); });
  peer.addEventListener("connectionstatechange", () => {
    if (!closed && ["failed", "disconnected"].includes(peer.connectionState)) events.disconnected();
  });
  peer.addEventListener("track", event => {
    if (closed) return;
    audio.srcObject = event.streams[0] ?? new MediaStream([event.track]);
    void audio.play().catch(() => { if (!closed) events.event({ type: "solence.audio_error" }); });
  });
  return {
    offer: async () => {
      try {
        stream = await navigator.mediaDevices.getUserMedia({ audio: true, video: false });
        if (closed) { stream.getTracks().forEach(track => track.stop()); throw new Error("Call cancelled."); }
        stream.getAudioTracks().forEach(track => peer.addTrack(track, stream!));
        const offer = await peer.createOffer();
        await peer.setLocalDescription(offer);
        if (closed || !offer.sdp) throw new Error("Could not create an audio connection.");
        return offer.sdp;
      } catch (error) {
        close();
        if (error instanceof Error && error.name === "NotAllowedError") {
          throw new Error("Microphone permission is needed. Allow microphone access in your browser's site settings.");
        }
        throw error;
      }
    },
    answer: async sdp => {
      if (closed) throw new Error("Call cancelled.");
      await peer.setRemoteDescription({ type: "answer", sdp });
      if (closed) throw new Error("Call cancelled.");
    },
    mute: muted => stream?.getAudioTracks().forEach(track => { track.enabled = !muted; }),
    close,
  };
}
