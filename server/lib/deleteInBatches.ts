import { logsDb } from "@server/db";
import { inArray, type SQL } from "drizzle-orm";

type LogTable = Parameters<typeof logsDb.delete>[0];
type LogColumn = LogTable["_"]["columns"][string];

// small enough that one batch never holds the database for long.
export const DELETE_BATCH_SIZE = 1000;

/**
 * delete the rows of a log table that match `where`, one batch at a time.
 *
 * one big delete can hold the database for seconds. on sqlite it also
 * blocks the event loop, so traefik polls and newt pings time out.
 * between batches we give other work a turn.
 *
 * returns how many rows were deleted.
 */
export async function deleteInBatches(
    table: LogTable,
    id: LogColumn,
    where: SQL | undefined,
    batchSize = DELETE_BATCH_SIZE
): Promise<number> {
    let deleted = 0;

    for (;;) {
        const batch = logsDb
            .select({ id })
            .from(table)
            .where(where)
            .limit(batchSize);

        const rows = await logsDb
            .delete(table)
            .where(inArray(id, batch))
            .returning({ id });

        deleted += rows.length;
        if (rows.length < batchSize) {
            return deleted;
        }

        await new Promise((resolve) => setImmediate(resolve));
    }
}
