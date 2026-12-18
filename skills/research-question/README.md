# research-question skill

A Claude skill that owns the research workflow: a testable question, a thread, a plan, logged searches, a stop rule and a written answer with its reliability. It needs the Ancstra connector. It holds no URLs: Claude gets those from the `get_research_links` tool.

## Install in the Claude app

1. Zip this folder, keeping the folder as the top level of the zip:

   ```bash
   cd skills && zip -r research-question.zip research-question
   ```

2. In the Claude app, go to Settings → Capabilities → Skills and upload `research-question.zip`.
3. Turn the skill on. Make sure the Ancstra connector is also connected.

Update the skill by uploading a new zip. Test prompts are in `tests.md`.

See also: [the other Ancstra skills](../README.md).
