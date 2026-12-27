// Ordered fingerprints from the architect's pre-write capture linked in ../README.md.
// Full manifest SHA-256: e5e8d5803b4559ff8528f946f8b008b60c5514080e965a9169fc11c0fa992b59.
export const bootstrapFingerprint = {
  bytes: 181,
  digest: '44eb86e7c7b8229961d4bcd449ef4b2becf5d1a61987f1170ccb331663a81fbf',
};

export const migrationFingerprints = Object.freeze(
  [
    {
      id: 'coordination/initial',
      bytes: 1082,
      digest: 'b903221d2b9b2f2791e023d99ea78cd9571778d3e686826991d7f1b3f68e1eb8',
    },
    {
      id: 'coordination/journal-notifications',
      bytes: 541,
      digest: '9669e0a9eebda4a2837ff13e6d56cf4400ce1f5f440966a2dc5903fbf2a0b008',
    },
    {
      id: 'coordination/hosted-writer',
      bytes: 734,
      digest: '18871d433c4252fa8f7128444d7d0a50678c9f0989350b7c8bacbd102eed49c7',
    },
    {
      id: 'coordination/host-session',
      bytes: 1830,
      digest: '9eb6123e5a73c44db80326222ee226c00297cac94afd98535b2fbd5e37f978f7',
    },
    {
      id: 'coordination/workflow-requests',
      bytes: 1209,
      digest: '62f19c26a76ebf62924f64af8e7edc9d16bbbc08840efe7ae456d9192d46828c',
    },
    {
      id: 'coordination/workflow-documentation-directories',
      bytes: 95,
      digest: '4462fac4309ef120fc76aac8c5aa1170609a59b99c9f0037d59a5acd6555a164',
    },
    {
      id: 'coordination/workflow-receipts',
      bytes: 742,
      digest: '95e646ad8f4b0c0e4d41a3e8f9ab5f3140641f26a32e0297089766a237437d05',
    },
    {
      id: 'coordination/workflow-runtime',
      bytes: 76,
      digest: '4a47418564d19074e2e436c561d2dc70f923d3099387b923ac0bf8389665c122',
    },
    {
      id: 'coordination/documentation-discovery',
      bytes: 842,
      digest: '9d461e8cbfa7af6ca8852ef5464e5c208600e5477d769d77ec634697af466a6d',
    },
    {
      id: 'coordination/retire-documentation-discovery',
      bytes: 347,
      digest: '251af322860b6607e024e7939cf32f5f11205b2c5a0e70afad0bcefb6f53fb45',
    },
    {
      id: 'capacity/registration',
      bytes: 419,
      digest: '8907895f33767280a4da73997f091b9217c191d80108eff2913f40842a0e0f23',
    },
    {
      id: 'catalog/projects',
      bytes: 283,
      digest: '907a4bf6c1738709a22b375c3296cb157a068a9d2b80bba12cde3d27566eaaa2',
    },
    {
      id: 'catalog/documentation-directories',
      bytes: 81,
      digest: 'ddd1ad29c471a1fa9160aef18d36819ed80f610052f208a8636f54f4e8cb4610',
    },
    {
      id: 'ui/preferences',
      bytes: 169,
      digest: '767d81a272c6e32d633d134e491d8c7b4c56ed3325c9f3db1b7fdc66dc502aea',
    },
    {
      id: 'coordination/workflow-continuation',
      bytes: 254,
      digest: 'b9f9442fbd23173b25cb35c1bfe6b44e3bac89faa4b3fc36169a722ceed04a91',
    },
    {
      id: 'coordination/workflow-answers',
      bytes: 367,
      digest: 'd624aa3984e8a370193d60db689cef23c32290539114a50e2a9e863f835070dd',
    },
    {
      id: 'coordination/hosted-independent-tasks',
      bytes: 7257,
      digest: 'a8a765beadecea1cc42df908603f54e8526bfb931d62c89f925e88b3072b4f6c',
    },
    {
      id: 'coordination/protected-staging-dispatch',
      bytes: 117,
      digest: 'ae7ad955f96f296618ff79a908d96680c9c0f980d383e19d51291bfbaa3e3551',
    },
    {
      id: 'coordination/exclusive-staging',
      bytes: 4789,
      digest: 'e15f587cfe0eefbbb1bebc6f6feacf127fcae596e612b6aa95e6c06023e643a1',
    },
    {
      id: 'coordination/contributor-receipts',
      bytes: 245,
      digest: 'e4d14be112d0c26db898cabb786591abdf789e288e4c3e9e47a747804c19e3f2',
    },
    {
      id: 'coordination/goal-staging',
      bytes: 885,
      digest: '867e65087891a2ca7dbfdd6da091fc04587cc317755bb110e84cc123366a83ea',
    },
    {
      id: 'coordination/landed-staging-barrier',
      bytes: 2871,
      digest: 'eac88b388fbd883ea167d76793d0dbcd08b5720dbcc8e4dfc420666fdc9c55f7',
    },
    {
      id: 'coordination/plan-runtime-adoptions',
      bytes: 335,
      digest: 'a0bc10bb73a618a0722b8b0a7fbbf9570678ff410eff3fc6fe362b46282cdab5',
    },
    {
      id: 'coordination/native-merge-receipt',
      bytes: 87,
      digest: 'e2888f4786506cf30e9930ed31d5b3d0fbdcc4bba0489c4481260c95caba63f6',
    },
    {
      id: 'coordination/evidence-artifacts',
      bytes: 287,
      digest: 'c4f9e7dbf24d14dc9dbf7e987409dcf9c7e9dcb399d6c96bd7741cee54e71d13',
    },
    {
      id: 'coordination/history-search',
      bytes: 365,
      digest: 'c86c2f4a92e3f7db352fd6032db396724970cbb2fc08b745a71754fa39f53ecc',
    },
    // Additions after the immutable transfer baseline.
    {
      id: 'database/analytical-views',
      bytes: 3085,
      digest: '5ec8e00642cf34f2a8acda9295f15a13bb7e8213c7b0560abde59317b61a8ced',
    },
    {
      id: 'database/analytical-history',
      bytes: 7900,
      digest: '7a5bb525df9e2183fcbde78741bf68a21672a7b30c05abc9a4e3666b1deb21ef',
    },
    {
      id: 'database/execution-history',
      bytes: 770,
      digest: '3b745aaac5078816c7bd2f040173ff72122b22b8c645039f5d17d0dfd17fbd02',
    },
    {
      id: 'database/analyst-leases',
      bytes: 4799,
      digest: 'd4a54124bbf86be00693610d5c83b64a9ec2c230e91b531a635fa5eda3e91018',
    },
    {
      id: 'database/execution-evidence',
      bytes: 2376,
      digest: 'b6d5b6ccd1f2e366b692bd6fb98154942bdc8764ac1dc7cab94d7c6b6a1e26f2',
    },
    {
      id: 'database/verification-inputs',
      bytes: 651,
      digest: 'f48d9ea76777eddff316c02a63b801b50afefd045d593f67eb6f1de0716cb6dd',
    },
    {
      id: 'database/activity-lookup',
      bytes: 1422,
      digest: '5c121f5ddb84c38ea8fdfc01dbe97ae6eebc93e2077cc13604d5a038ef3f0b15',
    },
    {
      id: 'database/outcome-fields',
      bytes: 802,
      digest: 'd59a80c1e15b909ec640829d2003d9cd8276bb3a16b1e134c00b473250547509',
    },
    {
      id: 'coordination/required-check-contribution',
      bytes: 4676,
      digest: 'e009a238e5e3db07580a6558117500348e05f56e872a6ed49c92a73080d32b36',
    },
    {
      id: 'database/history-lookup',
      bytes: 3625,
      digest: '828a8c957ee9583320db819ddf51adf31f4a0d91792a492dacc38f0de7ba9781',
    },
    {
      id: 'database/review-evidence',
      bytes: 2374,
      digest: '5e3445679c8547a9db1bc318e52b355356ba89b3e85015c06d99ab40cd8ffe54',
    },
    {
      id: 'coordination/artifact-lookup',
      bytes: 226,
      digest: '93b97903bce343e9989aaa13ce0cf683d91b448845d3fd52861925bb794f32b1',
    },
  ].map((entry) => Object.freeze(entry)),
);
