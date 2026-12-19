/**
 * @file state.ts - System View Global State & Getter References
 */

let globalSystemInfoGetter: (() => any) | null = null;
let globalUsbGetter: (() => any[]) | null = null;
let globalSecurityGetter: (() => any) | null = null;

export function setSystemGetters(
  getSystemInfoFn?: () => any,
  getUsbDevicesFn?: () => any[],
  getSecurityInfoFn?: () => any
): void {
  if (getSystemInfoFn) globalSystemInfoGetter = getSystemInfoFn;
  if (getUsbDevicesFn) globalUsbGetter = getUsbDevicesFn;
  if (getSecurityInfoFn) globalSecurityGetter = getSecurityInfoFn;
}

export function getGlobalSystemInfoGetter(): (() => any) | null {
  return globalSystemInfoGetter;
}

export function getGlobalUsbGetter(): (() => any[]) | null {
  return globalUsbGetter;
}

export function getGlobalSecurityGetter(): (() => any) | null {
  return globalSecurityGetter;
}
