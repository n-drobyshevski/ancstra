# ancstra-genealogy skill

A Claude skill for genealogy research with the Ancstra connector. It teaches Claude how to handle Cyrillic, Polish, Lithuanian and Yiddish name forms, which Eastern European source answers which question, and how to record evidence. It needs the Ancstra connector; it does not hold any URLs (Claude gets those from the `get_research_links` tool).

## Install in the Claude app

1. Zip this folder, keeping the folder as the top level of the zip:

   ```bash
   cd skills && zip -r ancstra-genealogy.zip ancstra-genealogy
   ```

2. In the Claude app, go to Settings → Capabilities → Skills and upload `ancstra-genealogy.zip`.
3. Turn the skill on. Make sure the Ancstra connector is also connected.

Update the skill by uploading a new zip.

Neighbouring skills: research-question, factsheet-builder, evidence-review, record-list-extraction, archive-request (see `../README.md`). It also holds a Gomel region reference in `reference/gomel-region.md`, with citations.

See also: [research links](../../docs/research/sources.md).
