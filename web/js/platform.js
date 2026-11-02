// platform.js — rozpoznaje, czy strona działa w natywnej aplikacji (Capacitor), czy w zwykłej przeglądarce.
// native.js (natywny Bluetooth, usługa w tle) ładujemy tylko w aplikacji; w przeglądarce nie jest potrzebny.
export const isNative = () => !!globalThis.Capacitor?.isNativePlatform?.();

export async function loadNative() {
  if (!isNative()) return null;
  try { return await import("./native.js"); } catch (e) { console.error("native.js", e); return null; }
}
