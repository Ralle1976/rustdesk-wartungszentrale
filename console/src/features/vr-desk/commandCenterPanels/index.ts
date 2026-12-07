// The panels of the command center, split by panel. The scene and the tests keep this path as their one address:
// every name the single file of the past exported is exported from here.
export * from './center';
export * from './desk';
export * from './left';
export * from './regions';
export * from './right';
export { ENTER_KEY } from '../keyboard';
export { PANEL_TEX, paintStudioFloor, type CommandCenterRenderModel, type PanelRegions } from './shared';
