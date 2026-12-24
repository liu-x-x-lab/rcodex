const { contextBridge, ipcRenderer: ipc } = require("electron");

const IPC_CHANNELS = Object.freeze({
  GET_TITLEBAR_STATE: "desktop:get-titlebar-state",
  TOGGLE_TITLEBAR_MENU: "desktop:toggle-titlebar-menu",
});

const IPC_EVENTS = Object.freeze({
  TITLEBAR_STATE_CHANGED: "desktop:titlebar-state-changed",
});

contextBridge.exposeInMainWorld("rcodexTitlebar", Object.freeze({
  platform: process.platform,
  getTitlebarState: () => ipc.invoke(IPC_CHANNELS.GET_TITLEBAR_STATE),
  toggleMenu: () => ipc.send(IPC_CHANNELS.TOGGLE_TITLEBAR_MENU),
  onTitlebarStateChanged: (callback) => {
    const listener = (_event, state) => callback(state);
    ipc.on(IPC_EVENTS.TITLEBAR_STATE_CHANGED, listener);
    return () => ipc.removeListener(IPC_EVENTS.TITLEBAR_STATE_CHANGED, listener);
  },
}));
