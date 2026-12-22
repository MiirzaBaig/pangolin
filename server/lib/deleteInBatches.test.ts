import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { db, requestAuditLog } from "@server/db";
import { and, eq, lt } from "drizzle-orm";
import { createTestOrg, deleteTestOrg } from "@test/db";
import { deleteInBatches } from "./deleteInBatches";

const now = Math.floor(Date.now() / 1000);
const old = now - 30 * 24 * 60 * 60;
const cutoff = now - 7 * 24 * 60 * 60;

let orgId: string;
let otherOrgId: string;
let fullBatchOrgId: string;

async function addLogs(org: string, timestamp: number, count: number) {
    await db.insert(requestAuditLog).values(
        Array.from({ length: count }, () => ({
            orgId: org,
            timestamp,
            action: true,
            reason: 100
        }))
    );
}

async function countLogs(org: string) {
    const rows = await db
        .select({ id: requestAuditLog.id })
        .from(requestAuditLog)
        .where(eq(requestAuditLog.orgId, org));
    return rows.length;
}

const expired = (org: string) =>
    and(eq(requestAuditLog.orgId, org), lt(requestAuditLog.timestamp, cutoff));

before(async () => {
    orgId = await createTestOrg();
    otherOrgId = await createTestOrg();
    fullBatchOrgId = await createTestOrg();
});

after(async () => {
    if (orgId) await deleteTestOrg(orgId);
    if (otherOrgId) await deleteTestOrg(otherOrgId);
    if (fullBatchOrgId) await deleteTestOrg(fullBatchOrgId);
});

test("deletes every matching row across several batches", async () => {
    await addLogs(orgId, old, 25);
    await addLogs(orgId, now, 3);
    await addLogs(otherOrgId, old, 4);

    const deleted = await deleteInBatches(
        requestAuditLog,
        requestAuditLog.id,
        expired(orgId),
        10
    );

    assert.equal(deleted, 25);
    assert.equal(await countLogs(orgId), 3, "new rows are kept");
    assert.equal(await countLogs(otherOrgId), 4, "other orgs are kept");
});

test("stops when the last batch is exactly full", async () => {
    await addLogs(fullBatchOrgId, old, 20);

    const deleted = await deleteInBatches(
        requestAuditLog,
        requestAuditLog.id,
        expired(fullBatchOrgId),
        10
    );

    assert.equal(deleted, 20);
    assert.equal(await countLogs(fullBatchOrgId), 0);
});

test("lets other work run between batches", async () => {
    await addLogs(fullBatchOrgId, old, 25);

    let ran = false;
    setImmediate(() => {
        ran = true;
    });

    await deleteInBatches(
        requestAuditLog,
        requestAuditLog.id,
        expired(fullBatchOrgId),
        10
    );

    assert.equal(ran, true);
});

test("returns 0 when nothing matches", async () => {
    const deleted = await deleteInBatches(
        requestAuditLog,
        requestAuditLog.id,
        expired(orgId)
    );

    assert.equal(deleted, 0);
});
