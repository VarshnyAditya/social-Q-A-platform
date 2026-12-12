import { MongoMemoryReplSet } from "mongodb-memory-server";

// Tests run against a throwaway single-node replica set (a replica set so the
// transaction-based features of later phases can be tested too).
//
// Environment knobs (all optional):
//   MONGOMS_VERSION          MongoDB version to download (default: 7.0.14, a stable LTS;
//                            the library's own default is a very new 8.x build)
//   MONGOMS_SYSTEM_BINARY    path to a locally installed mongod, skips the download
//   MONGOMS_LAUNCH_TIMEOUT   ms to wait for mongod to start (default: 120000;
//                            the library's own default is only 10000)
//   TEST_MONGO_URI           use an existing, DEDICATED test replica set instead of
//                            starting one. Tests only ever create/drop databases named
//                            "t_<timestamp>_<n>" on it and never read MONGODB_URL, but
//                            still point it at a throwaway cluster, not production.
let replSet;

export async function setup() {
  if (process.env.TEST_MONGO_URI) return; // externally provided

  try {
    replSet = await MongoMemoryReplSet.create({
      binary: { version: process.env.MONGOMS_VERSION || "7.0.14" },
      instanceOpts: [{ launchTimeout: Number(process.env.MONGOMS_LAUNCH_TIMEOUT) || 120000 }],
      replSet: { count: 1, storageEngine: "wiredTiger" },
    });
  } catch (error) {
    throw new Error(
      `Could not start the in-memory MongoDB used by the tests: ${error.message}\n` +
        "Try: (1) run again (the first run downloads the binary), " +
        "(2) set MONGOMS_LAUNCH_TIMEOUT=300000, " +
        "(3) set MONGOMS_SYSTEM_BINARY to a locally installed mongod, or " +
        "(4) set TEST_MONGO_URI to a throwaway replica set."
    );
  }
  process.env.TEST_MONGO_URI = replSet.getUri();
}

export async function teardown() {
  await replSet?.stop();
}