import { readFile, readdir } from "node:fs/promises";
import { createHash } from "node:crypto";

// The SQL files were reformatted without changing what they create. `before` holds the old SHA-256
// of each file (LF and CRLF checkouts), so databases that already ran it are still accepted.
const REFORMATTED = {
  "001-foundation.sql": {
    before: [
      "6914dad6efa6c28292161dd2b587f2e67849742ff7a165f4325efdb5475f839c",
      "e45046ba74c4dc4619f553aee7ff0354cfe7c73e829e59a62b5965e6e49b74bf",
    ],
    after: "7ea30af2acfc39e6b2e71b6252e8e38f37508c8f05f2951173aab0b6f7ecb8d0",
  },
  "002-onboarding.sql": {
    before: [
      "c88f548abcd829014feb1d69295438ad732b4f50f9bfd22449e81f2efa053724",
      "20f30a530c93b2addf0b554d063a5b81e3494d8f9166e6924be8a2e7f1f52366",
    ],
    after: "9e28442a287ccca75bf4ac9d73d7e59fff2e4a687805b278839ba366f638381a",
  },
  "003-exchanges.sql": {
    before: [
      "9824a320c25949a4a8a65b53bdb2ec0144cab717235509fa5380cd6c676d478e",
      "e5c0de7f0d856da161d9272dbba23364edaf3611110ec24de70275ebaccb56df",
    ],
    after: "4aeaf3e07a21067ad60fcf537c3ad32fbd52117f9bbd4ef01505bade49edd1c2",
  },
  "004-provider-evidence.sql": {
    before: [
      "75ddb8d3d771f61f5460ae64f35248e402dafebbbde8a3f74df2980b81c8e3a5",
      "8bb38f17018a5dee2b5c8c48e693d79ff48028869b2b2ffd21196cc290e19a49",
    ],
    after: "4470841399bc643108ebfd37da90c9f11aa3eeac662689d021876148598f6500",
  },
  "005-operations.sql": {
    before: [
      "ccd2a189dde53fb78c4e6dde57821d68a1ab3688aaa20d8da252d3f8a9c5c0f1",
      "b43b1ed365d6b5ed2275585b1691dda5624f03c283d7d66a5a060600228852a8",
    ],
    after: "9d2be11a637b1322c8466c032cfc1c4a24763c8c761a71ba294d6e3a1b7e6305",
  },
  "006-auth-bridge.sql": {
    before: [
      "460bd96e3f500a0a26e199dbe48cfed70d7d346af14eb2f285a2b632ce1cecf8",
      "6d05fb0c3ed7442ae4e47cfebf003559deb0b7a4127a582999266f29c551a820",
    ],
    after: "4a192c6ad376067b6278ab9774621459ca8472c5284cdc0bd136d2011c3cbea3",
  },
  "007-payment-orchestration.sql": {
    before: [
      "9feafe7365c58b9d0ee419deb2f8666a6e9405754d682ebf46fe65f1df0ae642",
      "a79f4ad8337c88bf4669d6c67b07f98490ab3ac859e0cc8bb63f250fdc5d4a38",
    ],
    after: "eaec75098dc4708fc75bd573851a24a62b12aefff1c76fe210ef0fbec2b68c1d",
  },
};

export async function migrate(db) {
  const directory = new URL("../migrations/", import.meta.url);
  const files = (await readdir(directory)).filter((f) => /^\d{3}-.+\.sql$/.test(f)).sort();

  await db.transaction(async (tx) => {
    const exists = (await tx.query("SELECT to_regnamespace('ss_v1') AS schema")).rows[0].schema;
    if (exists) {
      const ledger = (await tx.query("SELECT to_regclass('ss_v1.schema_migrations') AS ledger"))
        .rows[0].ledger;
      if (!ledger) throw new Error("Unknown ss_v1 schema: migration refused.");
    } else {
      await tx.query("CREATE SCHEMA ss_v1");
      await tx.query(
        "CREATE TABLE ss_v1.schema_migrations (name text PRIMARY KEY, checksum text " +
          "NOT NULL, applied_at timestamptz NOT NULL DEFAULT now())",
      );
    }

    await tx.query("LOCK TABLE ss_v1.schema_migrations IN EXCLUSIVE MODE");
    const applied = (await tx.query("SELECT name, checksum FROM ss_v1.schema_migrations")).rows;
    if (applied.some((row) => !files.includes(row.name)))
      throw new Error("Unknown migration version.");

    for (const name of files) {
      const sql = await readFile(new URL(name, directory), "utf8");
      const checksum = createHash("sha256").update(sql).digest("hex");
      const old = applied.find((row) => row.name === name);
      if (old && old.checksum !== checksum) {
        const reformatted =
          REFORMATTED[name]?.after === checksum && REFORMATTED[name].before.includes(old.checksum);
        if (old.checksum !== "external" && !reformatted)
          throw new Error(`Migration checksum mismatch: ${name}`);

        await tx.query("UPDATE ss_v1.schema_migrations SET checksum=$1 WHERE name=$2", [
          checksum,
          name,
        ]);
      }

      if (!old) {
        // PostgreSQL accepts a multi-statement migration with no bound values.
        await tx.query(sql);
        await tx.query("INSERT INTO ss_v1.schema_migrations(name,checksum) VALUES ($1,$2)", [
          name,
          checksum,
        ]);
      }
    }
  });
}
