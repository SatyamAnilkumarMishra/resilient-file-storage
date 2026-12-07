const API_BASE = '/api';
const DEFAULT_CHUNK_SIZE = 5 * 1024 * 1024;
const MAX_PARALLEL_UPLOADS = 3;
const MAX_PART_RETRIES = 3;

const state = {
  token: sessionStorage.getItem('auth_token') || null,
  user: null,
  selectedFile: null,
  fileHash: null,
  uploadId: null,
  totalChunks: 0,
  chunkSizeBytes: DEFAULT_CHUNK_SIZE,
  chunkUrls: [],
  chunkStates: [],
  chunkEtags: [],
  activeXhrs: new Map(),
  activeWorkers: 0,
  bytesUploaded: 0,
  startTime: null,
  isUploading: false,
  isDropSimulated: false,
  isCanceled: false,
};

const ELEMENT_IDS = [
  'authPanel',
  'uploaderPanel',
  'userEmailDisplay',
  'signOutBtn',
  'authForm',
  'emailInput',
  'passwordInput',
  'signInSubmitBtn',
  'registerSubmitBtn',
  'authError',
  'dropzone',
  'chooseFileBtn',
  'fileInput',
  'fileInfoSection',
  'infoFileName',
  'infoFileSize',
  'infoContentType',
  'infoFileHash',
  'infoTotalChunks',
  'dedupNotice',
  'resumePrompt',
  'resumePromptBtn',
  'discardPromptBtn',
  'errorNotice',
  'startBtn',
  'dropBtn',
  'resumeBtn',
  'cancelBtn',
  'progressSection',
  'progressText',
  'progressPercent',
  'progressBarFill',
  'bytesStats',
  'speedStats',
  'etaStats',
  'chunkMapSection',
  'chunkGrid',
  'activityLog',
  'clearLogBtn',
];

const elements = Object.fromEntries(
  ELEMENT_IDS.map((id) => [id, document.getElementById(id)])
);
