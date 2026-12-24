const { contextBridge, ipcRenderer: ipc } = require("electron");

const IPC_CHANNELS = Object.freeze({
  ACTIVATE_GATEWAY: "desktop:activate-gateway",
  CLOSE_SPACE_MODAL: "desktop:close-space-modal",
  GET_GATEWAY_STATE: "desktop:get-gateway-state",
  REMOVE_GATEWAY: "desktop:remove-gateway",
  TEST_GATEWAY: "desktop:test-gateway",
  SAVE_GATEWAY: "desktop:save-gateway",
});

const IPC_EVENTS = Object.freeze({
  BEGIN_NEW_GATEWAY: "desktop:begin-new-gateway",
});

contextBridge.exposeInMainWorld("rcodexDesktop", Object.freeze({
  getGatewayState: () => ipc.invoke(IPC_CHANNELS.GET_GATEWAY_STATE),
  testGateway: (value) => ipc.invoke(IPC_CHANNELS.TEST_GATEWAY, value),
  saveGateway: (value) => ipc.invoke(IPC_CHANNELS.SAVE_GATEWAY, value),
  activateGateway: (id) => ipc.invoke(IPC_CHANNELS.ACTIVATE_GATEWAY, id),
  closeSpaceModal: () => ipc.invoke(IPC_CHANNELS.CLOSE_SPACE_MODAL),
  removeGateway: (id) => ipc.invoke(IPC_CHANNELS.REMOVE_GATEWAY, id),
  onBeginNewGateway: (callback) => {
    const listener = (_event, id) => callback(id);
    ipc.on(IPC_EVENTS.BEGIN_NEW_GATEWAY, listener);
    return () => ipc.removeListener(IPC_EVENTS.BEGIN_NEW_GATEWAY, listener);
  },
}));
