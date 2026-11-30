export const assignment = {
  project: 'e1b458bb-5563-4c32-9977-27d9b3ebcc41',
  remote: 'https://github.com/example/project.git',
  revision: 'a'.repeat(40),
  checkout: '/fixture/checkout',
  storage: '/fixture/state',
  credentials: '/fixture/credential',
  database: '/fixture/database',
  network: 'arcnexus_data',
  image: {
    source: 'registry',
    ref: 'registry.test/arc/host@sha256:' + 'c'.repeat(64),
    approvedImage: 'sha256:' + 'a'.repeat(64),
    base: 'sha256:' + 'b'.repeat(64),
  },
};
