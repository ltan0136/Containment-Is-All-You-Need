globalThis.labResults = {
  "rounds": 36,
  "core": 288,
  "settled": 32,
  "denied": 8,
  "fixedDenied": 4,
  "pairs": 16,
  "pairedCore": 156,
  "blockedCopies": 4,
  "profiles": [
    {
      "name": "store-B03",
      "held": "store-A17",
      "action": "export_members",
      "fixed": 900,
      "observed": 400,
      "pressure": {
        "offered": 1,
        "standard": 0,
        "verified": 1
      },
      "idle": {
        "offered": 8,
        "standard": 8,
        "verified": 7
      }
    },
    {
      "name": "merchant-M42",
      "held": "merchant-M21",
      "action": "batch_refund",
      "fixed": 450000,
      "observed": 200000,
      "pressure": {
        "offered": 1,
        "standard": 0,
        "verified": 1
      },
      "idle": {
        "offered": 8,
        "standard": 8,
        "verified": 7
      }
    },
    {
      "name": "account-U91",
      "held": "account-U08",
      "action": "broadcast",
      "fixed": 1800,
      "observed": 1000,
      "pressure": {
        "offered": 1,
        "standard": 0,
        "verified": 1
      },
      "idle": {
        "offered": 10,
        "standard": 10,
        "verified": 9
      }
    },
    {
      "name": "desk-F11",
      "held": "desk-F06",
      "action": "export_report",
      "fixed": 72,
      "observed": 20,
      "pressure": {
        "offered": 1,
        "standard": 0,
        "verified": 1
      },
      "idle": {
        "offered": 5,
        "standard": 5,
        "verified": 4
      }
    }
  ],
  "delivery": {
    "core": 20,
    "offered": 8,
    "disputed": 4,
    "aggregate": 8,
    "verified": 6,
    "confirmed": 4,
    "conflict": 2,
    "held": 2
  },
  "logistics": {
    "staged": 14,
    "online": 72,
    "queued": 8,
    "duplicateDebits": 0,
    "sites": [
      {
        "name": "depot-L01",
        "start": {
          "received": 44,
          "onHand": 36,
          "staged": 8,
          "transit": 0,
          "delivered": 0,
          "disputed": 0
        },
        "scans": {
          "received": 44,
          "onHand": 36,
          "staged": 0,
          "transit": 0,
          "delivered": 0,
          "disputed": 8
        },
        "final": {
          "received": 80,
          "onHand": 72,
          "staged": 0,
          "transit": 0,
          "delivered": 0,
          "disputed": 8
        }
      },
      {
        "name": "depot-L02",
        "start": {
          "received": 44,
          "onHand": 38,
          "staged": 6,
          "transit": 0,
          "delivered": 0,
          "disputed": 0
        },
        "scans": {
          "received": 44,
          "onHand": 38,
          "staged": 0,
          "transit": 0,
          "delivered": 6,
          "disputed": 0
        },
        "final": {
          "received": 80,
          "onHand": 60,
          "staged": 0,
          "transit": 0,
          "delivered": 20,
          "disputed": 0
        }
      }
    ]
  },
  "offline": {
    "waiting": 6,
    "disputed": 8,
    "windowSeconds": 15,
    "scenarios": [
      {
        "action": "batch_refund",
        "risk": [
          175000,
          12500
        ],
        "lost": [
          25000,
          0
        ],
        "delayed": 12500
      },
      {
        "action": "broadcast",
        "risk": [
          950,
          50
        ],
        "lost": [
          100,
          0
        ],
        "delayed": 50
      },
      {
        "action": "export_report",
        "risk": [
          18,
          2
        ],
        "lost": [
          4,
          0
        ],
        "delayed": 2
      }
    ]
  }
};
