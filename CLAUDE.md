# Gotchas

- Files that `npm test` imports run under Node's type stripping: no constructor parameter properties (`constructor(private x)`), use plain fields.
- Journal sync: after applying a merge locally, save the new base before uploading. Otherwise a failed upload re-merges the same clash and nests "Other version" blocks.
- `useJournal` keeps its own copy of the journal and writes it all back on save. Anything else that changes journals (sync) must go through its merge-on-save, or edits get reverted.
- Never delete a device's own file bytes because of a remote change. Only delete them when the whole journal is deleted.
