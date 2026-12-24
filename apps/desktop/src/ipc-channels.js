export const IPC_CHANNELS = Object.freeze({
  ACTIVATE_GATEWAY: "desktop:activate-gateway",
  CLOSE_SPACE_MODAL: "desktop:close-space-modal",
  CONSOLE_THEME_CHANGED: "desktop:console-theme-changed",
  DISMISS_TITLEBAR_MENU: "desktop:dismiss-titlebar-menu",
  GET_TITLEBAR_MENU_STATE: "desktop:get-titlebar-menu-state",
  GET_TITLEBAR_STATE: "desktop:get-titlebar-state",
  GET_GATEWAY_STATE: "desktop:get-gateway-state",
  GET_FILE_CAPABILITIES: "desktop:get-file-capabilities",
  OPEN_REMOTE_OR_LOCAL_FILE: "desktop:open-remote-or-local-file",
  REMOVE_GATEWAY: "desktop:remove-gateway",
  RESIZE_TITLEBAR_MENU: "desktop:resize-titlebar-menu",
  RUN_TITLEBAR_MENU_ACTION: "desktop:run-titlebar-menu-action",
  TEST_GATEWAY: "desktop:test-gateway",
  SAVE_GATEWAY: "desktop:save-gateway",
  TOGGLE_TITLEBAR_MENU: "desktop:toggle-titlebar-menu",
});

export const IPC_EVENTS = Object.freeze({
  BEGIN_NEW_GATEWAY: "desktop:begin-new-gateway",
  LOW_POWER_MODE: "desktop:low-power-mode",
  TITLEBAR_STATE_CHANGED: "desktop:titlebar-state-changed",
});
