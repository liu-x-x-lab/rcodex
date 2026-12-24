const { contextBridge, ipcRenderer: ipc } = require("electron");

const IPC_CHANNELS = Object.freeze({
  DISMISS_TITLEBAR_MENU: "desktop:dismiss-titlebar-menu",
  GET_TITLEBAR_MENU_STATE: "desktop:get-titlebar-menu-state",
  RESIZE_TITLEBAR_MENU: "desktop:resize-titlebar-menu",
  RUN_TITLEBAR_MENU_ACTION: "desktop:run-titlebar-menu-action",
});

contextBridge.exposeInMainWorld("rcodexMenu", Object.freeze({
  onRefresh: (callback) => {
    const refresh = () => callback();
    ipc.on("desktop:menu-refresh", refresh);
    return () => ipc.removeListener("desktop:menu-refresh", refresh);
  },
  platform: process.platform,
  getState: () => ipc.invoke(IPC_CHANNELS.GET_TITLEBAR_MENU_STATE),
  runAction: (action, gatewayId) => (
    ipc.invoke(IPC_CHANNELS.RUN_TITLEBAR_MENU_ACTION, action, gatewayId)
  ),
  resize: (height) => ipc.send(IPC_CHANNELS.RESIZE_TITLEBAR_MENU, height),
  dismiss: () => ipc.send(IPC_CHANNELS.DISMISS_TITLEBAR_MENU),
}));
