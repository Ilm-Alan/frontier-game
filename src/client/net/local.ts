import { assetUrl } from "../../engine/assets";
import type { StartLocal } from "../../offline/storage";

/** Only the gameplay frames use the port. The worker reports startup and disk failures separately. */
class LocalLink {
  readyState: number = WebSocket.OPEN;
  onopen: (() => void) | null = null;
  onmessage: ((event: MessageEvent) => void) | null = null;
  onclose: (() => void) | null = null;
  readonly stopped = Promise.withResolvers<boolean>();
  constructor(readonly port: MessagePort) {}
  connect() {
    this.port.onmessage = event => this.onmessage?.(event);
    queueMicrotask(() => this.onopen?.());
  }
  send(text: string) { this.port.postMessage(text); }
  close() {
    if (this.readyState !== WebSocket.OPEN) return;
    this.readyState = WebSocket.CLOSING;
    this.port.postMessage(null);
  }
}

export let localLink: LocalLink | null = null;

export async function startLocal(start: StartLocal) {
  const path = new URL(assetUrl("world.js"), location.href).pathname;
  const worker = new Worker(path.slice(path.lastIndexOf("/assets/")), { type: "module" });
  const channel = new MessageChannel();
  const link = new LocalLink(channel.port1);
  const opened = Promise.withResolvers<string | null>();
  function finish(saved: boolean) {
    worker.terminate();
    channel.port1.close();
    opened.reject(new Error("Offline game failed"));
    link.stopped.resolve(saved);
    link.readyState = WebSocket.CLOSED;
    link.onclose?.();
    if (localLink === link) localLink = null;
  }
  worker.onerror = event => {
    console.error("Offline world:", event.message, event.filename, event.lineno);
    finish(false);
  };
  worker.onmessage = ({ data }) => {
    if (data.ready) {
      localLink = link;
      opened.resolve(data.ready);
    } else {
      if (data.busy) opened.resolve(null);
      finish(!!data.stopped);
    }
  };
  worker.postMessage(start, [channel.port2]);
  return opened.promise;
}
