// Shared app context so UI modules can call each other without circular imports.
export const app = {
  galaxy: null,          // Galaxy renderer
  view: 'galaxy',        // galaxy | log | search | settings
  show: (view) => {},
  openNote: (id, opts) => {},
  closeEditor: () => {},
  select: (id, opts) => {},   // select a note in the galaxy and show its preview
  locate: (id) => {},         // switch to galaxy and fly to a note
  capture: (opts) => {},
  refreshChrome: () => {},
};
