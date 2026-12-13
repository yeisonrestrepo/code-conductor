// @ts-check
// Scaffolding only: every page under docs/ is generated from ../.github/wiki/pages/ by
// scripts/generate-docs.mjs at build time. Edit the templates, never the generated files.

/** @type {import('@docusaurus/types').Config} */
const config = {
  title: 'code-conductor',
  tagline: 'Make your coding agent work like a senior engineer, not an enthusiastic intern.',
  url: 'https://yeisonrestrepo.github.io',
  baseUrl: '/code-conductor/',
  organizationName: 'yeisonrestrepo',
  projectName: 'code-conductor',
  // The logo kit's web set, copied into static/img/. The .ico sits on a dark tile so it reads on
  // light and dark tabs; the .svg switches with prefers-color-scheme.
  favicon: 'img/favicon.ico',
  headTags: [
    { tagName: 'link', attributes: { rel: 'icon', type: 'image/svg+xml', href: '/code-conductor/img/favicon.svg' } },
    { tagName: 'link', attributes: { rel: 'apple-touch-icon', href: '/code-conductor/img/apple-touch-icon.png' } },
  ],
  onBrokenLinks: 'throw',
  // CommonMark, not MDX: the templates are GitHub-flavored markdown written for the
  // wiki, and MDX would reject their literal braces and HTML comments.
  markdown: { format: 'md' },
  presets: [
    [
      'classic',
      /** @type {import('@docusaurus/preset-classic').Options} */
      ({
        docs: {
          path: 'docs',
          routeBasePath: '/',
          sidebarPath: './sidebars.js',
          // The generated file and its template share a name, so the edit link lands
          // on the source of truth, not on the derived page.
          editUrl: 'https://github.com/yeisonrestrepo/code-conductor/edit/main/.github/wiki/pages/',
        },
        blog: false,
        pages: false,
      }),
    ],
  ],
  themeConfig: {
    metadata: [{ name: 'theme-color', content: '#15181D' }],
    navbar: {
      // The horizontal lockup carries the name, so the navbar sets no text title beside it:
      // the logo guide forbids writing the name in another typeface.
      logo: {
        alt: 'code-conductor',
        src: 'img/logo.svg',
        srcDark: 'img/logo-dark.svg',
        height: 32,
      },
      items: [
        {
          href: 'https://github.com/yeisonrestrepo/code-conductor',
          label: 'GitHub',
          position: 'right',
        },
        {
          href: 'https://www.npmjs.com/package/@yeison.restrepo.r/code-conductor',
          label: 'npm',
          position: 'right',
        },
      ],
    },
    footer: {
      style: 'dark',
      copyright: 'Generated from the templates in .github/wiki/pages/: the wiki and this site share one source.',
    },
  },
};

module.exports = config;
