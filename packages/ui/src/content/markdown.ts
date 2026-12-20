import highlight from 'highlight.js/lib/core';
import json from 'highlight.js/lib/languages/json';
import markdown from 'highlight.js/lib/languages/markdown';
import typescript from 'highlight.js/lib/languages/typescript';
import yaml from 'highlight.js/lib/languages/yaml';
import { Marked, Renderer, type Token, type Tokens } from 'marked';
import { displayMessageText, githubTextReferences } from './github-references.js';

for (const [language, definition] of Object.entries({ markdown, json, typescript, yaml }))
  highlight.registerLanguage(language, definition);

function escape(value: string | null | undefined) {
  return (value ?? '').replace(
    /[&<>"']/g,
    (character) =>
      ({
        '&': '&amp;',
        '<': '&lt;',
        '>': '&gt;',
        '"': '&quot;',
        "'": '&#39;',
      })[character]!,
  );
}

function safeLink(url: string) {
  const protocol = URL.parse(url, 'https://arcnexus.invalid')?.protocol;
  return protocol === 'https:' || protocol === 'http:' || protocol === 'mailto:';
}

function link(href: string, label: string, title?: string | null) {
  return safeLink(href)
    ? '<a class="arc-link" target="_blank" rel="noopener noreferrer" href="' +
        escape(href) +
        '" title="' +
        escape(title) +
        '">' +
        label +
        '</a>'
    : label;
}

/** Render Markdown safely with shared Git references in prose and inline code. */
class MarkdownRenderer extends Renderer {
  private insideLink = false;
  private readonly preceding = new WeakMap<Tokens.Codespan, string>();

  /** Resolve bare revisions against the selected repository. */
  constructor(
    private readonly remote?: string,
    private readonly message?: boolean,
  ) {
    super();
  }

  /** Display embedded markup as literal text. */
  override html({ text }: Tokens.HTML | Tokens.Tag) {
    return escape(text);
  }

  /** Link images without silently loading remote resources. */
  override image({ href, text, title }: Tokens.Image) {
    return link(href, escape(text), title);
  }

  /** Keep authored source literal and link revision references in conversational examples. */
  override code({ text, lang }: Tokens.Code) {
    return renderCodeBlock(
      text,
      lang?.trim().split(/\s+/)[0] ?? '',
      this.message ? { remote: this.remote } : undefined,
    );
  }

  /** Preserve the prose context that Markdown separates from inline code. */
  captureInlineContext(token: Token) {
    if (!('tokens' in token) || !Array.isArray(token.tokens)) return;
    let preceding = '';
    for (const inline of token.tokens as Token[]) {
      if (inline.type === 'codespan') this.preceding.set(inline as Tokens.Codespan, preceding);
      preceding += inline.raw;
    }
  }

  /** Keep existing Markdown link targets and avoid generating nested links. */
  override link({ href, tokens, title }: Tokens.Link) {
    this.insideLink = true;
    try {
      return link(href, this.parser.parseInline(tokens), title);
    } finally {
      this.insideLink = false;
    }
  }

  /** Preserve Markdown nesting and run interpolation only on literal prose. */
  override text(token: Tokens.Text | Tokens.Escape) {
    if (token.type !== 'text' || token.tokens?.length) return super.text(token);
    return this.references(token.text, (text) => super.text({ ...token, text }));
  }

  /** Shorten refs inside backticks while retaining normal inline code. */
  override codespan(token: Tokens.Codespan) {
    return this.references(
      token.text,
      (text) => super.codespan({ ...token, text }),
      this.preceding.get(token),
    );
  }

  /** Use the same exact ref recognition as plain messages. */
  private references(value: string, plain: (text: string) => string, preceding?: string) {
    return githubTextReferences(value, this.remote, preceding)
      .map(({ text, href }) => (href && !this.insideLink ? link(href, escape(text)) : plain(text)))
      .join('');
  }
}

const parser = new Marked();

/** Render Markdown without allowing embedded HTML or unsafe link schemes. */
export function renderMarkdown(
  body: string,
  { remote, breaks }: { remote?: string; breaks?: boolean } = {},
) {
  const renderer = new MarkdownRenderer(remote, breaks);
  return parser.parse(breaks ? displayMessageText(body) : body, {
    renderer,
    async: false,
    breaks,
    walkTokens: (token) => renderer.captureInlineContext(token),
  });
}

/** Highlight a declared language with escaped token markup. */
export function highlightCode(text: string, language: string, engine = highlight) {
  return language && engine.getLanguage(language)
    ? engine.highlight(text, { language }).value
    : undefined;
}

/** Render a syntax-highlighted source block with the same escaping as Markdown. */
export function renderCodeBlock(
  text: string,
  language: string,
  message?: { remote?: string },
  engine = highlight,
) {
  const highlighted = (value: string) => highlightCode(value, language, engine) ?? escape(value);
  const html = message
    ? githubTextReferences(text, message.remote)
        .map(({ href, text }) => (href ? link(href, escape(text)) : highlighted(text)))
        .join('')
    : highlighted(text);
  return '<pre><code class="language-' + escape(language) + '">' + html + '</code></pre>\n';
}
