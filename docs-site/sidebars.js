// One category layer over the generated pages — the only metadata the site adds on top
// of the wiki templates; _Sidebar.md orders the wiki itself. tests/wiki/docs-site.test.js
// pins that every template under .github/wiki/pages/ lands here exactly once, so a new
// wiki page fails CI until it is given a category.

/** @type {import('@docusaurus/plugin-content-docs').SidebarsConfig} */
module.exports = {
  docs: [
    {
      type: 'category',
      label: 'Introduction',
      collapsed: false,
      items: ['Home', 'Getting-Started', 'FAQ'],
    },
    {
      type: 'category',
      label: 'Concepts',
      items: ['Architecture-Overview', 'C4-Components', 'SNAP-Protocol', 'Memory-Architecture'],
    },
    {
      type: 'category',
      label: 'Using Conductor',
      items: ['Commands-Reference', 'Orchestration-Eval', 'Orchestrator-Guide', 'Skills', 'Harness-Support'],
    },
    {
      type: 'category',
      label: 'Safety & Governance',
      items: ['Guards-Reference', 'Band-Roles-and-Agents'],
    },
    {
      type: 'category',
      label: 'Project',
      items: ['Contributing'],
    },
  ],
};
