OFFLINEWAVE — MILESTONE 7: DEVICE FOLDERS & PLAYLIST FOLDERS

This package adds:
- Settings > Storage & folders.
- Optional device-folder selection using the browser File System Access API.
- Automatic copy of new downloads to OfflineWave/Library when permission is available.
- A named folder for each custom playlist, containing copies of its songs.
- A manual sync for songs/playlists already in the app.
- Safe disconnect behavior: disconnecting never deletes exported files.
- Existing OPFS audio remains the playback source; no server/account/subscription is needed for playback.

INSTALL
1. Extract the ZIP into G:\Projects\music-app so the milestone7 folder is
   located at G:\Projects\music-app\milestone7.
2. Open CMD in the project folder and run:

   cd /d G:\Projects\music-app
   node milestone7/apply-milestone-7.mjs

4. The script creates .milestone7-backup copies of the four existing source files
   before changing them. It checks expected source sections before applying changes.
5. Run:

   npm run lint
   npm run build

6. Start the app with npm run dev, open Settings, and choose a folder. Choose a
   parent folder such as Music; the app creates Music/OfflineWave/Library and
   Music/OfflineWave/Playlists.
7. Click “Sync existing library and playlists” once to export music already
   downloaded. New downloads are copied automatically while folder permission
   remains available.

IMPORTANT
- This implementation is designed for browsers that support showDirectoryPicker,
  especially desktop Chrome and Edge. Other browsers/devices continue to use
  app-managed offline storage.
- Browser permission may need to be reconnected after restart or revocation.
- Playlist folders contain duplicate copies and therefore use additional disk space.
- Disconnect does not delete external files. Deleting a playlist removes only the
  app-tracked song copies inside that playlist folder; untracked files are preserved.
- If a playlist folder contains other files, the app will leave the folder in place
  rather than recursively deleting user content.
- Keep a separate backup of important music. Browser storage can be cleared by the
  user or operating system; exported files are independent copies.
- The package does not change the download backend, online search, Spotify import,
  or PWA caching behavior.
