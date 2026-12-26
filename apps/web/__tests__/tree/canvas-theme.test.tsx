// @vitest-environment node
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ReactFlow } from '@xyflow/react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

const css = readFileSync(join(process.cwd(), 'app/globals.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');

/** Selectors of the rules that set the page's color tokens. */
const tokenScopes = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)]
  .filter(([, , body]) => /--(background|card|group-sky):/.test(body))
  .flatMap(([, selector]) => selector.split(',').map((s) => s.trim()));

describe('canvas theme', () => {
  it('reads the token scopes from globals.css', () => {
    expect(tokenScopes).toEqual(expect.arrayContaining([':root', '.dark', '.always-light']));
  });

  it('no class React Flow puts on a canvas switches the theme inside it', () => {
    const classes = /class="(react-flow [^"]*)"/.exec(renderToStaticMarkup(<ReactFlow nodes={[]} edges={[]} />))![1].split(' ');
    expect(classes).toContain('light');
    expect(tokenScopes.filter((s) => classes.includes(s.slice(1)))).toEqual([]);
  });
});
