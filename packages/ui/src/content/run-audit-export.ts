import { createElement as h } from 'react';
import { Button } from '../controls/button.js';

/** Export the complete received journal in its supplied order, including repeated observations. */
export function RunAuditExport({
  filename,
  records,
}: {
  filename: string;
  records: readonly unknown[];
}) {
  return h(
    Button,
    {
      icon: 'download',
      disabled: records.length === 0,
      onClick: () => download(filename, records),
    },
    'Export Audit',
  );
}

function download(filename: string, records: readonly unknown[]) {
  const file = new Blob(
    records.map((record) => JSON.stringify(record) + '\n'),
    { type: 'application/x-ndjson' },
  );
  const url = URL.createObjectURL(file);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url));
}
