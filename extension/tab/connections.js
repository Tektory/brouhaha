// In the Google Meet page: reports the call's audio connections to google.js. Listens to nothing.
(() => {
  const Original = window.RTCPeerConnection;
  if (!Original) return;
  window.RTCPeerConnection = new Proxy(Original, {
    construct(target, args, newTarget) {
      const connection = Reflect.construct(target, args, newTarget);
      document.dispatchEvent(new CustomEvent("brouhaha-connection", { detail: connection }));
      return connection;
    },
  });
})();
