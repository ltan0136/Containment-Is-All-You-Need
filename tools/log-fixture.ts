export function logSample(ref: string, event: string) {
  const attribute = (key: string, stringValue: string) => ({ key, value: { stringValue } });
  return {
    resourceLogs: [
      {
        resource: { attributes: [attribute('service.name', 'outlet-a17')] },
        scopeLogs: [
          {
            scope: { name: 'containment-lab' },
            logRecords: [
              {
                timeUnixNano: String(BigInt(Date.now()) * 1000000n),
                severityNumber: 17,
                attributes: [
                  attribute('event.id', event),
                  attribute('event.name', 'member_export_review'),
                  attribute('boundary.ref', ref),
                ],
                body: { stringValue: 'Synthetic diagnostic text. Never retain this field.' },
              },
            ],
          },
        ],
      },
    ],
  };
}
