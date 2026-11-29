// Where the shared art lives - the FBX clips, GLB props and textures that sit
// in Editor/IKRig rather than next to this file.
//
// Always read from beside the page, '../', GitHub Pages included: it publishes
// the whole repository, so Editor/IKRig is there at the same relative path.
//
// The published game used to fetch them from raw.githubusercontent.com, which
// is rate limited: it answers 429 after enough requests (a character is 35+
// clip files, and every reload and every spare enemy asks again). The refused
// clips left the character standing in its T-pose, unplayable.
//
// Serve for local development with the root ONE LEVEL UP from this folder:
//     cd Editor/IKRig && python -m http.server 8123
//     http://localhost:8123/ProjectFiles/ClimbGame.html
// Started inside ProjectFiles instead, '../' climbs above the server root and
// every asset 404s - set window.assetBase before the module loads to point
// somewhere else if that is the layout you want.
const REMOTE = 'https://raw.githubusercontent.com/XYremesher/CustomGizmo/main/Editor/IKRig/';

export const ASSET_BASE = (typeof window !== 'undefined' && window.assetBase) ? window.assetBase : '../';

// The published copy, for anything that genuinely wants it regardless of where
// it is running.
export const ASSET_BASE_REMOTE = REMOTE;
