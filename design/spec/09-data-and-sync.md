# Data, migration, sync

## 0. Fix this before anything else
Checked against `extensions/sidebar/src/sync.ts` at `c1af62f` by running its own functions: if a client
pulls a row of a kind it does not know, `nextBase` records it, and on the next push `localChanges` sees no
local item for it and sends it back as **deleted**. Any new kind of synced data would be erased by a
machine still running today's build.

```
pull:  { kind: "meta", id: "abc", ... }
next push: [{ "kind": "meta", "id": "abc", "deleted": true, ... }]
```

Required:
1. Rows of unknown kinds are ignored by apply and base logic and are never tombstoned.
2. A test reproducing the case above, expecting no changes pushed.
3. Release it and install it on **every** machine before any build writes a new kind.
4. Check that the Soros server accepts and returns a new kind. Its code is not in this repo; ask the owner.

Do not smuggle metadata inside the bookmark rows instead: older clients would overwrite it.

## 1. The library is Chromium's bookmarks
Use `chrome.bookmarks` as the store, so Chromium's own features, imports and the current sync keep working.

| Library | Bookmarks |
| --- | --- |
| Group | folder, found under the Bookmarks bar or Other bookmarks |
| Page | bookmark |
| Unsorted | loose bookmarks directly under either root |
| Archive | one folder under Other bookmarks, marked by `role: "archive"` in meta, not by its name |
| New top-level group | folder under Other bookmarks |

Existing bookmarks are not moved or renamed. If sync produces two Archive folders, merge them.

## 2. Metadata
Chromium keeps no custom fields. Store them beside, in `chrome.storage.local` under
`strata.library.meta`:

```ts
type Meta = {
  note?: string
  color?: GroupColor          // folders
  opens?: number
  lastOpenedAt?: number
  trackedSince?: number       // when Strata began counting
  keptAt?: number             // Tidy "Keep"
  until?: string              // YYYY-MM-DD
  brokenAt?: number
  archivedFrom?: string[]     // folder path to restore to
  noTidy?: boolean
  role?: "archive"
}
type MetaStore = Record<StableId, Meta>
```

- Key by a stable ID, not the local bookmark ID (it differs between machines). The sync `map` already
  does this; assign the IDs even when sync is off.
- When first sync adopts an existing remote bookmark, re-key its metadata.
- Undoing a delete reuses the old stable ID.
- Write opens at most once a day per bookmark.
- Folder colour: a stored colour, else derived from the name so it is stable.
- Thumbnails (IndexedDB), site rules and Tune settings stay on the machine in this version.
- The background worker is the only writer, as today.

## 3. Saved groups move into the library
Today `State.saved` holds snapshots. One time:
1. If sync is on, sync first.
2. Write a backup of `State.saved` under a new storage key and keep it.
3. For each, create folders mirroring its tree and a bookmark per tab (custom title wins). Keep colour in
   meta. Merge into an existing folder with the same path, adding only missing addresses.
4. Mark migrated. Running it twice must change nothing.
5. Stop reading `saved`; "Save group" now writes folders.

Decide what happens to the synced `group` rows: they must not come back as duplicates from a second
machine. Migrate by the saved group's ID so both machines produce one folder, and test with two
simulated clients. If that cannot be made reliable, stop and ask.

## 4. Live groups and library groups
A live group may be linked to a folder (`folderId` on the group; otherwise match by name path).
- Renaming or recolouring either updates the other.
- Closing or deleting the live group leaves the folder.
- "Save group" adds missing addresses and never removes any.
- Deleting the folder just unlinks the live group.

## 5. Workspaces
Each workspace is a Chromium profile with its own bookmarks, and each syncs its own library: the request
names the workspace (`workspace`, "" for the first one) and Soros keeps them apart. A Soros server that
predates this does not echo `workspace` back; the sidebar then stops before pushing anything, so libraries
never mix.

## Tests
- Unit tests (`extensions/sidebar/test/sync.test.ts`) cover merging, tombstones, unknown kinds and order.
- `extensions/e2e/sync.spec.ts` runs two real browsers against a real Soros server: a first sync that merges
  a page both already had, a rename and a delete going across, and a quiet round after. It is opt-in
  (`SOROS_TEST_URL`, `SOROS_TEST_TOKEN`; see the file) and was first run, and passed, on 16 Dec 2026 against
  a throwaway Soros core. It runs without Strata's patches, so it covers only the first workspace ("").

## 6. New permissions
`contextMenus`, `activeTab`, `webNavigation`, host access for `https://duckduckgo.com/*`,
`chrome_url_overrides.bookmarks`, and `sessions` for Undo and "Reopen closed tab".
Add each only in the milestone that uses it.
