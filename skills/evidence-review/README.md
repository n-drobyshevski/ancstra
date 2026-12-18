# evidence-review skill

A Claude skill that re-checks saved evidence: rereads excerpts, looks for contrary evidence, checks independence and names the weakest link. It needs the Ancstra connector. It holds no URLs: Claude gets those from the `get_research_links` tool.

## Install in the Claude app

1. Zip this folder, keeping the folder as the top level of the zip:

   ```bash
   cd skills && zip -r evidence-review.zip evidence-review
   ```

2. In the Claude app, go to Settings → Capabilities → Skills and upload `evidence-review.zip`.
3. Turn the skill on. Make sure the Ancstra connector is also connected.

Update the skill by uploading a new zip. Test prompts are in `tests.md`.

See also: [the other Ancstra skills](../README.md).
