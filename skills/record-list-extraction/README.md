# record-list-extraction skill

A Claude skill for revision lists, szlachta lists and household lists: one list becomes one `save_family_group` call. It needs the Ancstra connector. It holds no URLs: Claude gets those from the `get_research_links` tool.

## Install in the Claude app

1. Zip this folder, keeping the folder as the top level of the zip:

   ```bash
   cd skills && zip -r record-list-extraction.zip record-list-extraction
   ```

2. In the Claude app, go to Settings → Capabilities → Skills and upload `record-list-extraction.zip`.
3. Turn the skill on. Make sure the Ancstra connector is also connected.

Update the skill by uploading a new zip. Test prompts are in `tests.md`.

See also: [the other Ancstra skills](../README.md).
