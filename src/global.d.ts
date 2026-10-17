// window.octa is the preload bridge (electron/preload.js). The mapped type
// turns the JS object literal's type into a closed one, so a misspelled
// method is an error.
type OctaBridge = import('../electron/preload.js').OctaBridge;
interface Window {
  octa: { [K in keyof OctaBridge]: OctaBridge[K] };
}
