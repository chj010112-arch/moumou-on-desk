'use strict';

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('moumouPanel', {
  getSnapshot: () => ipcRenderer.invoke('panel:snapshot'),
  previewState: (state, message) => ipcRenderer.invoke('panel:preview-state', { state, message }),
  sendBubble: (payload) => ipcRenderer.invoke('panel:send-bubble', payload),
  updatePrefs: (patch) => ipcRenderer.invoke('panel:update-prefs', patch),
  clearSessions: () => ipcRenderer.invoke('panel:clear-sessions'),
  removeSession: (key) => ipcRenderer.invoke('panel:remove-session', key),
  toggleMiniMode: () => ipcRenderer.invoke('panel:toggle-mini'),
  resetPosition: () => ipcRenderer.invoke('panel:reset-position'),
  pickGlbModel: () => ipcRenderer.invoke('panel:pick-glb'),
  clearGlbModel: () => ipcRenderer.invoke('panel:clear-glb'),
  testAistore: (baseUrl) => ipcRenderer.invoke('panel:aistore-test', baseUrl),
  openAistore: () => ipcRenderer.invoke('panel:aistore-open'),
  logoutAistore: () => ipcRenderer.invoke('panel:aistore-logout'),
  pollAistoreUnread: () => ipcRenderer.invoke('panel:aistore-poll'),
  getAgentIntegrations: () => ipcRenderer.invoke('panel:agents-status'),
  installAgentIntegration: (agentId) => ipcRenderer.invoke('panel:agents-install', agentId),
  uninstallAgentIntegration: (agentId) => ipcRenderer.invoke('panel:agents-uninstall', agentId),
  testAgentIntegration: (agentId) => ipcRenderer.invoke('panel:agents-test', agentId),
  startMeetingMode: (minutes) => ipcRenderer.invoke('panel:meeting-mode', minutes),
  onUpdate: (handler) => {
    const wrapped = (_event, payload) => handler(payload);
    ipcRenderer.on('panel:update', wrapped);
    return () => ipcRenderer.removeListener('panel:update', wrapped);
  },
});
