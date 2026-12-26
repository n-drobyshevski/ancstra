import { tool } from 'ai';
import { z } from 'zod/v3';
import { PageError, readPage } from '@ancstra/research/read-page';

const MAX_TEXT = 10_000;

const REASONS: Record<PageError['problem'], string> = {
  not_public: 'This address is not a public web page.',
  no_answer: 'The site did not answer.',
  refused: 'The site does not let programs read this page. Ask the user to paste the text.',
  not_a_page: 'This is a file, not a web page. Ask the user to paste the text.',
  no_text: 'The page has no readable text. Ask the user to paste it.',
};

/** Read a public web page for the assistant. */
export function createScrapeUrlTool(read: typeof readPage = readPage) {
  return tool({
    description: 'Read the title and the text of a public web page for genealogy research',
    inputSchema: z.object({ url: z.string().url().describe('The address of the page') }),
    execute: async ({ url }) => {
      try {
        const page = await read(url);
        return { title: page.title, description: page.description, text: page.text.slice(0, MAX_TEXT) };
      } catch (err) {
        return { error: err instanceof PageError ? REASONS[err.problem] : 'The page could not be read.' };
      }
    },
  });
}
