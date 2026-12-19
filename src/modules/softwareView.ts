/**
 * @file softwareView.ts - Software & Program Inventory View Facade
 */

// Explicit Public API Re-exports
export {
  filterSoftwareList,
  sortSoftwareList,
  calculateContextMenuPosition,
} from "./software/sorter";
export {
  getAllSoftware,
  setAllSoftware,
  getTbody,
  getCountBadge,
  fetchInstalledSoftware,
} from "./software/loader";
export {
  renderSoftwareList,
  getSelectedSoftware,
  setSelectedSoftware,
  showContextMenu,
} from "./software/renderer";
export {
  initializeSoftwareView,
  loadSoftwareList,
  getSoftwareSortCol,
  isSoftwareSortAsc,
} from "./software/controls";
