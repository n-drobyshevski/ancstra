# archive-request skill

A Claude skill that drafts a letter to an archive from a gap in the tree. It only drafts; it never sends. It needs the Ancstra connector. It holds no URLs: Claude gets those from the `get_research_links` tool.

## Install in the Claude app

1. Zip this folder, keeping the folder as the top level of the zip:

   ```bash
   cd skills && zip -r archive-request.zip archive-request
   ```

2. In the Claude app, go to Settings → Capabilities → Skills and upload `archive-request.zip`.
3. Turn the skill on. Make sure the Ancstra connector is also connected.

Update the skill by uploading a new zip. Test prompts are in `tests.md`.

See also: [the other Ancstra skills](../README.md).
