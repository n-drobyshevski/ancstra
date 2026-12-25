# factsheet-builder skill

A Claude skill that turns one source into factsheets: one person per factsheet, one claim per fact, each with a quote, and a review before ready. It needs the Ancstra connector. It holds no URLs: Claude gets those from the `get_research_links` tool.

## Install in the Claude app

1. Zip this folder, keeping the folder as the top level of the zip:

   ```bash
   cd skills && zip -r factsheet-builder.zip factsheet-builder
   ```

2. In the Claude app, go to Settings → Capabilities → Skills and upload `factsheet-builder.zip`.
3. Turn the skill on. Make sure the Ancstra connector is also connected.

Update the skill by uploading a new zip. Test prompts are in `tests.md`.

See also: [the other Ancstra skills](../README.md).
