'use strict';

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('moumouPet', {
  getBootstrap: () => ipcRenderer.invoke('pet:bootstrap'),
  setClickThrough: (ignore) => ipcRenderer.send('pet:set-click-through', Boolean(ignore)),
  startDrag: () => ipcRenderer.send('pet:drag-start'),
  moveDrag: () => ipcRenderer.send('pet:drag-move'),
  endDrag: () => ipcRenderer.send('pet:drag-end'),
  clickPet: () => ipcRenderer.send('pet:click'),
  dblClickPet: () => ipcRenderer.send('pet:dblclick'),
  openContextMenu: () => ipcRenderer.send('pet:context-menu'),
  dismissBubble: () => ipcRenderer.send('pet:dismiss-bubble'),
  clickBubble: (action) => ipcRenderer.send('pet:bubble-click', action),
  setMiniHover: (hovered) => ipcRenderer.send('pet:mini-hover', Boolean(hovered)),
  onUpdate: (handler) => {
    const wrapped = (_event, payload) => handler(payload);
    ipcRenderer.on('pet:update', wrapped);
    return () => ipcRenderer.removeListener('pet:update', wrapped);
  },
  onCursorHint: (handler) => {
    const wrapped = (_event, payload) => handler(payload);
    ipcRenderer.on('pet:cursor', wrapped);
    return () => ipcRenderer.removeListener('pet:cursor', wrapped);
  },
  onDragVelocity: (handler) => {
    const wrapped = (_event, payload) => handler(payload);
    ipcRenderer.on('pet:drag-vel', wrapped);
    return () => ipcRenderer.removeListener('pet:drag-vel', wrapped);
  },
});
