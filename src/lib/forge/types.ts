export type ForgeModel = {
  id: string;
  downloads: number;
  likes: number;
  license: string;
  params: number | null;
};

export type MachineRow = {
  id: string;
  name: string;
  stepsPerSec: number;
};

export type VersionRow = {
  id: string;
  baseId: string;
  baseParams: number;
  name: string;
  remembered: number;
  total: number;
  steps: number;
};

export type ModelFile = {
  name: string;
  bytes: number;
  url: string;
};
