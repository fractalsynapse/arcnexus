export const recordID = /^[a-z0-9][a-z0-9-]*$/;
export type GuideKind = 'goals' | 'objectives';
export {
  fileSummaries as guideSummaries,
  fileDocument as guideFile,
  fileHistory as guideHistory,
  fileDifference as guideDifference,
  type FileEntry as Guide,
  type FileCollection as GuideCollection,
  type FileDocument as GuideFile,
  type FileHistory as GuideHistory,
  type FileRevision as GuideRevision,
  type FileDifference as GuideDifference,
} from '../../data/src/file-data.js';
