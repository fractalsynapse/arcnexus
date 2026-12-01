export const assignment = {
  project: 'e1b458bb-5563-4c32-9977-27d9b3ebcc41',
  remote: 'https://github.com/example/project.git',
  revision: 'a'.repeat(40),
  checkout: '/fixture/checkout',
  storage: '/fixture/state',
  request: '891c6289-dbe8-4b85-87c0-0193fa2dc0d1',
  database: '/fixture/database',
  network: 'arcnexus_data',
  image: {
    source: 'registry' as const,
    ref: 'registry.test/arc/host@sha256:' + 'c'.repeat(64),
    approvedImage: 'sha256:' + 'a'.repeat(64),
    base: 'sha256:' + 'b'.repeat(64),
  },
};
